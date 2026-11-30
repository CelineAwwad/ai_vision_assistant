"""Install the small OpenCV YuNet detector used for face blurring."""
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen


MODEL_NAME = "face_detection_yunet_2026may.onnx"
MODEL_SIZE = 229738
DIGEST = "ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0"
URL = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/" + MODEL_NAME


def main():
    target = Path(__file__).resolve().parents[1] / "models" / MODEL_NAME
    if target.is_file():
        if sha256(target.read_bytes()).hexdigest() != DIGEST:
            raise SystemExit("A different YuNet file already exists. Move it aside before setup.")
        print("YuNet face detector verified.")
        return

    with urlopen(URL, timeout=30) as response:
        data = response.read(MODEL_SIZE + 1)
    if len(data) != MODEL_SIZE or sha256(data).hexdigest() != DIGEST:
        raise SystemExit("YuNet download did not match its expected size and checksum.")
    target.parent.mkdir(exist_ok=True)
    with target.open("xb") as output:
        output.write(data)
    print("YuNet face detector installed and verified.")


if __name__ == "__main__":
    main()
