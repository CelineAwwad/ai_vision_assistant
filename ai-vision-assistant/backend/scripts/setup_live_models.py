"""Download the face detector and local English/Arabic speech voices."""
from pathlib import Path
import shutil
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1] / "models"


def download(url, name):
    target = ROOT / name
    if target.exists():
        return
    temporary = target.with_suffix(target.suffix + ".part")
    with urlopen(url, timeout=120) as response, temporary.open("wb") as output:
        shutil.copyfileobj(response, output)
    temporary.replace(target)
    print(f"Downloaded {name}")


if __name__ == "__main__":
    ROOT.mkdir(exist_ok=True)
    download("https://huggingface.co/opencv/opencv_zoo/resolve/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
             "face_detection_yunet_2023mar.onnx")
    for folder, voice in [("en/en_US/lessac/high", "en_US-lessac-high"),
                          ("ar/ar_JO/kareem/medium", "ar_JO-kareem-medium")]:
        base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/" + folder + "/"
        for suffix in (".onnx", ".onnx.json"):
            download(base + voice + suffix, voice + suffix)
        download(base + "MODEL_CARD", voice + "-MODEL_CARD.txt")
