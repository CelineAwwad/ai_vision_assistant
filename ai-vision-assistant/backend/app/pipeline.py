"""Reusable CPU image pipeline, independent of HTTP and database storage."""

from app.image_processing import evaluate_frame, improve_mild_darkness
from app.object_detection import detect_objects
from app.ocr import extract_text
from app.scene_description import describe_scene, is_enabled


def process_image(
    image_bytes: bytes,
    previous_frame: bytes | None = None,
    *,
    blur_threshold: float = 100.0,
    min_brightness: float = 40.0,
    max_brightness: float = 220.0,
    duplicate_difference: int = 5,
    question: str | None = None,
    language: str = "en",
    describe: bool = True,
    on_evidence=None,
) -> dict:
    """Filter encoded image bytes, then run the existing CPU YOLO and EasyOCR stages.

    Callers own frame history (normally the last successfully processed frame).
    Rejected frames never invoke inference. Independent inference failures retain
    the successful stage's results. Invalid configuration raises ValueError;
    invalid frames and stage failures are returned as structured errors.
    """
    if blur_threshold < 0:
        raise ValueError("blur_threshold must be nonnegative")
    if not 0 <= min_brightness <= max_brightness <= 255:
        raise ValueError("brightness limits must satisfy 0 <= min <= max <= 255")
    if not 0 <= duplicate_difference <= 128:
        raise ValueError("duplicate_difference must be between 0 and 128")

    vlm_enabled = is_enabled()
    result = {"status": "error", "quality": None, "objects": [], "text": [], "errors": [],
              "scene_description": None, "tts_text": None,
              "scene_status": "skipped" if vlm_enabled else "disabled", "scene_error": None}
    if question is not None:
        result["answer"] = None
    try:
        if not image_bytes:
            raise ValueError("Image data is empty")
        if previous_frame is not None and not previous_frame:
            raise ValueError("Previous frame data is empty")
        result["quality"] = evaluate_frame(
            image_bytes,
            previous_frame=previous_frame,
            blur_threshold=blur_threshold,
            min_brightness=min_brightness,
            max_brightness=max_brightness,
            duplicate_difference=duplicate_difference,
        )
        if not result["quality"]["should_process"] and result["quality"].get("reasons") == ["too_dark"]:
            image_bytes, result["quality"] = improve_mild_darkness(
                image_bytes, result["quality"], blur_threshold=blur_threshold,
                min_brightness=min_brightness, max_brightness=max_brightness,
            )
    except Exception as exc:
        result["errors"].append({"stage": "quality", "type": type(exc).__name__, "message": str(exc)})
        return result

    if not result["quality"]["should_process"]:
        result["status"] = "skipped"
        return result

    # The existing loaders cache models; no additional model or GPU path is used.
    for stage, key, run in (("detection", "objects", detect_objects),
                            ("ocr", "text", extract_text)):
        try:
            result[key] = run(image_bytes)
        except Exception as exc:
            result["errors"].append({"stage": stage, "type": type(exc).__name__, "message": str(exc)})
    failures = len(result["errors"])
    result["status"] = "processed" if failures == 0 else "partial" if failures == 1 else "error"
    if on_evidence is not None:
        on_evidence(result)
    if describe and vlm_enabled and (result["status"] == "processed" or question is not None):
        try:
            evidence = {"objects": result["objects"], "text": result["text"]}
            if question is not None:
                answer = describe_scene(image_bytes, **evidence, question=question, language=language)
                result.update(answer=answer, tts_text=answer, scene_status="generated")
            else:
                description = describe_scene(image_bytes, **evidence)
                result.update(scene_description=description, tts_text=description, scene_status="generated")
        except Exception as exc:
            # An optional VLM failure must not discard successfully processed evidence.
            result["scene_status"] = "error"
            result["scene_error"] = {"type": type(exc).__name__, "message": "Scene description unavailable"}
    return result
