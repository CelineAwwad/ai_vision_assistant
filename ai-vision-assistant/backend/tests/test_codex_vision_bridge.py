import base64
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from PIL import Image
from app import codex_vision_bridge as bridge


def request():
    buffer = BytesIO()
    Image.new('RGB', (8, 8), 'red').save(buffer, format='PNG')
    return bridge.Completion(messages=[{'content': [
        {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode()}},
        {'type': 'text', 'text': 'Describe the image'}]}])


def test_rejects_external_image_urls():
    value = request()
    value.messages[0]['content'][0]['image_url']['url'] = 'https://example.com/private.jpg'
    with pytest.raises(HTTPException) as error:
        bridge.complete(value)
    assert error.value.status_code == 400


def test_output_and_temporary_image_cleanup():
    paths = []
    def run(command, **kwargs):
        image = Path(command[command.index('-i') + 1]); paths.append(image)
        assert image.exists()
        assert '--ephemeral' in command and 'read-only' in command
        assert kwargs['timeout'] == 150
        Path(command[command.index('-o') + 1]).write_text('A red square.', encoding='utf-8')
        return SimpleNamespace(returncode=0)
    with patch.object(bridge.shutil, 'which', return_value='codex.exe'), patch.object(bridge.subprocess, 'run', side_effect=run):
        assert bridge.complete(request())['choices'][0]['message']['content'] == 'A red square.'
    assert not paths[0].exists()


def test_failed_cli_releases_slot():
    with patch.object(bridge.shutil, 'which', return_value='codex.exe'), patch.object(bridge.subprocess, 'run', return_value=SimpleNamespace(returncode=1)):
        with pytest.raises(HTTPException):
            bridge.complete(request())
    assert bridge._slot.acquire(blocking=False)
    bridge._slot.release()
