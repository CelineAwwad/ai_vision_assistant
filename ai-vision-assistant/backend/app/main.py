"""Minimal backend; additional features will be implemented incrementally."""
from fastapi import FastAPI, UploadFile, File, HTTPException
from PIL import Image, UnidentifiedImageError
from io import BytesIO
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.database import engine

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

    # Step 5: Return image information
    return {
        "filename": file.filename,
        "format": image_format,
        "width": width,
        "height": height
    }

