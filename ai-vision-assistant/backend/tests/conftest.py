"""Keep unit tests independent of downloaded face-detector weights."""
from unittest.mock import Mock
import pytest

from app import privacy


@pytest.fixture(autouse=True)
def local_face_model(monkeypatch):
    model = Mock()
    model.detect.return_value = (None, None)
    monkeypatch.setattr(privacy, "detector", lambda: model)
