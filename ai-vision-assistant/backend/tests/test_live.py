import asyncio
from threading import Event
from unittest.mock import patch

import httpx
import numpy as np
import pytest

from app import live
from app.main import app

OWNER = {"X-Memory-Session": "a" * 64}
OTHER = {"X-Memory-Session": "b" * 64}


def test_live_disabled_by_default(monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.delenv("LIVE_ENABLED", raising=False)
    monkeypatch.setenv("MEMORY_ENABLED", "true")
    with TestClient(app) as client:
        assert client.get("/live/status").json() == {"enabled": False}
        assert client.post("/live/sessions", headers=OWNER).status_code == 503


def test_actual_webrtc_relay_while_analysis_is_busy(monkeypatch):
    rtc = pytest.importorskip("aiortc")
    av = pytest.importorskip("av")
    monkeypatch.setenv("LIVE_ENABLED", "true")
    monkeypatch.setenv("MEMORY_ENABLED", "true")

    class Camera(rtc.VideoStreamTrack):
        async def recv(self):
            pts, base = await self.next_timestamp()
            rgb = np.zeros((240, 320, 3), dtype=np.uint8)
            column = (pts // 3000) % 240
            rgb[30:160, column:column+75, 1] = 230
            frame = av.VideoFrame.from_ndarray(rgb, format="rgb24")
            frame.pts, frame.time_base = pts, base
            return frame

    processing = Event()
    release = Event()
    samples = []

    def save(scope, stream, image, media):
        samples.append((scope, stream, image, media))
        processing.set()
        assert release.wait(15)
        return {"status": "processed", "quality": {"reasons": []}}, {"id": 1}

    async def send_offer(client, path, headers, peer):
        await peer.setLocalDescription(await peer.createOffer())
        local = peer.localDescription
        response = await client.post(path, headers=headers, json={"sdp": local.sdp, "type": local.type})
        assert response.status_code == 200, response.text
        await peer.setRemoteDescription(rtc.RTCSessionDescription(**response.json()))

    async def integration():
        publisher = rtc.RTCPeerConnection(rtc.RTCConfiguration(iceServers=[]))
        viewer = rtc.RTCPeerConnection(rtc.RTCConfiguration(iceServers=[]))
        publisher.addTrack(Camera())
        viewer.addTransceiver("video", direction="recvonly")
        received = asyncio.get_running_loop().create_future()

        @viewer.on("track")
        def track_ready(track):
            if not received.done():
                received.set_result(track)

        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                started = await client.post("/live/sessions", headers=OWNER)
                assert started.status_code == 201
                room_id, token = started.json()["view_code"].split(".")
                path = "/live/" + room_id
                assert (await client.get(path, headers=OTHER)).status_code == 404
                await send_offer(client, path + "/publish", OWNER, publisher)
                assert await asyncio.to_thread(processing.wait, 10)
                assert (await client.post(path + "/view", json={"sdp": "sdp", "type": "offer"})).status_code == 404
                await send_offer(client, path + "/view", {"X-Live-Viewer": token}, viewer)
                track = await asyncio.wait_for(received, 5)
                first = await asyncio.wait_for(track.recv(), 5)
                second = await asyncio.wait_for(track.recv(), 5)
                assert (first.width, first.height) == (320, 240)
                assert second.pts > first.pts
                assert processing.is_set() and not release.is_set()
                busy = await client.post(path + "/question", headers=OWNER, json={"question": "What is visible?"})
                assert busy.status_code == 503
                assert (await client.post(path + "/sampling", headers=OWNER, json={"enabled": False})).status_code == 200
                release.set()
                await asyncio.wait_for(live.rooms[room_id].analysis, 5)
                assert samples[0][1] == "camera:" + room_id
                assert samples[0][2].startswith(b"\xff\xd8") and samples[0][3] == "image/jpeg"
                with patch("app.live.process_image", return_value={"answer": "A moving green block."}) as analyze:
                    answer = await client.post(path + "/question", headers=OWNER,
                                               json={"question": "What is moving?", "language": "ar"})
                assert answer.json() == {"answer": "A moving green block."}
                assert analyze.call_args.args[0].startswith(b"\xff\xd8")
                assert analyze.call_args.kwargs == {"question": "What is moving?", "language": "ar"}
                assert (await client.delete(path, headers=OTHER)).status_code == 404
                assert (await client.delete(path, headers=OWNER)).status_code == 204
                assert room_id not in live.rooms
        finally:
            release.set()
            await live.shutdown()
            await publisher.close()
            await viewer.close()

    with patch("app.live.process_and_store", side_effect=save):
        asyncio.run(integration())
