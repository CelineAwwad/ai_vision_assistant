"""Minimal backend; additional features will be implemented incrementally."""
import json
from fastapi import FastAPI, UploadFile, File, HTTPException
from PIL import Image, UnidentifiedImageError
from io import BytesIO
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.object_detection import detect_objects
from app.database import engine
from datetime import datetime
from app.embeddings import generate_embedding

app = FastAPI(title="AI Vision Assistant API", version="0.1.0")

# Local web development only. Restrict origins when deployed.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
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



@app.post("/frames")
async def upload_frame(file: UploadFile = File(...)):
    # Step 1: Check the file type
    if file.content_type not in ["image/jpeg", "image/png"]:
        raise HTTPException(
            status_code=400,
            detail="Only JPEG and PNG images are allowed"
        )

    # Step 2: Read the uploaded image
    contents = await file.read()

    # Step 3: Check the file size (maximum 10 MB)
    if len(contents) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Image is too large. Maximum size is 10 MB"
        )

    if not contents:
        raise HTTPException(
            status_code=400,
            detail="Uploaded file is empty"
        )

    # Step 4: Open the image and extract information
    try:
        with Image.open(BytesIO(contents)) as img:
            image_format = img.format
            width, height = img.size
            img.verify()

        if image_format not in ["JPEG", "PNG"]:
            raise HTTPException(
                status_code=400,
                detail="Invalid image format"
            )

    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(
            status_code=400,
            detail="Invalid or corrupted image"
        )

       # Detect objects in the uploaded image

    # Step 4: Detect objects and generate embeddings
    detected_objects = detect_objects(contents)
    object_labels = [obj["label"] for obj in detected_objects]

    embedding_text = (
        "Objects detected: " + ", ".join(object_labels)
        if object_labels
        else ""
    )

    embedding = (
        generate_embedding(embedding_text)
        if embedding_text
        else None
    )

    # Step 5: Save frame metadata, detected objects, and embedding
    with engine.begin() as connection:
        frame_id = connection.execute(
            text("""
                INSERT INTO frames (
                    filename, image_format, width, height,
                    objects_detected, embedding
                )
                VALUES (
                    :filename, :image_format, :width, :height,
                    CAST(:objects_detected AS JSONB),
                    CAST(:embedding AS vector)
                )
                RETURNING id
            """),
            {
                "filename": file.filename,
                "image_format": image_format,
                "width": width,
                "height": height,
                "objects_detected": json.dumps(detected_objects),
                "embedding": str(embedding) if embedding is not None else None
            }
        ).scalar_one()

    # Step 6: Return saved frame information and detected objects
    return {
        "id": frame_id,
        "filename": file.filename,
        "format": image_format,
        "width": width,
        "height": height,
        "objects_detected": detected_objects
    }


@app.get("/frames")
def get_frames():
    with engine.connect() as connection:
        result = connection.execute(
            text("""
                SELECT id, uploaded_at, filename,
                       image_format, width, height,
                       ocr_text, objects_detected, description
                FROM frames
                ORDER BY uploaded_at DESC, id DESC
                LIMIT 50
            """)
        )

        return [dict(row) for row in result.mappings()]

@app.get("/frames/search")
def search_frames(object_name: str):
    with engine.connect() as connection:
        result = connection.execute(
            text("""
                SELECT id, filename, uploaded_at, objects_detected
                FROM frames
                WHERE objects_detected @>
                    CAST(:object_filter AS JSONB)
                ORDER BY uploaded_at DESC
                LIMIT 50
            """),
            {
                "object_filter": json.dumps([
                    {"label": object_name}
                ])
            }
        )

        return [dict(row) for row in result.mappings()]

@app.get("/frames/by-time")
def get_frames_by_time(start: datetime, end: datetime):
    if start > end:
        raise HTTPException(
            status_code=400,
            detail="Start time must be before end time"
        )

    with engine.connect() as connection:
        result = connection.execute(
            text("""
                SELECT id, filename, uploaded_at,
                       objects_detected, ocr_text, description
                FROM frames
                WHERE uploaded_at BETWEEN :start AND :end
                ORDER BY uploaded_at DESC
                LIMIT 50
            """),
            {"start": start, "end": end}
        )

        return [dict(row) for row in result.mappings()]

@app.get("/frames/search-text")
def search_frames_text(query: str):
    with engine.connect() as connection:
        result = connection.execute(
            text("""
                SELECT id, filename, uploaded_at,
                       ocr_text, description
                FROM frames
                WHERE ocr_text ILIKE :search_term
                ORDER BY uploaded_at DESC
                LIMIT 50
            """),
            {"search_term": f"%{query}%"}
        )

        return [dict(row) for row in result.mappings()]

@app.get("/frames/semantic-search")
def semantic_search_frames(query: str):
    if not query.strip():
        raise HTTPException(
            status_code=400,
            detail="Search query cannot be empty"
        )

    query_embedding = generate_embedding(query)

    with engine.connect() as connection:
        results = connection.execute(
            text("""
                SELECT
                    id,
                    filename,
                    objects_detected,
                    1 - (embedding <=> CAST(:embedding AS vector))
                        AS similarity
                FROM frames
                WHERE embedding IS NOT NULL
                ORDER BY embedding <=> CAST(:embedding AS vector)
                LIMIT 10
            """),
            {"embedding": str(query_embedding)}
        ).mappings().all()

    return [dict(row) for row in results]
