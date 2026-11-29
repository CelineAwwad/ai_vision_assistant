"""Contract tests for the Expo JPEG relay, using synthetic frames and no database."""
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic, sleep
from datetime import datetime, timedelta, timezone
from io import BytesIO
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image
import numpy as np

from app import live, memory, privacy
from app.main import app


TOKEN = "e" * 64
HEADERS = {"X-Memory-Session": TOKEN}


def jpeg(color):
    buffer = BytesIO()
    Image.new("RGB", (32, 24), color).save(buffer, format="JPEG")
    return buffer.getvalue()


def enable_live(monkeypatch):
    monkeypatch.setenv("LIVE_ENABLED", "true")
    monkeypatch.setenv("LIVE_JPEG_FPS", "2")
    monkeypatch.setenv("MEMORY_ENABLED", "true")


def test_websocket_broadcasts_protected_jpeg_without_storage_consent(monkeypatch):
    enable_live(monkeypatch)
    original, blurred = jpeg("red"), jpeg("gray")
    with TestClient(app) as client, patch.object(live, "blur_faces", return_value=blurred), \
            patch.object(live, "process_and_store") as store:
        session = client.post("/live/sessions", headers=HEADERS, json={}).json()
        room_id, viewer_token, transport = session["view_code"].split(".")
        assert transport == "ws"
        path = f"/live/{room_id}"
        with client.websocket_connect(path + "/send-jpeg") as publisher:
            publisher.send_text(TOKEN)
            assert publisher.receive_json() == {"type": "ready", "interval_ms": 500, "capture_interval_ms": 333}
            publisher.send_bytes(original)
            assert publisher.receive_json()["status"] == "accepted"
            publisher.send_bytes(original)
            assert publisher.receive_json()["status"] == "dropped"
            with client.websocket_connect(path + "/watch-jpeg") as watcher:
                watcher.send_text(viewer_token)
                watcher.send_text("next")
                assert watcher.receive_bytes() == blurred
            assert client.get(path, headers=HEADERS).json()["camera"]
            store.assert_not_called()


def test_websocket_blocks_frames_when_face_processing_fails(monkeypatch):
    enable_live(monkeypatch)
    with TestClient(app) as client, patch.object(live, "blur_faces", side_effect=RuntimeError), \
            patch.object(live, "process_and_store") as store:
        session = client.post("/live/sessions", headers=HEADERS,
                              json={"storage_consent": True}).json()
        path = "/live/" + session["id"]
        with client.websocket_connect(path + "/send-jpeg") as publisher:
            publisher.send_text(TOKEN)
            publisher.receive_json()
            publisher.send_bytes(jpeg("blue"))
            assert publisher.receive_json()["status"] == "privacy_unavailable"
            assert not client.get(path, headers=HEADERS).json()["camera"]
            store.assert_not_called()


def test_relative_questions_use_a_bounded_capture_time_window(monkeypatch):
    enable_live(monkeypatch)
    now = datetime(2026, 11, 29, 12, tzinfo=timezone.utc)
    for question in ("What did I pass five minutes ago?", "شو مرقت قبل خمس دقايق؟", "قبل ٥ دقائق", "شو شفت من خمس دقايق؟"):
        assert memory.relative_time(question, now) == now - timedelta(minutes=5)
        with TestClient(app) as client, patch.object(memory, "query_frames", return_value=[]) as query:
            result = client.post("/memory/ask", headers=HEADERS, json={"question": question})
            assert result.json()["status"] == "not_found"
            _, text, since, until = query.call_args.args
            assert not text
            assert until - since == timedelta(minutes=1)
            assert query.call_args.kwargs["nearest"] == since + timedelta(seconds=30)


def test_warning_requires_clear_explicit_sign_text():
    assert live.warning_label([{"text": "CAUTION", "confidence": 0.95}]) == "caution"
    assert live.warning_label([{"text": "ممنوع الدخول", "confidence": 0.95}]) == "ممنوع الدخول"
    assert live.warning_label([{"text": "CAUTION", "confidence": 0.5}]) is None
    assert live.warning_label([{"text": "door", "confidence": 0.99}]) is None


def test_privacy_filter_rewrites_the_detected_region():
    class Detector:
        def setInputSize(self, size):
            assert size == (64, 64)

        def detect(self, frame):
            return 1, np.array([[20, 20, 24, 24]])

    grid = ((np.indices((64, 64)).sum(axis=0) % 2) * 255).astype("uint8")
    original = BytesIO()
    Image.fromarray(grid).save(original, "JPEG", quality=95)
    with patch.object(privacy, "detector", return_value=Detector()):
        encoded = privacy.blur_faces(original.getvalue())
    with Image.open(BytesIO(encoded)) as blurred:
        pixels = np.asarray(blurred.convert("L"))
        assert pixels[24:40, 24:40].std() < 10
        assert pixels[:8, :8].std() > 100


def test_live_status_and_room_access(monkeypatch):
    monkeypatch.delenv("LIVE_ENABLED", raising=False)
    monkeypatch.setenv("MEMORY_ENABLED", "true")
    with TestClient(app) as client:
        assert client.get("/live/status").json() == {"enabled": False}
        assert client.post("/live/sessions", headers=HEADERS).status_code == 503
        enable_live(monkeypatch)
        room = client.post("/live/sessions", headers=HEADERS).json()
        path = "/live/" + room["id"]
        assert client.get(path, headers={"X-Memory-Session": "f" * 64}).status_code == 404
        assert not live.rooms[room["id"]].storage_consent
        assert client.post(path + "/consent", headers={"X-Memory-Session": "f" * 64},
                           json={"enabled": True}).status_code == 404
        assert client.post(path + "/consent", headers=HEADERS, json={"enabled": True}).json()["storage_consent"]
        assert not client.post(path + "/consent", headers=HEADERS, json={"enabled": False}).json()["storage_consent"]
        assert client.delete(path, headers=HEADERS).status_code == 204
        assert client.get(path, headers=HEADERS).status_code == 404


def test_jpeg_viewer_keeps_receiving_while_question_waits_for_analysis(monkeypatch):
    enable_live(monkeypatch)
    entered, release = Event(), Event()
    captures = [jpeg("gray"), jpeg("blue")]
    def store(scope, stream, frame, media, **options):
        assert frame == captures[0]
        assert media == "image/jpeg"
        assert options["privacy_protected"]
        entered.set()
        assert release.wait(5)
        return {"text": [], "quality": {"reasons": []}}, {"id": 1}

    with TestClient(app) as client, ThreadPoolExecutor(max_workers=1) as waiter, \
            patch.object(live, "blur_faces", side_effect=captures), \
            patch.object(live, "process_and_store", side_effect=store) as persist, \
            patch.object(live, "evaluate_frame", return_value={"should_process": True}), \
            patch.object(live, "process_image", return_value={"answer": "A blue frame."}):
        room = client.post("/live/sessions", headers=HEADERS, json={"storage_consent": True}).json()
        room_id, key, _ = room["view_code"].split(".")
        path = "/live/" + room_id
        with client.websocket_connect(path + "/send-jpeg") as sender, \
                client.websocket_connect(path + "/watch-jpeg") as viewer:
            try:
                sender.send_text(TOKEN)
                interval = sender.receive_json()["interval_ms"] / 1000
                viewer.send_text(key)
                viewer.send_text("next")
                sender.send_bytes(jpeg("red"))
                assert sender.receive_json()["status"] == "accepted"
                assert viewer.receive_bytes() == captures[0]
                assert entered.wait(3)
                result = waiter.submit(client.post, path + "/question", headers=HEADERS,
                                       json={"question": "What is visible?", "language": "ar"})
                deadline = monotonic() + 3
                while not live.rooms[room_id].questions and monotonic() < deadline:
                    sleep(.01)
                assert live.rooms[room_id].questions == 1
                sleep(interval)
                viewer.send_text("next")
                sender.send_bytes(jpeg("green"))
                assert sender.receive_json()["status"] == "accepted"
                assert viewer.receive_bytes() == captures[1]
                assert not result.done()
                release.set()
                assert result.result(timeout=3).json() == {"answer": "A blue frame."}
                persist.assert_called_once()
            finally:
                release.set()

def test_live_limits_and_consent(monkeypatch):
    import asyncio

    enable_live(monkeypatch)
    monkeypatch.setenv("LIVE_MAX_SAVED_PER_SESSION", "1")
    room = live.Room("scope", storage_consent=True, sign_alerts=True)
    monkeypatch.setitem(live.rooms, "room", room)
    now = datetime.now(timezone.utc)
    sample = jpeg("gray")
    evidence = {"text": [{"text": "ROOM 204", "confidence": .95}], "objects": []}
    clock = [100.0]
    monkeypatch.setattr(live, "monotonic", lambda: clock[0])
    with patch.object(live, "evaluate_frame", return_value={"should_process": True}), \
            patch.object(live, "process_image", return_value=evidence) as analyze, \
            patch.object(live, "process_and_store", return_value=(evidence, {"id": 1})) as save:
        asyncio.run(live.analyze("room", room, sample, now))
        assert analyze.call_args.kwargs["describe"]
        assert save.call_args.kwargs["observed_at"] == now
        assert save.call_args.kwargs["privacy_protected"]
        assert save.call_args.kwargs["allow_store"]()
        clock[0] += 3
        asyncio.run(live.analyze("room", room, sample, now))
        assert analyze.call_count == 1
        clock[0] += 15
        asyncio.run(live.analyze("room", room, sample, now))
        assert analyze.call_count == 2
        assert not analyze.call_args.kwargs["describe"]
        assert room.saved_count == 1
        save.assert_called_once()
        room.storage_consent = False
        assert not save.call_args.kwargs["allow_store"]()


def test_sign_reading_deduplicates_and_yields_to_questions(monkeypatch):
    room = live.Room("scope", sign_alerts=True)
    now = datetime.now(timezone.utc)
    clock = [100.0]
    monkeypatch.setattr(live, "monotonic", lambda: clock[0])
    live.announce_sign(room, {"text": [{"text": "ROOM 204", "confidence": .95}]}, now)
    assert room.warning["label"] == "room 204"
    last = room.warning
    clock[0] += 10
    live.announce_sign(room, {"text": [{"text": "ROOM 204", "confidence": .95}]}, now)
    assert room.warning is last
    room.questions = 1
    live.announce_sign(room, {"text": [{"text": "مكتبة", "confidence": .99}]}, now)
    assert room.warning is last

def test_obstacle_delivery_over_live_websocket_without_saving(monkeypatch):
    enable_live(monkeypatch)
    monkeypatch.setenv("LIVE_OBSTACLE_SECONDS", "1")
    monkeypatch.setenv("LIVE_EVALUATE_SECONDS", "1")
    original, protected = jpeg("red"), jpeg("gray")
    with TestClient(app) as client, patch.object(live, "blur_faces", return_value=protected), \
            patch.object(live, "evaluate_frame", side_effect=[
                {"should_process": True}, {"should_process": False, "reasons": ["duplicate"]}
            ]), patch.object(live, "process_image", return_value={"text": [], "objects": []}), \
            patch.object(live, "assess_obstacle", return_value="closed_door") as classify, \
            patch.object(live, "process_and_store") as persist:
        room = client.post("/live/sessions", headers=HEADERS, json={"obstacle_alerts": True}).json()
        room_id, viewer_key, _ = room["view_code"].split(".")
        path = "/live/" + room_id
        with client.websocket_connect(path + "/send-jpeg") as publisher, \
                client.websocket_connect(path + "/watch-jpeg") as viewer:
            publisher.send_text(TOKEN)
            assert publisher.receive_json()["type"] == "ready"
            viewer.send_text(viewer_key)
            viewer.send_text("next")
            publisher.send_bytes(original)
            assert publisher.receive_json()["status"] == "accepted"
            assert viewer.receive_bytes() == protected
            deadline = monotonic() + 2
            while classify.call_count < 1 and monotonic() < deadline:
                sleep(.01)
            assert classify.call_count == 1
            assert client.get(path, headers=HEADERS).json()["obstacle"] is None
            sleep(1.05)
            publisher.send_bytes(original)
            assert publisher.receive_json()["status"] == "accepted"
            deadline = monotonic() + 2
            notice = None
            while notice is None and monotonic() < deadline:
                notice = client.get(path, headers=HEADERS).json()["obstacle"]
                if notice is None:
                    sleep(.01)
            assert notice and notice["kind"] == "closed_door" and notice["uncertain"] is False
            assert all(call.args == (protected,) for call in classify.call_args_list)
            persist.assert_not_called()
