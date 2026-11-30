"""Opt-in WebSocket JPEG relay and bounded AI sampling for trusted LAN development."""
import asyncio
from datetime import datetime, timezone
from io import BytesIO
import json
from dataclasses import dataclass, field
import os
import re
import secrets
from time import monotonic
from fastapi import APIRouter, Depends, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy.exc import SQLAlchemyError

from app.inference import run_inference, interactive_inference, interactive_slot
from app.memory import HistoricalQuestion, ask, enabled as memory_enabled, process_and_store, relative_time, scope_for, session_scope, words
from app.image_processing import evaluate_frame, improve_mild_darkness
from app.obstacle import assess_obstacle
from app.pipeline import process_image
from app.privacy import blur_faces

router = APIRouter(prefix="/live")
FRAME_MAX_AGE = 5
ROOM_LIMIT = 3
IDLE_SECONDS = 25


def live_enabled():
    return os.getenv("LIVE_ENABLED", "false").lower() in {"1", "true", "yes"}


@dataclass
class Room:
    scope: str
    code: str = field(default_factory=lambda: secrets.token_hex(32))
    analysis: asyncio.Task | None = None
    expiry: asyncio.Task | None = None
    latest: bytes | None = None
    latest_at: float = 0
    sampling: bool = True
    storage_consent: bool = False
    sign_alerts: bool = False
    obstacle_alerts: bool = False
    sampled_at: float = 0
    evaluated_at: float = 0
    described_at: float = 0
    assessed_at: float = 0
    obstacle_evidence: tuple[str, datetime] | None = None
    obstacle: dict | None = None
    obstacle_announced: dict[str, float] = field(default_factory=dict)
    saved_at: float = 0
    saved_count: int = 0
    previous_sample: bytes | None = None
    previous_evidence: tuple | None = None
    candidate: tuple[bytes, datetime, float] | None = None
    consent_from: datetime | None = None
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    socket_active: bool = False
    socket_viewer: bool = False
    privacy_blocked: bool = False
    questions: int = 0
    warning: dict | None = None
    warned_labels: dict = field(default_factory=dict)
    result: str = "Waiting for a camera frame."


rooms: dict[str, Room] = {}


class StartRoom(BaseModel):
    storage_consent: bool = False
    sign_alerts: bool = False
    obstacle_alerts: bool = False


class Sampling(BaseModel):
    enabled: bool


class Consent(BaseModel):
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
    if room.expiry is not None and room.expiry is not asyncio.current_task():
        room.expiry.cancel()
    room.storage_consent = room.sampling = False
    room.latest = room.candidate = None
    room.changed.set()


async def expire_unpublished(room_id: str, room: Room):
    await asyncio.sleep(IDLE_SECONDS)
    if not room.socket_active:
        await close_room(room_id, room)


SIGN_PREFIXES = {"exit", "room", "library", "warning", "danger", "caution",
                 "entrance", "مخرج", "خروج", "غرفة", "قاعة", "مكتبة",
                 "تحذير", "انتبه", "خطر", "ممنوع", "مدخل"}


def sign_text(lines, minimum):
    for line in lines:
        tokens = words(line["text"])
        if not tokens or len(tokens) > 10 or line.get("confidence", 0) < minimum:
            continue
        label = " ".join(tokens)
        if (tokens[0] in SIGN_PREFIXES or tokens[0].removeprefix("ال") in SIGN_PREFIXES
                or label in {"no entry", "do not enter", "wet floor"}):
            return label
    return None


def warning_label(lines):
    return sign_text(lines, 0.80)


def evidence_signature(result):
    text = {" ".join(words(item["text"])) for item in result.get("text", [])
            if item.get("confidence", 0) >= 0.60}
    objects = {item["label"] for item in result.get("objects", [])}
    return frozenset(text - {""}), frozenset(objects)


def announce_sign(room, evidence, observed_at):
    if not room.sign_alerts or not room.sampling or room.questions:
        return
    if (datetime.now(timezone.utc) - observed_at).total_seconds() > 8:
        return
    lines = evidence.get("text", [])
    label = warning_label(lines)
    tentative = sign_text(lines, 0.5) if label is None else None
    if label is None and tentative is None:
        return
    arabic = bool(re.search(r"[\u0600-\u06ff]", label or tentative))
    key = label or ("uncertain-ar" if arabic else "uncertain-en")
    now = monotonic()
    room.warned_labels = {key: seen for key, seen in room.warned_labels.items() if now - seen < 60}
    if key not in room.warned_labels:
        room.warned_labels[key] = now
        room.warning = {"label": label, "language": "ar" if arabic else "en",
                        "id": secrets.token_hex(8), "display_until": now + 8}


def obstacle_ready(room, label, captured_at, now):
    previous = room.obstacle_evidence
    room.obstacle_evidence = None
    age = (datetime.now(timezone.utc) - captured_at).total_seconds()
    if not room.sampling or room.questions or interactive_slot.locked() or age > 8:
        return
    if label in {None, "none", "open_door"}:
        room.obstacle = None
        return
    room.obstacle_evidence = label, captured_at
    if previous is None:
        return
    prior_label, prior_time = previous
    previous_kind = prior_label.removeprefix("possible_")
    kind = label.removeprefix("possible_")
    if previous_kind != kind or not 0 < (captured_at - prior_time).total_seconds() <= 18:
        return
    if now - room.obstacle_announced.get(kind, float("-inf")) < 30:
        return
    room.obstacle_announced[kind] = now
    room.obstacle = {"kind": kind, "uncertain": label != kind or prior_label != kind,
                     "id": secrets.token_hex(8), "display_until": now + 5}


async def analyze(room_id: str, room: Room, image: bytes, observed_at):
    loop = asyncio.get_running_loop()
    try:
        quality = await run_in_threadpool(evaluate_frame, image, previous_frame=room.previous_sample)
        if room.questions or not room.sampling or interactive_slot.locked() or rooms.get(room_id) is not room:
            return
        if quality.get("reasons") == ["too_dark"]:
            _, quality = await run_in_threadpool(improve_mild_darkness, image, quality)
        if room.candidate and (datetime.now(timezone.utc) - room.candidate[1]).total_seconds() > FRAME_MAX_AGE:
            room.candidate = None
        if quality["should_process"]:
            score = quality.get("blur_score", 0)
            if room.candidate is None or score >= room.candidate[2]:
                room.candidate = (image, observed_at, score)
        # Stable views still need a second capture for an obstacle assessment.
        if room.candidate is None and quality.get("reasons") == ["duplicate"] and room.obstacle_alerts:
            await run_in_threadpool(run_inference, check_obstacle, room, image, observed_at)
        if room.candidate is None:
            room.result = "Frame skipped: " + ", ".join(quality.get("reasons", [])) + "."
            return
        now = monotonic()
        if room.sampled_at and now - room.sampled_at < positive_setting("LIVE_SAMPLE_SECONDS", 4, 3600):
            return
        image, observed_at, _ = room.candidate
        room.candidate = None
        def work():
            if room.questions or not room.sampling or interactive_slot.locked() or rooms.get(room_id) is not room:
                return {}, None
            room.sampled_at, room.previous_sample = now, image
            can_store = (room.storage_consent
                         and (room.consent_from is None or observed_at >= room.consent_from)
                         and room.saved_count < positive_setting("LIVE_MAX_SAVED_PER_SESSION", 60, 10000)
                         and (not room.saved_at or now - room.saved_at >= positive_setting("LIVE_SAVE_SECONDS", 10, 3600)))
            describe = can_store and (not room.described_at or now - room.described_at >= positive_setting("LIVE_QWEN_SECONDS", 20, 3600))
            def evidence_ready(result):
                if room.sign_alerts:
                    loop.call_soon_threadsafe(announce_sign, room, result, observed_at)
            if describe and not room.questions and not interactive_slot.locked():
                describe = now - room.assessed_at >= obstacle_interval()
                if describe:
                    room.described_at = now
            else:
                describe = False
            result = process_image(image, describe=describe, on_evidence=evidence_ready)
            if not describe:
                check_obstacle(room, image, observed_at)
            evidence = evidence_signature(result)
            if (can_store and room.storage_consent
                    and (evidence != room.previous_evidence or result.get("scene_description"))):
                outcome = process_and_store(
                    room.scope, "camera:" + room_id, image, "image/jpeg", observed_at=observed_at,
                    allow_store=lambda: (room.storage_consent and room.sampling
                                        and (room.consent_from is None or observed_at >= room.consent_from)), privacy_protected=True, processed=result,
                )
                if outcome[1] is not None:
                    room.previous_evidence = evidence
                return outcome
            return result, None
        result, row = await run_in_threadpool(run_inference, work)
        if row:
            room.saved_count += 1
            room.saved_at = now
            room.result = "Useful frame saved."
        elif (result.get("quality") or {}).get("reasons"):
            room.result = "Frame skipped: " + ", ".join(result["quality"]["reasons"]) + "."
        else:
            room.result = "Live frame evaluated."
    except HTTPException:
        room.result = "Analysis busy. A later frame will be sampled."
    except SQLAlchemyError:
        room.result = "Memory storage unavailable."
    except Exception:
        room.result = "Live frame evaluation failed."


def positive_setting(name: str, default: int, maximum: int) -> int:
    try:
        return max(1, min(maximum, int(os.getenv(name, default))))
    except ValueError:
        return default


def obstacle_interval():
    return positive_setting("LIVE_OBSTACLE_SECONDS", 6, 60)


def check_obstacle(room, image, captured_at):
    now = monotonic()
    if (not room.obstacle_alerts or not room.sampling or room.questions or interactive_slot.locked()
            or now - max(room.assessed_at, room.described_at) < obstacle_interval()
            or (datetime.now(timezone.utc) - captured_at).total_seconds() > 4):
        return
    room.assessed_at = now
    try:
        label = assess_obstacle(image)
    except Exception:
        label = None  # A model error must not stop streaming, sign reading, or saving.
    obstacle_ready(room, label, captured_at, monotonic())


def accept_protected_frame(room_id, room, image, now, observed_at):
    room.latest, room.latest_at = image, now
    if room.privacy_blocked:
        room.result = "Camera privacy processing recovered."
    room.privacy_blocked = False
    room.changed.set()
    room.changed = asyncio.Event()
    if ((room.storage_consent or room.sign_alerts or room.obstacle_alerts) and room.sampling and not room.questions and not interactive_slot.locked()
            and (not room.evaluated_at or now - room.evaluated_at >= positive_setting("LIVE_EVALUATE_SECONDS", 1, 3600))
            and (room.analysis is None or room.analysis.done())):
        room.evaluated_at = now
        room.analysis = asyncio.create_task(analyze(room_id, room, image, observed_at))


def valid_jpeg(frame):
    if not frame or len(frame) > 1024 * 1024 or not frame.endswith(b"\xff\xd9"):
        return False
    try:
        with Image.open(BytesIO(frame)) as image:
            return image.format == "JPEG" and 0 < image.width * image.height <= 2_000_000
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        return False


@router.websocket("/{room_id}/send-jpeg")
async def publish_jpeg(socket: WebSocket, room_id: str):
    await socket.accept()
    try:
        auth = await asyncio.wait_for(socket.receive_text(), 5)
        room = owned(room_id, scope_for(auth))
    except (HTTPException, TimeoutError, WebSocketDisconnect, KeyError):
        await socket.close(1008)
        return
    if room.socket_active:
        await socket.close(1008)
        return
    room.socket_active = True
    interval = 1 / positive_setting("LIVE_JPEG_FPS", 3, 60)
    next_frame = 0.0
    captured_at = None
    try:
        await socket.send_json({"type": "ready", "interval_ms": round(interval * 1000),
                                "capture_interval_ms": round(1000 / positive_setting("LIVE_CAPTURE_FPS", 3, 60))})
        while rooms.get(room_id) is room:
            message = await asyncio.wait_for(socket.receive(), IDLE_SECONDS)
            if message["type"] == "websocket.disconnect":
                break
            if message.get("text") is not None:
                try:
                    captured_at = datetime.fromtimestamp(json.loads(message["text"])["captured_ms"] / 1000, timezone.utc)
                except (TypeError, ValueError, KeyError, OverflowError, OSError):
                    await socket.close(1003, "Invalid capture timestamp")
                    return
                continue
            frame = message.get("bytes")
            if not valid_jpeg(frame):
                await socket.close(1003, "Expected JPEG up to 1 MiB and 2 megapixels")
                return
            now = monotonic()
            received_at = datetime.now(timezone.utc)
            observed_at = captured_at if captured_at and abs((received_at - captured_at).total_seconds()) <= 10 else received_at
            captured_at = None
            if now < next_frame:
                await socket.send_json({"type": "ack", "status": "dropped"})
                continue
            next_frame = now + interval
            try:
                image = await run_in_threadpool(blur_faces, frame)
            except Exception:
                room.privacy_blocked = True
                room.latest = room.candidate = room.obstacle_evidence = room.obstacle = None
                room.changed.set()
                room.changed = asyncio.Event()
                room.result = "Face privacy unavailable. Camera frames are blocked."
                await socket.send_json({"type": "ack", "status": "privacy_unavailable"})
                continue
            if rooms.get(room_id) is not room:
                break
            accept_protected_frame(room_id, room, image, now, observed_at)
            await socket.send_json({"type": "ack", "status": "accepted"})
    except (WebSocketDisconnect, TimeoutError):
        pass
    finally:
        await close_room(room_id, room)
        try:
            await socket.close()
        except (RuntimeError, WebSocketDisconnect):
            pass


@router.websocket("/{room_id}/watch-jpeg")
async def watch_jpeg(socket: WebSocket, room_id: str):
    await socket.accept()
    room = rooms.get(room_id)
    try:
        token = await asyncio.wait_for(socket.receive_text(), 5)
        if not live_enabled() or not may_view(room, token) or room.socket_viewer:
            await socket.close(1008)
            return
    except (WebSocketDisconnect, TimeoutError, KeyError):
        await socket.close(1008)
        return
    room.socket_viewer = True
    previous = None
    reported_block = False
    try:
        while rooms.get(room_id) is room:
            if await asyncio.wait_for(socket.receive_text(), IDLE_SECONDS) != "next":
                await socket.close(1003)
                return
            while rooms.get(room_id) is room:
                if room.privacy_blocked and not reported_block:
                    reported_block = True
                    await socket.send_json({"status": "privacy_unavailable"})
                    break
                if room.latest is not None and room.latest is not previous:
                    previous = room.latest
                    reported_block = False
                    await socket.send_bytes(previous)
                    break
                await asyncio.wait_for(room.changed.wait(), IDLE_SECONDS)
    except (WebSocketDisconnect, TimeoutError):
        pass
    finally:
        room.socket_viewer = False
        try:
            await socket.close()
        except (RuntimeError, WebSocketDisconnect):
            pass


@router.get("/status")
def status():
    return {"enabled": live_enabled() and memory_enabled()}


@router.post("/sessions", status_code=201)
async def start(scope: str = Depends(session_scope), options: StartRoom | None = None):
    require_live()
    options = options or StartRoom()
    if len(rooms) >= ROOM_LIMIT:
        raise HTTPException(503, "All live camera slots are in use.")
    room_id = secrets.token_hex(16)
    room = rooms[room_id] = Room(scope,
                                  sampling=options.storage_consent or options.sign_alerts or options.obstacle_alerts, storage_consent=options.storage_consent,
                                  sign_alerts=options.sign_alerts, obstacle_alerts=options.obstacle_alerts)
    room.expiry = asyncio.create_task(expire_unpublished(room_id, room))
    return {"id": room_id, "view_code": f"{room_id}.{room.code}.ws"}


@router.get("/{room_id}")
async def state(room_id: str, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    warning = None
    if room.sampling and room.warning and monotonic() < room.warning["display_until"]:
        warning = {key: room.warning[key] for key in ("label", "id", "language")}
    obstacle = None
    if room.sampling and not room.questions and room.obstacle and monotonic() < room.obstacle["display_until"]:
        obstacle = {key: room.obstacle[key] for key in ("kind", "uncertain", "id")}
    return {"obstacle": obstacle, "camera": room.latest is not None, "sampling": room.sampling, "analysis": room.result, "warning": warning}


@router.post("/{room_id}/sampling")
async def sampling(room_id: str, update: Sampling, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    room.sampling = update.enabled and (room.storage_consent or room.sign_alerts or room.obstacle_alerts)
    if not room.sampling:
        room.candidate = room.obstacle_evidence = room.obstacle = None
    return {"sampling": room.sampling}


@router.post("/{room_id}/consent")
async def update_consent(room_id: str, update: Consent, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    room.storage_consent = update.enabled
    room.candidate = None
    if update.enabled:
        room.consent_from = datetime.now(timezone.utc)
        room.sampling = True
    return {"storage_consent": room.storage_consent, "sampling": room.sampling}


@router.post("/{room_id}/question")
async def current_question(room_id: str, request: Question, scope: str = Depends(session_scope)):
    room = owned(room_id, scope)
    question = request.question.strip()
    if not question:
        raise HTTPException(400, "Enter a question about the camera view.")
    historical = relative_time(question, datetime.now(timezone.utc)) is not None
    if not historical and (room.latest is None or monotonic() - room.latest_at > FRAME_MAX_AGE):
        raise HTTPException(409, "No recent camera frame is available. Keep the camera open and try again.")
    if room.questions:
        raise HTTPException(409, "This camera already has a question in progress.")
    room.questions += 1
    try:
        if historical:
            return await run_in_threadpool(ask, HistoricalQuestion(question=question, language=request.language), scope)
        return await run_in_threadpool(
            interactive_inference, process_image, room.latest, question=question, language=request.language
        )
    finally:
        room.questions -= 1


@router.delete("/{room_id}", status_code=204)
async def stop(room_id: str, scope: str = Depends(session_scope)):
    await close_room(room_id, owned(room_id, scope))
    return Response(status_code=204)


async def shutdown():
    for room_id, room in list(rooms.items()):
        await close_room(room_id, room)
