from datetime import datetime, timezone
from io import BytesIO
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
import pytest

from app import memory
from app.main import app

client = TestClient(app)
TOKEN = "a" * 64
HEADERS = {"X-Memory-Session": TOKEN}
AT = datetime(2026, 11, 21, 12, tzinfo=timezone.utc)


@pytest.fixture
def scope(monkeypatch):
    monkeypatch.setenv("MEMORY_ENABLED", "true")
    return memory.scope_for(TOKEN)


def jpeg(edit=False):
    img = Image.new("RGB", (384, 384), "#f5ecd2")
    draw = ImageDraw.Draw(img)
    for x in range(0, 384, 24):
        draw.rectangle((x, 10, x + 12, 360), fill="#292f42")
    if edit:
        draw.point((10, 10), fill="#292f43")
    output = BytesIO()
    img.save(output, "PNG" if edit else "JPEG")
    return output.getvalue()


def test_memory_defaults_off(monkeypatch):
    monkeypatch.delenv("MEMORY_ENABLED", raising=False)
    assert client.get("/memory/status").json() == {"enabled": False}
    response = client.get("/memory/frames", headers=HEADERS)
    assert response.status_code == 503


def test_scope_required_and_hashed(scope):
    assert scope != TOKEN and scope != memory.scope_for("b" * 64)
    assert client.get("/memory/frames").status_code == 401
    assert client.get("/memory/answers", headers={"X-Memory-Session": "guess"}).status_code == 401


@pytest.mark.parametrize(("query", "required"), [
    ("What did the sign I just passed say?", "لافتة"),
    ("When did I see the library sign?", "مكتبة"),
    ("Find the image where there was a backpack.", "rucksack"),
    ("شو مكتوب على الباب؟", "door"),
    ("What vehicle did I see?", "car"),
    ("What entrance did I pass?", "door"),
    ("شو المركبة؟", "car"),
])
def test_content_query_aliases(query, required):
    assert required in memory.search_expression(query)


def test_time_and_scope_sent_to_storage(scope):
    with patch("app.memory.query_frames", return_value=[]) as query:
        response = client.get("/memory/frames", headers=HEADERS,
                              params={"q": "backpack", "since": AT.isoformat()})
    assert response.status_code == 200
    query.assert_called_once_with(scope, "backpack", AT, None)
    assert client.get("/memory/frames", headers=HEADERS,
                      params={"since": "2026-11-21T12:00"}).status_code == 400


def test_historical_question_needs_matching_frame(scope, monkeypatch):
    monkeypatch.setenv("VLM_ENABLED", "false")
    with patch("app.memory.query_frames", return_value=[]) as query, patch("app.memory.describe_scene") as qwen:
        response = client.post("/memory/ask", headers=HEADERS, json={"question": "What did the sign say?"})
    assert response.json()["status"] == "not_found"
    assert response.json()["tts_text"] is None
    assert query.call_args.kwargs == {"image": True, "limit": 1}
    qwen.assert_not_called()


def test_historical_question_uses_stored_image_and_timestamp(scope, monkeypatch):
    monkeypatch.setenv("VLM_ENABLED", "true")
    frame = {"id": 10, "observed_at": AT, "image": b"original", "ocr": [{"text": "Library"}],
             "objects_detected": [{"label": "book"}]}
    with patch("app.memory.query_frames", return_value=[frame]), \
            patch("app.memory.describe_scene", return_value="Library.") as qwen, \
            patch("app.memory.engine") as db:
        db.begin.return_value.__enter__.return_value.execute.return_value.scalar.return_value = 1
        result = client.post("/memory/ask", headers=HEADERS, json={"question": "What did the sign say?"}).json()
    assert result["source"] == {"id": 10, "observed_at": AT.isoformat()}
    assert result["tts_text"] == result["answer"] == "Library."
    assert result["history_saved"] is True
    qwen.assert_called_once_with(b"original", objects=frame["objects_detected"], text=frame["ocr"],
                                 question="What did the sign say?", language="en", observed_at=AT.isoformat())


@pytest.mark.parametrize("question", ["Is it safe to cross?", "Can I cross the street?", "فيني اعبر الطريق؟"])
def test_historical_safety_question_does_not_invoke_qwen(scope, question):
    with patch("app.memory.query_frames") as query:
        result = client.post("/memory/ask", headers=HEADERS, json={"question": question}).json()
    assert result["status"] == "insufficient"
    query.assert_not_called()


def test_memory_does_not_fall_back_to_unscoped_history(scope):
    raw = jpeg()
    with patch("app.main.memory.process_and_store", return_value=(
        {"status": "skipped", "quality": {"reasons": ["duplicate"]}}, None
    )) as persist, patch("app.main.save_observation") as legacy:
        response = client.post("/frames", headers=HEADERS, files={"file": ("frame.jpg", raw, "image/jpeg")},
                               data={"stream_id": "run-1"})
    assert response.json()["storage_status"] == "not_saved"
    persist.assert_called_once_with(scope, "camera:run-1", raw, "image/jpeg")
    legacy.assert_not_called()


@pytest.mark.parametrize(("stream", "edit"), [("manual", False), ("camera:run1", True)])
def test_duplicate_uses_only_previous_frame(scope, stream, edit):
    previous = jpeg()
    current = jpeg(edit) if edit else previous
    with patch("app.memory.engine") as db, patch("app.memory.blur_faces", return_value=current):
        conn = db.begin.return_value.__enter__.return_value
        conn.execute.side_effect = [MagicMock(), MagicMock(**{"scalar.return_value": previous})]
        result, saved = memory.process_and_store(scope, stream, current, "image/png" if edit else "image/jpeg")
    assert result["quality"]["reasons"] == ["duplicate"]
    assert saved is None and conn.execute.call_count == 2


def test_uninformative_frame_is_not_saved(scope):
    with patch("app.memory.engine") as db, patch("app.memory.blur_faces", return_value=b"image"), \
         patch("app.memory.process_image", return_value={
        "status": "processed", "scene_description": None, "text": [], "objects": [],
    }) as process:
        conn = db.begin.return_value.__enter__.return_value
        conn.execute.side_effect = [MagicMock(), MagicMock(**{"scalar.return_value": None})]
        result, row = memory.process_and_store(scope, "camera:new-run", b"image", "image/jpeg")
    process.assert_called_once_with(b"image", previous_frame=None)
    assert result["storage_reason"] == "no_visual_evidence"
    assert row is None and conn.execute.call_count == 2


def test_new_frame_stores_privacy_protected_image_and_structured_evidence(scope):
    ocr = [{"text": "Library"}]
    objects = [{"label": "door"}]
    with patch("app.memory.engine") as db, patch("app.memory.blur_faces", return_value=b"protected"), \
         patch("app.memory.process_image", return_value={
        "status": "processed", "scene_description": "A doorway", "text": ocr, "objects": objects,
    }):
        conn = db.begin.return_value.__enter__.return_value
        insert = MagicMock()
        insert.mappings.return_value.one.return_value = {"id": 10, "observed_at": AT}
        conn.execute.side_effect = [MagicMock(), MagicMock(**{"scalar.return_value": None}), insert]
        _, saved = memory.process_and_store(scope, "manual", b"image", "image/jpeg")
    params = conn.execute.call_args.args[1]
    assert (params["scope"], params["image"], params["tokens"]) == (scope, b"protected", "a doorway library door")
    assert saved["id"] == 10

@pytest.mark.parametrize(("question", "selection", "expected"), [
    ("What did I use for transport?", "77", 77),
    ("شو كان وسيلة النقل؟", "77", 77),
    ("What was the weather?", "0", None),
    ("شو كان بالمطبخ؟", "999", None),
    ("What transport was there?", "true", None),
])
def test_qwen_ranking_is_bounded_and_rechecks_scope(scope, monkeypatch, question, selection, expected):
    monkeypatch.setenv("VLM_ENABLED", "true")
    candidate = {"id": 77, "scene_description": "A parked sedan", "ocr": [],
                 "objects_detected": [{"label": "car"}]}
    with patch.object(memory, "query_frames", side_effect=[[], [candidate], [candidate]]) as query, \
            patch.object(memory, "request_model", return_value=selection) as model:
        results = memory.find_frames(scope, question, AT, None, image=True, limit=1)
    assert query.call_args_list[1].args == (scope, "", AT, None)
    assert query.call_args_list[1].kwargs == {"limit": 8}
    if expected is None:
        assert results == []
        assert query.call_count == 2
    else:
        assert results == [candidate]
        assert query.call_args.args == (scope, "", AT, None)
        assert query.call_args.kwargs == {"frame_id": expected, "image": True, "limit": 1}
    assert model.call_args.kwargs == {"timeout": 8, "max_tokens": 12}


def test_enhancement_uses_privacy_copy_and_stores_it_unchanged(scope):
    import numpy as np
    protected_image = Image.fromarray(np.tile(np.array([16, 50], dtype=np.uint8), (96, 48)))
    output = BytesIO()
    protected_image.save(output, "PNG")
    protected = output.getvalue()
    original = b"unprocessed camera frame"
    with patch.object(memory, "blur_faces", return_value=protected) as privacy, \
            patch.object(memory, "engine") as database, \
            patch("app.pipeline.detect_objects", return_value=[{"label": "car"}]) as yolo, \
            patch("app.pipeline.extract_text", return_value=[]), \
            patch("app.pipeline.is_enabled", return_value=False):
        conn = database.begin.return_value.__enter__.return_value
        conn.execute.side_effect = [
            MagicMock(), MagicMock(**{"scalar.return_value": None}),
            MagicMock(**{"mappings.return_value.one.return_value": {"id": 1}}),
        ]
        result, stored = memory.process_and_store(scope, "camera:test", original, "image/png")
    privacy.assert_called_once_with(original)
    assert result["quality"]["enhanced"] == "gamma" and result["text"] == []
    assert yolo.call_args.args[0] not in {original, protected}
    assert stored["id"] == 1
    assert conn.execute.call_args.args[1]["image"] == protected
