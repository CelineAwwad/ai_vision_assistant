"""Experimental local relative-depth obstacle checks; not distance or safe-path estimation."""
from functools import lru_cache
from io import BytesIO
import logging
import os
from pathlib import Path
from threading import Lock
from time import monotonic

import numpy as np
from PIL import Image, ImageOps

_lock = Lock()
MODEL_DIR = Path(__file__).resolve().parents[1] / 'models' / 'depth-anything-v2-small'

@lru_cache(maxsize=1)
def depth_models():
    import torch
    from transformers import AutoImageProcessor, AutoModelForDepthEstimation
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    processor = AutoImageProcessor.from_pretrained(MODEL_DIR, local_files_only=True)
    depth = AutoModelForDepthEstimation.from_pretrained(MODEL_DIR, local_files_only=True).eval().to(device)
    return processor, depth, device


@lru_cache(maxsize=1)
def models():
    from ultralytics import YOLO
    processor, depth, device = depth_models()
    detector = YOLO(str(Path(__file__).resolve().parents[1] / 'yolo11n.pt'))
    return processor, depth, detector, device


def foreground(detections, size, *, door=False):
    width, height = size
    candidates = []
    for detection in detections:
        x1, y1, x2, y2 = detection['box']
        # Doors ahead can end above the lower foreground, especially when the phone tilts down.
        bottom = .30 if door else .55
        if x2 > width*.35 and x1 < width*.65 and y2 > height*bottom and (x2-x1)*(y2-y1) > width*height*.015:
            candidates.append(([x1/width,y1/height,x2/width,y2/height], detection['label']))
    return candidates


def overlap(a, b):
    area = max(0, min(a[2], b[2])-max(a[0], b[0])) * max(0, min(a[3], b[3])-max(a[1], b[1]))
    union = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - area
    return area / union if union > 0 else 0


def confirmed(candidates, state, now):
    previous = state.get('tracks', []) if now-state.get('at', 0) < 6 else []
    tracks = []
    for box, label in candidates:
        matches = [(overlap(box, old['box']), index) for index, old in enumerate(previous) if old['label'] == label]
        score, index = max(matches, default=(0, -1))
        count = previous.pop(index)['count']+1 if score >= .3 else 1
        tracks.append({'box': box, 'label': label, 'count': count})
    state.update(tracks=tracks, at=now)
    return any(track['count'] >= 2 for track in tracks)


def inspect(image_bytes, state):
    if not _lock.acquire(blocking=False):
        return {'warning_status': 'busy', 'warnings': []}
    started = monotonic()
    try:
        with Image.open(BytesIO(image_bytes)) as source:
            image = ImageOps.exif_transpose(source).convert('RGB')
        image.thumbnail((640, 480))
        width, height = image.size
        doors_only = os.getenv('OBSTACLE_PROVIDER') == 'pretrained_doors'
        pretrained = doors_only or os.getenv('OBSTACLE_PROVIDER') == 'pretrained_depth'
        doors = []
        if pretrained:
            from app.pretrained_detectors import detectors, filter_doors, get_door_detector
            if doors_only:
                door_detector = get_door_detector()
            else:
                door_detector, sidewalk_detector = detectors()
            door_results = filter_doors(door_detector.predict(image))
            doors = foreground([d for d in door_results if d['label'] == 'door'], image.size, door=True)
            candidates = [] if doors_only else foreground(sidewalk_detector.predict(image), image.size)
        else:
            _, _, detector, device = models()
            result = detector.predict(image, imgsz=416, conf=.45, device=device, verbose=False)[0]
            candidates = foreground([{'box': box.xyxy[0].tolist(), 'label': result.names[int(box.cls[0])]} for box in result.boxes], image.size)
        nearby = []
        if candidates:
            import torch
            processor, depth, device = depth_models()
            inputs = processor(images=image, return_tensors='pt', size={'height': 280, 'width': 280}).to(device)
            with torch.inference_mode():
                prediction = depth(**inputs).predicted_depth
                values = torch.nn.functional.interpolate(prediction.unsqueeze(1),size=(height,width),mode='bilinear',align_corners=False)[0,0].cpu().numpy()
            low, high = np.percentile(values, [10,90])
            if np.isfinite(values).all() and high-low > 1e-5:
                for box,label in candidates:
                    x1,y1,x2,y2=box
                    patch=values[max(0,int(y1*height)):min(height,int(y2*height)),max(0,int(x1*width)):min(width,int(x2*width))]
                    # Larger inverse-depth values indicate relatively nearer surfaces.
                    if patch.size and float(np.median(patch)) >= low+.5*(high-low):
                        nearby.append((box,label))
        detected = confirmed(nearby, state.setdefault('obstacles', {}), started)
        door_detected = confirmed(doors, state.setdefault('doors', {}), started)
        warnings = (['closed_door'] if door_detected else []) + (['obstacle'] if detected else [])
        return {'warning_status': 'checked', 'warnings': warnings,
                'warning_provider': ('pretrained-doors' if doors_only else
                                     'pretrained-depth-experimental' if pretrained else 'yolo-depth-experimental'),
                'door_status': 'checked' if pretrained else 'not_trained'}
    except Exception:
        state.clear()
        logging.getLogger(__name__).exception('Experimental obstacle check failed')
        return {'warning_status':'unavailable','warnings':[]}
    finally:
        _lock.release()
