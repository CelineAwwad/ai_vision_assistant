from io import BytesIO
from threading import Event

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from starlette.websockets import WebSocketDisconnect

from app import live
from app.main import app


@pytest.fixture(autouse=True)
def isolated_storage(monkeypatch):
    # WebSocket unit tests never create captures in the user's database.
    monkeypatch.setattr(live.live_storage, "save_frame", lambda *_: 1)


def jpeg(color):
    buffer = BytesIO()
    Image.new("RGB", (48, 32), color).save(buffer, format="JPEG")
    return buffer.getvalue()


def test_viewer_gets_latest_frame_from_paired_camera(monkeypatch):
    monkeypatch.setattr(live, "detect_objects", lambda _: [])
    with TestClient(app) as client:
        with client.websocket_connect("/live/publish") as phone:
            code = phone.receive_json()["code"]
            with client.websocket_connect("/live/publish") as other:
                other.receive_json()
                other.send_bytes(jpeg("red"))
                other.receive_json()
                for color in ("blue", "green"):
                    phone.send_bytes(jpeg(color))
                    assert phone.receive_json()["type"] == "ack"
                with client.websocket_connect("/live/watch/" + code.lower()) as viewer:
                    viewer.send_text("next")
                    assert viewer.receive_bytes() == jpeg("green")
                    viewer.send_text("next")
                    phone.send_bytes(jpeg("yellow"))
                    phone.receive_json()
                    assert viewer.receive_bytes() == jpeg("yellow")
                    phone.close()
                    viewer.send_text("next")
                    with pytest.raises(WebSocketDisconnect) as closed:
                        viewer.receive_bytes()
                    assert closed.value.code == 1000
        with client.websocket_connect("/live/watch/" + code) as viewer:
            with pytest.raises(WebSocketDisconnect) as expired:
                viewer.receive_bytes()
            assert expired.value.code == 1008


def test_slow_detector_does_not_block_camera_or_viewer(monkeypatch):
    started, release = Event(), Event()

    def slow_detector(_):
        started.set()
        release.wait(timeout=10)
        return [{"label": "person"}]

    monkeypatch.setattr(live, "detect_objects", slow_detector)
    with TestClient(app) as client, client.websocket_connect("/live/publish") as phone:
        code = phone.receive_json()["code"]
        try:
            phone.send_bytes(jpeg("red"))
            assert phone.receive_json()["type"] == "ack"
            assert started.wait(timeout=2)
            with client.websocket_connect("/live/watch/" + code) as viewer:
                phone.send_bytes(jpeg("green"))
                assert phone.receive_json()["type"] == "ack"
                viewer.send_text("next")
                assert viewer.receive_bytes() == jpeg("green")
        finally:
            release.set()


@pytest.mark.parametrize("data", [b"bad", b"x" * (1024 * 1024 + 1)])
def test_invalid_camera_frame_closes_publisher(data):
    with TestClient(app) as client, client.websocket_connect("/live/publish") as phone:
        phone.receive_json()
        phone.send_bytes(data)
        with pytest.raises(WebSocketDisconnect) as closed:
            phone.receive_json()
        assert closed.value.code == 1003
