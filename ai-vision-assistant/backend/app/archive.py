"""Browse saved image bytes and ask questions about a specific historical scan."""
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.database import engine
from app.inference import run_inference
from app.live_storage import Question, answer_saved_frame
from app.scene_description import is_enabled

router = APIRouter(prefix="/saved-frames")


@router.get("")
def frames(
    limit: int = Query(24, ge=1, le=48),
    before: datetime | None = None,
    before_kind: Literal["live", "scan"] | None = None,
    before_id: int | None = Query(None, ge=1),
):
    cursor = (before, before_kind, before_id)
    if any(value is not None for value in cursor):
        if any(value is None for value in cursor) or before.utcoffset() is None:
            raise HTTPException(400, "Use a complete frame cursor with a timezone.")
    condition = "WHERE (captured_at, kind, id) < (:before, :kind, :id)" if before else ""
    try:
        with engine.connect() as conn:
            rows = [dict(row) for row in conn.execute(text(f"""
                SELECT kind, id, session_code, captured_at, filename FROM (
                    SELECT 'live' AS kind, id, session_code, captured_at, NULL::text AS filename
                    FROM live_frames
                    UNION ALL
                    SELECT 'scan' AS kind, id, NULL AS session_code, uploaded_at AS captured_at, filename
                    FROM frames WHERE image IS NOT NULL
                ) AS images
                {condition}
                ORDER BY captured_at DESC, kind DESC, id DESC LIMIT :limit
            """), {"before": before, "kind": before_kind, "id": before_id, "limit": limit + 1}).mappings()]
    except SQLAlchemyError as exc:
        raise HTTPException(503, "Saved images are unavailable. Check the database and live-frame migration.") from exc
    next_cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        next_cursor = {"before": last["captured_at"], "before_kind": last["kind"], "before_id": last["id"]}
    return {"frames": rows[:limit], "next_cursor": next_cursor}


@router.post("/scans/{frame_id}/question")
def scan_question(frame_id: int, request: Question):
    query = " ".join(request.question.split())
    if not query or request.language not in {"en", "ar"}:
        raise HTTPException(400, "Enter a question and choose English or Arabic.")
    try:
        with engine.connect() as conn:
            row = conn.execute(text(
                "SELECT image, uploaded_at AS captured_at FROM frames WHERE id = :id AND image IS NOT NULL"
            ), {"id": frame_id}).mappings().first()
        if row is None:
            raise HTTPException(410, "This scan has no saved image. Choose another frame.")
        if not is_enabled():
            raise HTTPException(503, "Enable scene descriptions on the backend.")
        answer = run_inference(answer_saved_frame, row, query, request.language)
        saved = True
        try:
            with engine.begin() as conn:
                conn.execute(text(
                    "INSERT INTO live_questions (question, answer, language) VALUES (:question, :answer, :language)"
                ), {"question": query, "answer": answer, "language": request.language})
        except SQLAlchemyError:
            saved = False
        return {"answer": answer, "captured_at": row["captured_at"], "question_saved": saved}
    except HTTPException:
        raise
    except SQLAlchemyError as exc:
        raise HTTPException(503, "Saved images are unavailable. Check the database.") from exc
    except Exception as exc:
        raise HTTPException(503, "The vision model could not answer. Please try again.") from exc
