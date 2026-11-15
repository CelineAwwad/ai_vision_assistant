import os

from sqlalchemy import create_engine, text

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://vision_user:vision_dev_password@localhost:5432/vision_db",
)

engine = create_engine(DATABASE_URL)


def check_database_connection():
    with engine.connect() as connection:
        result = connection.execute(text("SELECT 1"))
        return result.scalar()

def save_observation(description: str, objects_detected: list[dict]) -> dict:
    """Insert one observation atomically using the existing PostgreSQL table."""
    import json

    with engine.begin() as connection:
        row = connection.execute(
            text("""
                INSERT INTO observations (description, objects_detected)
                VALUES (:description, CAST(:objects_detected AS JSONB))
                RETURNING id, observed_at, description, objects_detected
            """),
            {"description": description,
             "objects_detected": json.dumps(objects_detected, ensure_ascii=False)},
        ).mappings().one()
        return dict(row)
