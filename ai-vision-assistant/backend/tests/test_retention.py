from datetime import datetime, timedelta, timezone
import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app import retention


def test_retention_requires_explicit_setting(monkeypatch):
    monkeypatch.delenv("MEMORY_RETENTION_DAYS", raising=False)
    assert retention.retention_days() == 0
    for value in ("invalid", "-1", "0"):
        monkeypatch.setenv("MEMORY_RETENTION_DAYS", value)
        assert retention.retention_days() == 0
    monkeypatch.setenv("MEMORY_RETENTION_DAYS", "7")
    assert retention.retention_days() == 7


def test_retention_rejects_unbounded_or_naive_cutoff():
    with pytest.raises(ValueError):
        retention.delete_expired_camera_frames(datetime(2026, 1, 1))
    with pytest.raises(ValueError):
        retention.delete_expired_camera_frames(datetime.now(timezone.utc), limit=251)


def test_retention_real_postgres_boundaries_and_cascade():
    address = os.getenv("VISION_DISPOSABLE_RETENTION_DB")
    if not address:
        pytest.skip("Set VISION_DISPOSABLE_RETENTION_DB to a fresh disposable PostgreSQL database")
    url = make_url(address)
    assert url.host == "127.0.0.1" and url.database == "vision_retention_test" and url.port != 5432
    database = create_engine(url)
    cutoff = datetime(2026, 1, 8, tzinfo=timezone.utc)
    try:
        ddl = (Path(__file__).resolve().parents[1] / "db/001_multimedia_memory.sql").read_text()
        with database.begin() as conn:
            assert conn.scalar(text("SELECT to_regclass('memory_frames')")) is None
            # Use the production table definitions as fixtures in this fresh test database.
            for statement in ddl[ddl.index("CREATE TABLE"):ddl.index("COMMIT;")].split(";"):
                if statement.strip():
                    conn.execute(text(statement))
            cases = [
                ("a", "camera:a", cutoff - timedelta(days=3)),
                ("b", "camera:b", cutoff - timedelta(days=2)),
                ("a", "camera:a", cutoff),
                ("b", "camera:b", cutoff + timedelta(seconds=1)),
                ("a", "manual", cutoff - timedelta(days=5)),
            ]
            for scope, stream, captured_at in cases:
                frame_id = conn.scalar(text("""
                    INSERT INTO memory_frames (scope, stream, observed_at, image, media, ocr,
                                               objects_detected, search_document)
                    VALUES (:scope, :stream, :time, :image, 'image/jpeg', '[]', '[]', ''::tsvector)
                    RETURNING id
                """), {"scope": scope, "stream": stream, "time": captured_at, "image": b"fixture"})
                conn.execute(text("""
                    INSERT INTO memory_answers (scope, frame_id, question, answer, language)
                    VALUES (:scope, :id, 'question', 'answer', 'en')
                """), {"scope": scope, "id": frame_id})

        for remaining in ([2, 3, 4, 5], [3, 4, 5]):
            assert retention.delete_expired_camera_frames(cutoff, database=database, limit=1) == 1
            with database.connect() as conn:
                assert list(conn.scalars(text("SELECT id FROM memory_frames ORDER BY id"))) == remaining
                assert list(conn.scalars(text("SELECT frame_id FROM memory_answers ORDER BY frame_id"))) == remaining
        assert retention.delete_expired_camera_frames(cutoff, database=database) == 0
    finally:
        database.dispose()
