from datetime import datetime, timezone
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
import pytest
from sqlalchemy.exc import OperationalError

from app import archive
from app.main import app

AT = datetime(2026, 11, 27, 10, tzinfo=timezone.utc)


@pytest.fixture
def connection(monkeypatch):
    engine = MagicMock()
    conn = engine.connect.return_value.__enter__.return_value
    engine.begin.return_value.__enter__.return_value = conn
    monkeypatch.setattr(archive, "engine", engine)
    return conn


def test_archive_cursor_keeps_source_id_and_timestamp(connection):
    rows = [dict(kind="scan", id=7, session_code=None, captured_at=AT, filename="scan.jpg"),
            dict(kind="live", id=7, session_code="SESSION", captured_at=AT, filename=None)]
    connection.execute.return_value.mappings.return_value = rows
    response = TestClient(app).get("/saved-frames", params={"limit": 1})
    assert response.status_code == 200
    page = response.json()
    assert page["frames"][0]["kind"] == "scan"
    assert page["next_cursor"]["before_kind"] == "scan"
    assert page["next_cursor"]["before_id"] == 7
    connection.execute.return_value.mappings.return_value = rows[1:]
    following = TestClient(app).get("/saved-frames", params={"limit": 1, **page["next_cursor"]})
    assert following.json()["frames"][0]["kind"] == "live"
    assert following.json()["next_cursor"] is None
    statement, params = connection.execute.call_args.args
    assert "image IS NOT NULL" in str(statement)
    assert "(captured_at, kind, id) <" in str(statement)
    assert params["before"] == AT and params["kind"] == "scan" and params["id"] == 7


@pytest.mark.parametrize("params", [
    {"before": AT.isoformat()},
    {"before": "2026-11-27T10:00", "before_kind": "live", "before_id": 1},
])
def test_cursor_requires_all_fields_and_timezone(params):
    assert TestClient(app).get("/saved-frames", params=params).status_code == 400


def test_question_uses_selected_scan_and_historical_timestamp(connection, monkeypatch):
    stored = {"image": b"selected scan bytes", "captured_at": AT}
    connection.execute.return_value.mappings.return_value.first.return_value = stored
    monkeypatch.setattr(archive, "is_enabled", lambda: True)
    answer = MagicMock(return_value="A laptop was on the desk.")
    monkeypatch.setattr(archive, "answer_saved_frame", answer)
    response = TestClient(app).post("/saved-frames/scans/42/question",
                                  json={"question": "What was on the desk?", "language": "ar"})
    assert response.status_code == 200
    assert response.json()["question_saved"] is True
    answer.assert_called_once_with(stored, "What was on the desk?", "ar")
    assert connection.execute.call_args_list[0].args[1] == {"id": 42}


def test_metadata_only_or_deleted_scan_returns_gone(connection, monkeypatch):
    connection.execute.return_value.mappings.return_value.first.return_value = None
    answer = MagicMock()
    monkeypatch.setattr(archive, "answer_saved_frame", answer)
    response = TestClient(app).post("/saved-frames/scans/42/question", json={"question": "What is here?"})
    assert response.status_code == 410
    answer.assert_not_called()


def test_database_error_is_actionable(connection):
    connection.execute.side_effect = OperationalError("test", {}, Exception("offline"))
    response = TestClient(app).get("/saved-frames")
    assert response.status_code == 503
    assert "database" in response.json()["detail"]
