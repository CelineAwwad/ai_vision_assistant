"""Coordinate the local CPU inference tasks."""
from threading import Lock

from fastapi import HTTPException

inference_lock = Lock()


def run_inference(work, *args, **kwargs):
    if not inference_lock.acquire(blocking=False):
        raise HTTPException(503, "Inference is busy. Try again shortly.")
    try:
        return work(*args, **kwargs)
    finally:
        inference_lock.release()
