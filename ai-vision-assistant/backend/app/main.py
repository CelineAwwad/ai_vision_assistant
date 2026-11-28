"""Minimal backend; additional features will be implemented incrementally."""
from fastapi import FastAPI, UploadFile, File, Form, Header, HTTPException
from PIL import Image, UnidentifiedImageError
from io import BytesIO
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.database import engine
from app.embeddings import generate_embedding
from datetime import datetime
import json
from app.pipeline import process_image
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from sqlalchemy.exc import SQLAlchemyError
from app.transcription import InvalidAudio, transcribe_recording
from app import live, memory, live_storage, speech, archive, live_history
from app.privacy import blur_faces
from app.inference import inference_lock as _inference_lock, run_inference

app = FastAPI(title="AI Vision Assistant API", version="0.1.0")
app.include_router(memory.router)
app.include_router(live.router)
app.include_router(live_storage.router)
app.include_router(speech.router)
app.include_router(archive.router)
app.include_router(live_history.router)

# Local web development only. Restrict origins when deployed.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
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



def save_processed_frame(filename, image_format, width, height, processing, ocr_text, description, embedding, image=None):
    """Save the observation and frame together; roll back both on failure."""
    objects_json = json.dumps(processing["objects"], ensure_ascii=False)
    with engine.begin() as connection:
        observation = dict(connection.execute(
            text("""
                INSERT INTO observations (description, objects_detected)
                VALUES (:description, CAST(:objects_detected AS JSONB))
                RETURNING id, observed_at, description, objects_detected
            """),
            {"description": description, "objects_detected": objects_json},
        ).mappings().one())
        frame_id = connection.execute(
            text("""
                INSERT INTO frames (
                    filename, image_format, width, height, ocr_text,
                    objects_detected, description, embedding, image
                ) VALUES (
                    :filename, :image_format, :width, :height, :ocr_text,
                    CAST(:objects_detected AS JSONB), :description,
                    CAST(:embedding AS vector), :image
                ) RETURNING id
            """),
            {"filename": filename, "image_format": image_format,
             "width": width, "height": height, "ocr_text": ocr_text,
             "objects_detected": objects_json, "description": description,
             "embedding": str(embedding) if embedding is not None else None, "image": image},
        ).scalar_one()
    return frame_id, observation


@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...), language: str = Form("auto")):
    if language not in {"auto", "en", "ar"}:
        raise HTTPException(status_code=400, detail="Choose automatic, English, or Arabic.")
    media = (file.content_type or "").split(";", 1)[0].lower()
    if media not in {"audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/x-wav",
                     "video/webm", "video/mp4", "application/ogg"}:
        raise HTTPException(status_code=415, detail="Use WebM, Ogg, MP4, or WAV audio.")
    maximum = 5 * 1024 * 1024
    audio = await file.read(maximum + 1)
    if len(audio) > maximum:
        raise HTTPException(status_code=413, detail="Audio exceeds 5 MiB.")
    if not audio:
        raise HTTPException(status_code=400, detail="No audio was recorded.")
    try:
        return await run_in_threadpool(run_inference, transcribe_recording, audio, language)
    except HTTPException:
        raise
    except InvalidAudio as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except MemoryError as exc:
        raise HTTPException(status_code=503, detail="Not enough available RAM for speech recognition.") from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Transcription is unavailable. Check the local Whisper setup.") from exc


@app.get("/questions")
def recent_questions():
    with engine.connect() as connection:
        return list(connection.execute(text(
            "SELECT id, asked_at, question, answer, language FROM live_questions ORDER BY id DESC LIMIT 100"
        )).mappings())


def save_live_answer(question: str, answer: str, language: str):
    with engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO live_questions (question, answer, language) VALUES (:question, :answer, :language)"
        ), {"question": question, "answer": answer, "language": language})


@app.post("/frames")
async def upload_frame(
    file: UploadFile = File(...), question: str | None = Form(None),
    language: str = Form("en"),
    memory_token: str | None = Header(None, alias=memory.SESSION_HEADER),
    stream_id: str | None = Form(None),
    save_question: bool = Form(False),
    live_question: bool = Form(False),
):
    if stream_id is not None and (question is not None or memory_token is None):
        raise HTTPException(400, "Camera frames must use a memory session without a question.")
    scope = memory.scope_for(memory_token) if memory_token is not None and question is None else None
    stream = memory.capture_stream(stream_id)
    if question is not None:
        question = question.strip()
        if not question or len(question) > 500:
            raise HTTPException(status_code=400, detail="Enter a question of 1 to 500 characters.")
        if language not in {"en", "ar"}:
            raise HTTPException(status_code=400, detail="Choose English or Arabic for the answer.")
    # Step 1: Check the file type
    if file.content_type not in ["image/jpeg", "image/png"]:
        raise HTTPException(
            status_code=400,
            detail="Only JPEG and PNG images are allowed"
        )

    # Step 2: Read the uploaded image
    contents = await file.read(10 * 1024 * 1024 + 1)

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

    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(
            status_code=400,
            detail="Invalid or corrupted image"
        )

    try:
        contents = await run_in_threadpool(blur_faces, contents)
    except Exception as exc:
        raise HTTPException(503, "Face privacy is unavailable. Check the face detector setup.") from exc

    # Preserve the existing metadata fields; pipeline/storage fields are additive.
    options = {} if question is None else {"question": question, "language": language}
    if live_question and question:
        options["live_question"] = True
    observation = None
    if scope is None:
        processing = await run_in_threadpool(run_inference, process_image, contents, **options)
    else:
        media = "image/jpeg" if image_format == "JPEG" else "image/png"
        try:
            processing, observation = await run_in_threadpool(
                run_inference, memory.process_and_store, scope, stream, contents, media
            )
        except SQLAlchemyError as exc:
            raise memory.unavailable() from exc
    response = {
        "filename": file.filename,
        "format": image_format,
        "width": width,
        "height": height,
        **processing,
        "objects_detected": processing.get("objects", []),
        "id": None,
        "storage_status": "not_saved",
        "observation": None,
    }
    if scope is not None:
        if observation is not None:
            response.update(storage_status="saved", observation=observation)
        return response

    if question and save_question and processing.get("scene_status") == "generated" and processing.get("answer"):
        try:
            await run_in_threadpool(save_live_answer, question, processing["answer"], language)
            response["question_saved"] = True
        except SQLAlchemyError:
            response["question_saved"] = False
    if question is not None or processing["status"] != "processed":
        return response

    # Keep OCR separate in the response; retain it as labeled verbatim text
    # alongside any generated scene summary in the existing database column.
    ocr_text = "\n".join(item["text"] for item in processing["text"] if item["text"].strip())
    description = ocr_text
    if processing.get("scene_description"):
        description = processing["scene_description"] + ("\n\nRecognized text:\n" + description if description else "")
    elif not description:
        description = "No text recognized."
    embedding_parts = []
    if processing["objects"]:
        embedding_parts.append("Objects detected: " + ", ".join(obj["label"] for obj in processing["objects"]))
    if ocr_text:
        embedding_parts.append(ocr_text)
    if processing.get("scene_description"):
        embedding_parts.append(processing["scene_description"])
    embedding_text = "\n".join(embedding_parts)
    embedding = None
    if embedding_text:
        try:
            embedding = await run_in_threadpool(generate_embedding, embedding_text)
        except Exception:
            response["errors"].append({
                "stage": "embedding", "type": "EmbeddingError",
                "message": "Embedding unavailable; semantic search will exclude this frame",
            })
    try:
        response["id"], response["observation"] = await run_in_threadpool(
            save_processed_frame, file.filename, image_format, width, height,
            processing, ocr_text, description, embedding, contents,
        )
    except SQLAlchemyError:
        response["storage_status"] = "error"
        response["errors"].append({
            "stage": "storage",
            "type": "DatabaseError",
            "message": "Observation and frame could not be saved",
        })
        return JSONResponse(status_code=503, content=response)
    response["storage_status"] = "saved"
    return response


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


@app.get("/frames/{frame_id}/image")
def saved_frame_image(frame_id: int):
    with engine.connect() as connection:
        row = connection.execute(text(
            "SELECT image, image_format FROM frames WHERE id = :id"
        ), {"id": frame_id}).mappings().first()
    if row is None or row["image"] is None:
        raise HTTPException(404, "This frame has no saved image.")
    media = "image/png" if row["image_format"] == "PNG" else "image/jpeg"
    return Response(bytes(row["image"]), media_type=media, headers={"Cache-Control": "private, no-store"})
