"""Ephemeral iPhone camera sessions, served by a single FastAPI worker."""
import asyncio
import logging
import secrets
from io import BytesIO
from time import monotonic

from fastapi import APIRouter, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from PIL import Image, UnidentifiedImageError

from app.inference import run_inference
from app.object_detection import detect_objects

router = APIRouter(prefix="/live")
log = logging.getLogger(__name__)


class Session:
    def __init__(self):
        self.frame = b""
        self.sequence = 0
        self.changed = asyncio.Event()
        self.ended = False

    def wake_viewers(self):
        self.changed.set()
        self.changed = asyncio.Event()


sessions: dict[str, Session] = {}


@router.get("/discovery")
async def discover(request: Request, response: Response):
    loopback = {"localhost", "127.0.0.1", "::1"}
    if not request.client or request.client.host not in loopback or request.url.hostname not in loopback:
        raise HTTPException(403, "Automatic pairing is available on the backend computer.")
    response.headers["Cache-Control"] = "no-store"
    return {"code": next(iter(sessions)) if len(sessions) == 1 else None, "count": len(sessions)}


def valid_frame(data: bytes) -> bool:
    if not data or len(data) > 1024 * 1024 or not data.endswith(b"\xff\xd9"):
        return False
    try:
        with Image.open(BytesIO(data)) as image:
            return image.format == "JPEG" and image.width * image.height <= 2_000_000
    except (UnidentifiedImageError, ValueError, OSError, Image.DecompressionBombError):
        return False


async def analyze(frame: bytes):
    try:
        objects = await run_in_threadpool(run_inference, detect_objects, frame)
        return {"labels": sorted({obj["label"] for obj in objects})}
    except HTTPException:
        return {"analysis_status": "busy"}
    except Exception:
        log.exception("Live object detection failed")
        return {"analysis_status": "unavailable"}


@router.websocket("/publish")
async def publish(socket: WebSocket, detect: bool = True):
    await socket.accept()
    code = secrets.token_hex(5).upper()
    while code in sessions:
        code = secrets.token_hex(5).upper()
    session = sessions[code] = Session()
    detection = None
    next_analysis = 0.0
    try:
        await socket.send_json({"type": "ready", "code": code})
        while True:
            message = await asyncio.wait_for(socket.receive(), timeout=30)
            if message["type"] == "websocket.disconnect":
                break
            frame = message.get("bytes")
            if not frame or not valid_frame(frame):
                await socket.close(1003, "Expected a JPEG up to 1 MiB and 2 megapixels")
                break
            session.frame = frame
            session.sequence += 1
            session.wake_viewers()
            reply = {"type": "ack"}
            if detection is not None and detection.done():
                reply.update(detection.result())
                detection = None
            if detect and detection is None and monotonic() >= next_analysis:
                detection = asyncio.create_task(analyze(frame))
                next_analysis = monotonic() + 1
            await socket.send_json(reply)
    except TimeoutError:
        await socket.close(1001, "Camera timed out")
    except WebSocketDisconnect:
        pass
    finally:
        sessions.pop(code, None)
        session.ended = True
        session.frame = b""
        session.wake_viewers()
        if detection is not None:
            await detection


@router.websocket("/watch/{code}")
async def watch(socket: WebSocket, code: str):
    await socket.accept()
    session = sessions.get(code.upper())
    if session is None:
        await socket.close(1008, "Unknown or expired camera code")
        return
    last = 0
    try:
        while not session.ended:
            message = await asyncio.wait_for(socket.receive(), timeout=30)
            if message["type"] == "websocket.disconnect":
                return
            if message.get("text") != "next":
                await socket.close(1003, "Expected next")
                return
            while last == session.sequence and not session.ended:
                await asyncio.wait_for(session.changed.wait(), timeout=30)
            if session.ended:
                break
            last = session.sequence
            await socket.send_bytes(session.frame)
        await socket.close(1000, "Camera stopped")
    except TimeoutError:
        await socket.close(1001, "Viewer timed out")
    except WebSocketDisconnect:
        pass
