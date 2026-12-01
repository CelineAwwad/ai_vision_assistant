"""Download pinned detector weights and verify their published SHA-256 hashes."""
from pathlib import Path
import hashlib
import time
import requests

ROOT = Path(__file__).resolve().parents[1] / 'models'
MODELS = [
    ('doorway','perseusdg/doorway-door-people-window-seg','fc5fb4cc8ccc164d8c8618fc28417ebe98e638e2',
     'doorway_seg_yolo26n.onnx','b960c75c9d5365c0fd6c6dc09e92da75342805e5a270b3724aadf6fbcc36772a'),
    ('sidewalk','J4VIS-2026/yolov8n-sidewalk-obstacle','8feeca4dbf386e77bc76ce93f34caa7301d76c84',
     'model.onnx','731c55985f7dd1bd41c9112e295c9aa7f411f82c3af4903d496f448525028463'),
]

def main():
    for directory, repo, revision, name, digest in MODELS:
        folder=ROOT/directory
        folder.mkdir(parents=True,exist_ok=True)
        destination=folder/name
        if destination.exists() and hashlib.sha256(destination.read_bytes()).hexdigest()==digest:
            print(name, 'already verified',flush=True)
            continue
        partial=destination.with_suffix('.onnx.part')
        url=f'https://huggingface.co/{repo}/resolve/{revision}/{name}?download=true&ts={int(time.time())}'
        with requests.get(url,stream=True,timeout=(20,60)) as response:
            response.raise_for_status()
            with partial.open('wb') as output:
                for block in response.iter_content(262144):
                    output.write(block)
        if hashlib.sha256(partial.read_bytes()).hexdigest()!=digest:
            raise ValueError('Model checksum mismatch: '+name)
        partial.replace(destination)
        print(name, 'downloaded and verified',flush=True)

if __name__=='__main__':
    main()
