"""Minimal backend; additional features will be implemented incrementally."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.database import engine

app = FastAPI(title="AI Vision Assistant API", version="0.1.0")

# Local web development only. Restrict origins when deployed.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "ai-vision-backend"}
@app.get("/observations")
def get_observations():
    with engine.connect() as connection:
        result = connection.execute(
            text("""
                SELECT id, observed_at, description, objects_detected
                FROM observations
                ORDER BY observed_at DESC
                LIMIT 50
            """)
        )

        observations = []

        for row in result.mappings():
            observations.append(dict(row))

        return observations