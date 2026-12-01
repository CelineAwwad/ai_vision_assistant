"""Ephemeral iPhone camera sessions, served by a single FastAPI worker."""
import asyncio
import logging
import os
import json
import secrets
from contextlib import suppress
from io import BytesIO
from time import monotonic

from fastapi import APIRouter, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from PIL import Image, UnidentifiedImageError

from app.inference import run_inference
from app.object_detection import detect_objects
from app.privacy import blur_faces
from app import live_storage
from app.hazards import inspect_hazards

router = APIRouter(prefix="/live")
log = logging.getLogger(__name__)


class Session:
    def __init__(self):
        self.frame = b""
        self.received_at = 0.0
        self.sequence = 0
        self.changed = asyncio.Event()
        self.ended = False

    def wake_viewers(self):
        self.changed.set()
        self.changed = asyncio.Event()


sessions: dict[str, Session] = {}


@router.post("/{code}/snapshot")
async def snapshot(code: str):
    session = sessions.get(code.upper())
    if session is None or not session.frame or monotonic() - session.received_at > 3:
        raise HTTPException(409, "Wait for the camera to send a frame.")
    try:
        frame_id = await run_in_threadpool(live_storage.save_frame, code.upper(), session.frame)
    except Exception as exc:
        raise HTTPException(503, "Could not save the question frame. Check the database.") from exc
    return {"frame_id": frame_id}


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
async def publish(socket: WebSocket, detect: bool = True, alerts: bool = False):
    await socket.accept()
    code = secrets.token_hex(5).upper()
    while code in sessions:
        code = secrets.token_hex(5).upper()
    session = sessions[code] = Session()
    detection = None
    next_analysis = 0.0
    saving = None
    warning_task = None
    warning_started = 0.0
    next_save = next_warning = 0.0
    question_active = False
    obstacle_tracks = {}
    warning_interval = 1.0 if os.getenv("OBSTACLE_PROVIDER") in {"yolo_depth", "pretrained_depth", "pretrained_doors"} else 2.0
    try:
        await socket.send_json({"type": "ready", "code": code,
                                "warning_status": "loading" if alerts else "disabled",
                                "warnings": []})
        while True:
            message = await asyncio.wait_for(socket.receive(), timeout=30)
            if message["type"] == "websocket.disconnect":
                break
            if message.get("text"):
                try:
                    control = json.loads(message["text"])
                    if control.get("type") != "question" or type(control.get("active")) is not bool:
                        raise ValueError()
                    question_active = control["active"]
                except (ValueError, AttributeError):
                    await socket.close(1003, "Invalid camera control")
                    break
                continue
            frame = message.get("bytes")
            if not frame or not valid_frame(frame):
                await socket.close(1003, "Expected a JPEG up to 1 MiB and 2 megapixels")
                break
            try:
                frame = await run_in_threadpool(blur_faces, frame)
            except Exception:
                log.exception("Face privacy unavailable")
                session.frame = b""
                await socket.send_json({"type": "ack", "privacy_status": "unavailable"})
                continue
            session.frame = frame
            session.received_at = monotonic()
            session.sequence += 1
            session.wake_viewers()
            reply = {"type": "ack"}
            if saving is not None and saving.done():
                try:
                    reply.update(saved_frame_id=saving.result(), storage_status="saved")
                except Exception:
                    log.exception("Live frame storage failed")
                    reply["storage_status"] = "unavailable"
                saving = None
            if saving is None and monotonic() >= next_save:
                saving = asyncio.create_task(run_in_threadpool(live_storage.save_frame, code, frame))
                next_save = monotonic() + live_storage.SAVE_INTERVAL
            if warning_task is not None and warning_task.done():
                result = warning_task.result()
                if monotonic() - warning_started <= 10:
                    reply.update(result, warning_age=monotonic() - warning_started)
                warning_task = None
            if alerts and warning_task is None and monotonic() >= next_warning:
                warning_started = monotonic()
                warning_task = asyncio.create_task(inspect_hazards(frame, obstacle_tracks))
                next_warning = monotonic() + warning_interval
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
        if warning_task is not None:
            warning_task.cancel()
            with suppress(asyncio.CancelledError):
                await warning_task
        if saving is not None:
            with suppress(Exception):
                await saving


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
