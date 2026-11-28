from datetime import datetime, timedelta, timezone
from io import BytesIO
from threading import Event
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
from PIL import Image
import httpx
import pytest

from app import live_history as history, live
from app.main import app

AT = datetime(2026, 11, 27, 12, tzinfo=timezone.utc)


@pytest.mark.parametrize(("question", "expected"), [
    ("What is in front of me?", None),
    ("Read the sign before me.", None),
    ("What was written on this sign?", None),
    ("What was there one minute ago?", ("time", 60)),
    ("What did I see 30 seconds ago?", ("time", 30)),
    ("What was here half a minute ago?", ("time", 30)),
    ("Describe the previous frame", ("previous", None)),
    ("What did the sign I passed earlier say?", ("search", None)),
    ("شو كان قدامي قبل دقيقة؟", ("time", 60)),
    ("شو شفت قبل ٣٠ ثانية؟", ("time", 30)),
    ("شو كان هون قبل دقيقتين؟", ("time", 120)),
    ("صف الصورة السابقة", ("previous", None)),
    ("What did I see yesterday?", ("unavailable", None)),
])
def test_history_intent(question, expected):
    assert history.history_reference(question) == expected


def rows():
    return [{"id": 20 - i, "captured_at": AT - timedelta(seconds=5 * i)} for i in range(1, 16)]


def test_relative_time_uses_anchor_and_rejects_gaps():
    assert history.select_by_time(rows(), AT, 60)["captured_at"] == AT - timedelta(seconds=60)
    assert history.select_by_time(rows(), AT, 180) is None
    assert history.select_by_time([rows()[0], rows()[-1]], AT, 30) is None


def test_search_has_bounded_even_sample():
    records = [{"id": i} for i in range(120)]
    sampled = history.sample_frames(records)
    assert len(sampled) == 24 and len({row["id"] for row in sampled}) == 24
    assert sampled[0] == records[0] and sampled[-1] == records[-1]


def test_query_limits_history_to_same_session_before_utterance(monkeypatch):
    engine = MagicMock()
    conn = engine.connect.return_value.__enter__.return_value
    conn.execute.return_value.mappings.return_value = []
    monkeypatch.setattr(history, "engine", engine)
    history.past_frames("abcd", AT)
    statement, params = conn.execute.call_args.args
    assert "session_code = :code" in str(statement)
    assert params["code"] == "ABCD" and params["before"] == AT - timedelta(seconds=1)


def test_live_reference_uses_previous_frame_while_present_questions_use_anchor(monkeypatch):
    monkeypatch.setattr(history.live_storage, "get_frame", lambda *_: {"captured_at": AT})
    monkeypatch.setattr(history, "past_frames", lambda *_: rows())
    answer = MagicMock(return_value={"answer": "A desk.", "captured_at": AT})
    monkeypatch.setattr(history.live_storage, "question", answer)
    client = TestClient(app)
    response = client.post("/live/SESSION/ask", json={"question": "What was there a minute ago?", "anchor_id": 99})
    assert response.status_code == 200
    assert response.json()["source"] == "history"
    assert answer.call_args.args[1] == 8
    assert "60 seconds earlier" in response.json()["answer"]
    response = client.post("/live/SESSION/ask", json={"question": "What is here?", "anchor_id": 99})
    assert response.json()["source"] == "current"
    assert answer.call_args.args[1] == 99


def test_missing_history_does_not_fall_back_to_current_image(monkeypatch):
    monkeypatch.setattr(history, "past_frames", lambda *_: [])
    answer = MagicMock()
    monkeypatch.setattr(history.live_storage, "question", answer)
    client = TestClient(app)
    result = client.post("/live/SESSION/ask", json={"question": "Describe the previous frame"}).json()
    assert result["source"] == "history" and result["captured_at"] is None
    answer.assert_not_called()
    assert client.post("/live/SESSION/ask", json={"question": "What is here?"}).json() == {"source": "upload"}


def test_sheet_rejects_invalid_selection_and_releases_slot(monkeypatch):
    buffer = BytesIO()
    Image.new("RGB", (32, 32), "red").save(buffer, format="JPEG")
    frame = {"image": buffer.getvalue()}
    monkeypatch.setattr(history, "available_memory_bytes", lambda: None)
    response = httpx.Response(200, json={"choices": [{"message": {"content": '{"frame": 99}'}}]},
                              request=httpx.Request("POST", "http://test"))
    monkeypatch.setattr(history.httpx, "post", lambda *_, **__: response)
    with pytest.raises(ValueError): history.find_in_sheet([frame], "Find the sign from earlier")
    assert history._slot.acquire(blocking=False)
    history._slot.release()


def test_history_search_does_not_stop_streaming(monkeypatch):
    started, release = Event(), Event()
    def slow_search(*_):
        started.set()
        release.wait(timeout=5)
        return None, 1
    monkeypatch.setattr(history, "search_frames", slow_search)
    monkeypatch.setattr(history, "is_enabled", lambda: True)
    monkeypatch.setattr(history, "past_frames", lambda *_: rows())
    monkeypatch.setattr(live.live_storage, "save_frame", lambda *_: 1)
    buffer = BytesIO()
    Image.new("RGB", (48, 32), "red").save(buffer, format="JPEG")
    from concurrent.futures import ThreadPoolExecutor
    with TestClient(app) as client, client.websocket_connect("/live/publish?detect=false") as phone:
        code = phone.receive_json()["code"]
        with ThreadPoolExecutor(max_workers=1) as pool:
            response = pool.submit(client.post, f"/live/{code}/ask", json={"question": "What sign did I see earlier?"})
            try:
                assert started.wait(timeout=2)
                phone.send_bytes(buffer.getvalue())
                assert phone.receive_json()["type"] == "ack"
                with client.websocket_connect(f"/live/watch/{code}") as viewer:
                    viewer.send_text("next")
                    assert viewer.receive_bytes() == buffer.getvalue()
            finally:
                release.set()
            assert response.result().status_code == 200
