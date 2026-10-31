
from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from app.main import app


client = TestClient(app)


def test_upload_valid_jpeg():
    # Create a small JPEG image in memory
    image = Image.new("RGB", (100, 100), color="red")
    image_bytes = BytesIO()
    image.save(image_bytes, format="JPEG")

    # Send the image to our upload API
    response = client.post(
        "/frames",
        files={
            "file": (
                "test.jpg",
                image_bytes.getvalue(),
                "image/jpeg"
            )
        }
    )

    # Verify the API response
    assert response.status_code == 200

    data = response.json()
    assert data["filename"] == "test.jpg"
    assert data["format"] == "JPEG"
    assert data["width"] == 100
    assert data["height"] == 100


def test_upload_valid_png():
    image = Image.new("RGB", (150, 80), color="blue")
    image_bytes = BytesIO()
    image.save(image_bytes, format="PNG")

    response = client.post(
        "/frames",
        files={
            "file": (
                "test.png",
                image_bytes.getvalue(),
                "image/png"
            )
        }
    )

    assert response.status_code == 200
    data = response.json()
    assert data["filename"] == "test.png"
    assert data["format"] == "PNG"
    assert data["width"] == 150
    assert data["height"] == 80


def test_upload_invalid_file_type():
    response = client.post(
        "/frames",
        files={
            "file": (
                "notes.txt",
                b"This is not an image",
                "text/plain"
            )
        }
    )

    assert response.status_code == 400
    assert response.json()["detail"] == (
        "Only JPEG and PNG images are allowed"
    )


def test_upload_image_too_large():
    oversized_file = b"0" * (10 * 1024 * 1024 + 1)

    response = client.post(
        "/frames",
        files={
            "file": (
                "large.jpg",
                oversized_file,
                "image/jpeg"
            )
        }
    )

    assert response.status_code == 413
    assert response.json()["detail"] == (
        "Image is too large. Maximum size is 10 MB"
    )
