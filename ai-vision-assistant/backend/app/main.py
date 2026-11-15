"""Minimal backend; additional features will be implemented incrementally."""
from fastapi import FastAPI, UploadFile, File, HTTPException
from PIL import Image, UnidentifiedImageError
from io import BytesIO
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.database import engine, save_observation
from app.pipeline import process_image
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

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

    # Preserve the existing metadata fields; pipeline/storage fields are additive.
    processing = await run_in_threadpool(process_image, contents)
    response = {
        "filename": file.filename,
        "format": image_format,
        "width": width,
        "height": height,
        **processing,
        "storage_status": "not_saved",
        "observation": None,
    }
    if processing["status"] != "processed":
        return response

    # Keep OCR separate in the response; retain it as labeled verbatim text
    # alongside any generated scene summary in the existing database column.
    description = "\n".join(item["text"] for item in processing["text"] if item["text"].strip())
    if processing.get("scene_description"):
        description = processing["scene_description"] + ("\n\nRecognized text:\n" + description if description else "")
    elif not description:
        description = "No text recognized."
    try:
        response["observation"] = await run_in_threadpool(
            save_observation, description, processing["objects"]
        )
    except SQLAlchemyError:
        response["storage_status"] = "error"
        response["errors"].append({
            "stage": "storage",
            "type": "DatabaseError",
            "message": "Observation could not be saved",
        })
        return JSONResponse(status_code=503, content=response)
    response["storage_status"] = "saved"
    return response
