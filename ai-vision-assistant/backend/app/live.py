"""Opt-in WebRTC video relay and bounded AI sampling for trusted LAN development."""
import asyncio
from dataclasses import dataclass, field
import os
import re
import secrets
from time import monotonic
from typing import Any

import cv2
from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.exc import SQLAlchemyError

from app.inference import run_inference
from app.memory import enabled as memory_enabled, process_and_store, session_scope
from app.pipeline import process_image

router = APIRouter(prefix="/live")
SAMPLE_SECONDS = 20
FRAME_MAX_AGE = 5
ROOM_LIMIT = 3
IDLE_SECONDS = 25


def live_enabled():
    return os.getenv("LIVE_ENABLED", "false").lower() in {"1", "true", "yes"}


@dataclass
class Room:
    scope: str
    code: str = field(default_factory=lambda: secrets.token_hex(32))
    publisher: Any = None
    viewer: Any = None
    relay: Any = None
    track: Any = None
    sampler: asyncio.Task | None = None
    analysis: asyncio.Task | None = None
    expiry: asyncio.Task | None = None
    latest: bytes | None = None
    latest_at: float = 0
    sampling: bool = True
    result: str = "Waiting for a camera frame."


rooms: dict[str, Room] = {}


class Offer(BaseModel):
    sdp: str = Field(min_length=1, max_length=32768)
    type: str = Field(pattern="^offer$")


class Sampling(BaseModel):
    enabled: bool


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    language: str = Field(default="en", pattern="^(en|ar)$")


def require_live():
    if not live_enabled():
        raise HTTPException(503, "Live video is disabled on the backend.")


def may_view(room: Room | None, token: str) -> bool:
    return bool(room and re.fullmatch(r"[0-9a-f]{64}", token)
                and secrets.compare_digest(room.code, token))


def owned(room_id: str, scope: str) -> Room:
    require_live()
    room = rooms.get(room_id)
    if room is None or room.scope != scope:
        raise HTTPException(404, "This live camera session is unavailable.")
    return room


async def close_room(room_id: str, room: Room):
    if rooms.get(room_id) is not room:
        return
    rooms.pop(room_id)
    for task in (room.sampler, room.expiry):
        if task is not None and task is not asyncio.current_task():
            task.cancel()
    room.latest = None
    if room.track is not None:
        room.track.stop()
    for peer in (room.viewer, room.publisher):
        if peer is not None:
            await peer.close()


async def expire_unpublished(room_id: str, room: Room):
    await asyncio.sleep(IDLE_SECONDS)
    if room.track is None:
        await close_room(room_id, room)


def jpeg(frame) -> bytes | None:
    # Resize before converting to BGR so even a high-resolution source is bounded.
    scale = min(1, 960 / max(frame.width, frame.height))
    if scale < 1:
        frame = frame.reformat(width=max(2, int(frame.width * scale) & ~1),
                               height=max(2, int(frame.height * scale) & ~1))
    ok, encoded = cv2.imencode(".jpg", frame.to_ndarray(format="bgr24"),
                               [cv2.IMWRITE_JPEG_QUALITY, 85])
    return encoded.tobytes() if ok else None


async def analyze(room_id: str, room: Room, image: bytes):
    try:
        result, row = await run_in_threadpool(
            run_inference, process_and_store, room.scope, "camera:" + room_id, image, "image/jpeg"
        )
        reasons = (result.get("quality") or {}).get("reasons", [])
        if row:
            room.result = "Useful frame saved."
        elif reasons:
            room.result = "Frame skipped: " + ", ".join(reasons) + "."
        else:
            room.result = "No usable result was saved."
    except HTTPException:
        room.result = "Analysis busy. A later frame will be sampled."
    except SQLAlchemyError:
        room.result = "Memory storage unavailable."
    except Exception:
        room.result = "Live frame analysis failed."


async def consume(room_id: str, room: Room):
    from aiortc.mediastreams import MediaStreamError

    # The relay's unbuffered subscription drops old video frames under load.
    track = room.relay.subscribe(room.track, buffered=False)
    sampled_at = 0.0
    try:
        while rooms.get(room_id) is room:
            frame = await asyncio.wait_for(track.recv(), IDLE_SECONDS)
            now = monotonic()
            if now - room.latest_at < 1:
                continue
            image = await run_in_threadpool(jpeg, frame)
            if image is None:
                continue
            room.latest, room.latest_at = image, now
            if room.sampling and now - sampled_at >= SAMPLE_SECONDS and (
                room.analysis is None or room.analysis.done()
            ):
                sampled_at = now
                room.analysis = asyncio.create_task(analyze(room_id, room, image))
    except (TimeoutError, MediaStreamError, OSError, ValueError, cv2.error):
        pass
    finally:
        track.stop()
        await close_room(room_id, room)


def peer_connection():
    try:
        from aiortc import RTCConfiguration, RTCPeerConnection
    except ImportError as exc:
        raise HTTPException(503, "Install the optional live-video backend requirements.") from exc
    # Local host ICE only. No external STUN/TURN is contacted by default.
    return RTCPeerConnection(RTCConfiguration(iceServers=[]))


async def respond(peer, offer):
    from aiortc import RTCSessionDescription

    try:
        await asyncio.wait_for(peer.setRemoteDescription(RTCSessionDescription(offer.sdp, offer.type)), 10)
        await asyncio.wait_for(peer.setLocalDescription(await peer.createAnswer()), 10)
    except Exception as exc:
        raise HTTPException(400, "Could not negotiate WebRTC. Check your local network and retry.") from exc
    return {"sdp": peer.localDescription.sdp, "type": peer.localDescription.type}


@router.get("/status")
def status():
    return {"enabled": live_enabled() and memory_enabled()}


@router.post("/sessions", status_code=201)
async def start(scope: str = Depends(session_scope)):
    require_live()
    peer = peer_connection()
    await peer.close()
    if len(rooms) >= ROOM_LIMIT:
        raise HTTPException(503, "All live camera slots are in use.")
    room_id = secrets.token_hex(16)
    room = rooms[room_id] = Room(scope)
    room.expiry = asyncio.create_task(expire_unpublished(room_id, room))
    return {"id": room_id, "view_code": f"{room_id}.{room.code}"}


@router.post("/{room_id}/publish")
async def publish(room_id: str, offer: Offer, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    if room.publisher is not None:
        raise HTTPException(409, "This camera already has a publisher.")
    from aiortc.contrib.media import MediaRelay

    peer = room.publisher = peer_connection()
    room.relay = MediaRelay()

    @peer.on("track")
    def on_track(track):
        if track.kind == "video" and room.track is None:
            room.track = track
            room.sampler = asyncio.create_task(consume(room_id, room))
        else:
            track.stop()

    @peer.on("connectionstatechange")
    async def on_connection():
        if peer.connectionState in {"failed", "closed"}:
            await close_room(room_id, room)

    try:
        answer = await respond(peer, offer)
        if room.track is None:
            raise HTTPException(400, "This offer does not contain a camera video track.")
        return answer
    except BaseException:
        await close_room(room_id, room)
        raise


@router.post("/{room_id}/view")
async def view(room_id: str, offer: Offer, token: str = Header("", alias="X-Live-Viewer")):
    require_live()
    room = rooms.get(room_id)
    if not may_view(room, token):
        raise HTTPException(404, "This live camera session is unavailable.")
    if room.track is None or room.latest is None:
        raise HTTPException(409, "The phone camera has not started sending frames.")
    if room.viewer is not None:
        raise HTTPException(409, "This camera already has a dashboard viewer.")
    peer = room.viewer = peer_connection()
    track = room.relay.subscribe(room.track, buffered=False)
    peer.addTrack(track)

    async def release():
        if room.viewer is peer:
            room.viewer = None
        track.stop()
        await peer.close()

    @peer.on("connectionstatechange")
    async def on_connection():
        if peer.connectionState in {"failed", "closed"}:
            await release()

    async def expire_viewer():
        await asyncio.sleep(15)
        if room.viewer is peer and peer.connectionState != "connected":
            await release()

    try:
        answer = await respond(peer, offer)
        asyncio.create_task(expire_viewer())
        return answer
    except BaseException:
        await release()
        raise


@router.delete("/{room_id}/view", status_code=204)
async def disconnect_viewer(room_id: str, token: str = Header("", alias="X-Live-Viewer")):
    require_live()
    room = rooms.get(room_id)
    if not may_view(room, token):
        raise HTTPException(404, "This live camera session is unavailable.")
    if room.viewer is not None:
        await room.viewer.close()
    return Response(status_code=204)


@router.get("/{room_id}")
async def state(room_id: str, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    return {"camera": room.latest is not None, "sampling": room.sampling, "analysis": room.result}


@router.post("/{room_id}/sampling")
async def sampling(room_id: str, update: Sampling, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    room.sampling = update.enabled
    return {"sampling": room.sampling}


@router.post("/{room_id}/question")
async def current_question(room_id: str, request: Question, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    question = request.question.strip()
    if not question:
        raise HTTPException(400, "Enter a question about the camera view.")
    if room.latest is None or monotonic() - room.latest_at > FRAME_MAX_AGE:
        raise HTTPException(409, "No recent camera frame is available.")
    data = await run_in_threadpool(
        run_inference, process_image, room.latest, question=question, language=request.language
    )
    return data


@router.delete("/{room_id}", status_code=204)
async def stop(room_id: str, scope: str = Depends(session_scope)):
    await close_room(room_id, owned(room_id, scope))
    return Response(status_code=204)


async def shutdown():
    for room_id, room in list(rooms.items()):
        await close_room(room_id, room)
