"""Opt-in retention for camera memory. Legacy and manual observations are excluded."""
import asyncio
from datetime import datetime, timedelta, timezone
import logging
import os

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.database import engine

logger = logging.getLogger("uvicorn.error").getChild("retention")
BATCH_SIZE = 250
INTERVAL_SECONDS = 3600


def retention_days():
    raw = os.getenv("MEMORY_RETENTION_DAYS", "0")
    try:
        days = int(raw)
        if 0 <= days <= 36500:
            return days
    except ValueError:
        pass
    logger.warning("Camera retention disabled: invalid MEMORY_RETENTION_DAYS")
    return 0


def delete_expired_camera_frames(cutoff, *, database=None, limit=BATCH_SIZE):
    if cutoff.utcoffset() is None or not 1 <= limit <= BATCH_SIZE:
        raise ValueError("Retention requires a timezone-aware cutoff and bounded batch size")
    database = engine if database is None else database
    with database.begin() as conn:
        return conn.execute(text("""
            WITH candidates AS (
                SELECT scope, id FROM memory_frames
                WHERE stream LIKE 'camera:%' AND observed_at < :cutoff
                ORDER BY observed_at, id LIMIT :batch FOR UPDATE SKIP LOCKED
            )
            DELETE FROM memory_frames AS frame USING candidates
            WHERE frame.id = candidates.id AND frame.scope = candidates.scope
        """), {"cutoff": cutoff, "batch": limit}).rowcount


async def cleanup_periodically(days):
    while True:
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        try:
            count = await run_in_threadpool(delete_expired_camera_frames, cutoff)
            logger.info("Camera retention deleted %d frames older than %s", count, cutoff.isoformat())
        except SQLAlchemyError as exc:
            logger.warning("Camera retention batch failed (%s)", type(exc).__name__)
        await asyncio.sleep(INTERVAL_SECONDS)
