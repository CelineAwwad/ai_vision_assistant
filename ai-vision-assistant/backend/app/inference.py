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

# Foreground requests can wait briefly for one active job. A single waiting slot
# prevents stale questions or recordings from piling up behind a slow model.
interactive_slot = Lock()


def interactive_inference(work, *args, **kwargs):
    if not interactive_slot.acquire(blocking=False):
        raise HTTPException(503, "Another voice or camera request is in progress.")
    try:
        if not inference_lock.acquire(timeout=30):
            raise HTTPException(503, "The current analysis is still finishing. Please retry.")
        try:
            return work(*args, **kwargs)
        finally:
            inference_lock.release()
    finally:
        interactive_slot.release()
