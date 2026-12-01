"""Bounded binary snapshots and repeated-question answers for live sessions."""
import os
import logging
import httpx

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.database import engine
from app.inference import run_inference
from app.scene_description import describe_scene, is_enabled, SceneBusyError
from app.pipeline import requests_text
from app.ocr import extract_text

router = APIRouter(prefix="/live")
SAVE_INTERVAL = max(1, float(os.getenv("LIVE_SAVE_INTERVAL", "5")))
SESSION_LIMIT = max(1, min(1000, int(os.getenv("LIVE_SESSION_FRAMES", "120"))))
TOTAL_LIMIT = max(SESSION_LIMIT, min(10000, int(os.getenv("LIVE_TOTAL_FRAMES", "1000"))))


def save_frame(code: str, image: bytes) -> int:
    with engine.begin() as conn:
        conn.execute(text("SELECT pg_advisory_xact_lock(4817502)"))
        frame_id = conn.execute(text(
            "INSERT INTO live_frames (session_code, image) VALUES (:code, :image) RETURNING id"
        ), {"code": code, "image": image}).scalar_one()
        conn.execute(text("""
            DELETE FROM live_frames WHERE id IN (
                SELECT id FROM live_frames WHERE session_code = :code ORDER BY id DESC OFFSET :limit
            )
        """), {"code": code, "limit": SESSION_LIMIT})
        conn.execute(text("""
            DELETE FROM live_frames WHERE id IN (
                SELECT id FROM live_frames ORDER BY id DESC OFFSET :limit
            )
        """), {"limit": TOTAL_LIMIT})
    return frame_id


def get_frame(code: str, frame_id: int):
    with engine.connect() as conn:
        row = conn.execute(text(
            "SELECT image, captured_at FROM live_frames WHERE session_code = :code AND id = :id"
        ), {"code": code.upper(), "id": frame_id}).mappings().first()
    if row is None:
        raise HTTPException(410, "That frame has expired. Ask about a newer frame.")
    return row


@router.get("/recordings")
def recordings():
    with engine.connect() as conn:
        return list(conn.execute(text(
            "SELECT id, session_code, captured_at FROM live_frames ORDER BY id DESC LIMIT 24"
        )).mappings())


@router.get("/{code}/frames")
def frames(code: str):
    with engine.connect() as conn:
        return list(conn.execute(text(
            "SELECT id, captured_at FROM live_frames WHERE session_code = :code ORDER BY id DESC LIMIT 120"
        ), {"code": code.upper()}).mappings())


@router.get("/{code}/frames/{frame_id}/image")
def image(code: str, frame_id: int):
    return Response(bytes(get_frame(code, frame_id)["image"]), media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store"})


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    language: str = "en"


def answer_saved_frame(row, query, language):
    image = bytes(row["image"])
    evidence = []
    if requests_text(query):
        try:
            evidence = extract_text(image)
        except Exception:
            # Qwen can still inspect the image when OCR is unavailable.
            pass
    return describe_scene(image, objects=[], text=evidence, question=query, language=language,
                          observed_at=row["captured_at"].isoformat())


@router.post("/{code}/frames/{frame_id}/question")
def question(code: str, frame_id: int, request: Question):
    query = " ".join(request.question.split())
    if not query or request.language not in {"en", "ar"}:
        raise HTTPException(400, "Enter a question and choose English or Arabic.")
    try:
        row = get_frame(code, frame_id)
        params = {"id": frame_id, "question": query, "language": request.language}
        with engine.connect() as conn:
            cached = conn.execute(text("""
                SELECT answer FROM live_frame_answers
                WHERE frame_id = :id AND question = :question AND language = :language
            """), params).scalar()
        if cached:
            return {"answer": cached, "cached": True, "captured_at": row["captured_at"]}
        if not is_enabled():
            raise HTTPException(503, "Enable scene descriptions on the backend.")
        answer = run_inference(answer_saved_frame, row, query, request.language)
        saved = True
        try:
            with engine.begin() as conn:
                # A frame may be evicted while its answer is being generated.
                conn.execute(text("""
                    INSERT INTO live_frame_answers (frame_id, question, language, answer)
                    SELECT id, :question, :language, :answer FROM live_frames WHERE id = :id
                    ON CONFLICT DO NOTHING
                """), {**params, "answer": answer})
                conn.execute(text("""
                    INSERT INTO live_questions (question, answer, language) VALUES (:question, :answer, :language)
                """), {**params, "answer": answer})
        except SQLAlchemyError:
            saved = False
        return {"answer": answer, "cached": False, "captured_at": row["captured_at"], "question_saved": saved}
    except HTTPException:
        raise
    except SceneBusyError as exc:
        raise HTTPException(503, "Inference is busy. Try again shortly.") from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(503, "The vision model took too long. Please ask again.") from exc
    except httpx.ConnectError as exc:
        raise HTTPException(503, "Cannot connect to Qwen. Start the local vision server.") from exc
    except MemoryError as exc:
        raise HTTPException(503, "Not enough available RAM for the vision model. Close unused apps and retry.") from exc
    except SQLAlchemyError as exc:
        raise HTTPException(503, "Saved frames are unavailable. Check the database and live-frame migration.") from exc
    except Exception as exc:
        logging.getLogger(__name__).exception("Saved-frame vision request failed")
        raise HTTPException(503, "The vision model could not answer. Please try again.") from exc
