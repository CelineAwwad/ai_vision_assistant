from unittest.mock import MagicMock, patch
from datetime import datetime, timezone
import httpx
import pytest
from fastapi import HTTPException
from app import live_storage
from app.scene_description import SceneBusyError


@pytest.mark.parametrize("failure,message", [
    (SceneBusyError("busy"), "Inference is busy"),
    (httpx.ReadTimeout("slow"), "took too long"),
    (httpx.ConnectError("offline"), "Cannot connect to Qwen"),
    (MemoryError(), "RAM"),
])
def test_vision_errors_have_actionable_details(failure, message):
    database = MagicMock()
    database.connect.return_value.__enter__.return_value.execute.return_value.scalar.return_value = None
    with patch.object(live_storage, "engine", database), \
         patch.object(live_storage, "get_frame", return_value={"image": b"image", "captured_at": datetime.now(timezone.utc)}), \
         patch.object(live_storage, "is_enabled", return_value=True), \
         patch.object(live_storage, "run_inference", side_effect=failure):
        with pytest.raises(HTTPException) as raised:
            live_storage.question("TEST", 1, live_storage.Question(question="ما لون الباب؟", language="ar"))
    assert raised.value.status_code == 503
    assert message in raised.value.detail
