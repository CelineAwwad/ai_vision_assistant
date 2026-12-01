"""Pinned ONNX door/sidewalk detectors. No third-party Python code is executed."""
import ast
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1] / 'models'


def letterbox(image, size=640):
    width, height = image.size
    scale = min(size / width, size / height)
    resized = cv2.resize(np.asarray(image), (round(width * scale), round(height * scale)))
    left = (size - resized.shape[1]) // 2
    top = (size - resized.shape[0]) // 2
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[top:top + resized.shape[0], left:left + resized.shape[1]] = resized
    return np.ascontiguousarray(canvas.transpose(2, 0, 1)[None], dtype=np.float32) / 255, (scale, left, top)


def restore(box, transform, image_size):
    scale, left, top = transform
    width, height = image_size
    values = [(box[0]-left)/scale, (box[1]-top)/scale, (box[2]-left)/scale, (box[3]-top)/scale]
    return [float(np.clip(value, 0, limit)) for value, limit in zip(values, [width,height,width,height])]


def decode(output, names, transform, image_size, *, end_to_end, threshold):
    rows = np.asarray(output)[0]
    if not end_to_end:
        if rows.shape[0] != 4 + len(names):
            raise ValueError('Unexpected sidewalk output shape')
        rows = rows.T
        classes = rows[:, 4:].argmax(axis=1)
        scores = rows[np.arange(len(rows)), 4+classes]
        boxes = rows[:, :4].copy()
        boxes[:, :2] -= boxes[:, 2:] / 2
        boxes[:, 2:] += boxes[:, :2]
        rows = np.column_stack((boxes, scores, classes))
    elif rows.ndim != 2 or rows.shape[1] < 6:
        raise ValueError('Unexpected door output shape')
    rows = rows[np.isfinite(rows[:, :6]).all(axis=1) & (rows[:, 4] >= threshold)]
    if not end_to_end:
        keep = []
        for cls in np.unique(rows[:, 5]):
            indices = np.where(rows[:, 5] == cls)[0]
            xywh = rows[indices, :4].copy()
            xywh[:, 2:] -= xywh[:, :2]
            selected = cv2.dnn.NMSBoxes(xywh.tolist(), rows[indices,4].tolist(), threshold, .45)
            keep.extend(indices[np.asarray(selected, dtype=int).reshape(-1)].tolist())
        rows = rows[keep]
    detections = []
    for row in rows:
        cls = int(row[5])
        if cls not in names:
            raise ValueError('Unknown detector class')
        box = restore(row[:4], transform, image_size)
        if box[2] > box[0] and box[3] > box[1]:
            detections.append({'label': names[cls], 'box': box, 'confidence': float(row[4])})
    return detections


def containment(box, region):
    area = max(0, min(box[2],region[2])-max(box[0],region[0])) * max(0, min(box[3],region[3])-max(box[1],region[1]))
    return area / max(1e-9, (box[2]-box[0])*(box[3]-box[1]))


def filter_doors(detections):
    # Same thresholds as the publisher's mirror_suppress.finalize(), implemented
    # here for the ONNX output. Openings never imply that walking is safe.
    from app.experimental_obstacles import overlap
    mirrors = [d for d in detections if d['label'] == 'mirror' and d['confidence'] >= .1]
    kept = [d for d in detections if d['label'] != 'mirror' and d['confidence'] >= .35
            and not (d['label'] in {'door', 'doorway', 'window'} and any(containment(d['box'],m['box']) >= .5 for m in mirrors))]
    rejected = set()
    for i, door in enumerate(kept):
        if door['label'] != 'door':
            continue
        for j, opening in enumerate(kept):
            if opening['label'] == 'doorway' and (overlap(door['box'],opening['box']) >= .4
                    or max(containment(door['box'],opening['box']),containment(opening['box'],door['box'])) >= .6):
                rejected.add(i if door['confidence'] < opening['confidence'] else j)
    return [d for i,d in enumerate(kept) if i not in rejected]


class Detector:
    def __init__(self, path, *, end_to_end):
        import onnxruntime as ort
        if not path.is_file():
            raise FileNotFoundError('Run scripts/setup_pretrained_hazards.py first')
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
        metadata = self.session.get_modelmeta().custom_metadata_map
        self.names = {int(key):value for key,value in ast.literal_eval(metadata['names']).items()}
        self.end_to_end = end_to_end
        self.input = self.session.get_inputs()[0].name

    def predict(self, image):
        tensor, transform = letterbox(image)
        output = self.session.run(None, {self.input: tensor})[0]
        return decode(output,self.names,transform,image.size,end_to_end=self.end_to_end,
                      threshold=.1 if self.end_to_end else .45)


@lru_cache(maxsize=1)
def get_door_detector():
    doors = Detector(ROOT/'doorway'/'doorway_seg_yolo26n.onnx',end_to_end=True)
    if set(doors.names.values()) != {'doorway','door','people','window','mirror'}:
        raise ValueError('Unexpected door model labels')
    return doors


@lru_cache(maxsize=1)
def detectors():
    return get_door_detector(), Detector(ROOT/'sidewalk'/'model.onnx',end_to_end=False)
