from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from app import live, obstacle


@pytest.mark.parametrize(("first", "second", "kind", "uncertain"), [
    ("closed_door", "closed_door", "closed_door", False),
    ("wall", "wall", "wall", False),
    ("closed_door", "possible_closed_door", "closed_door", True),
    ("possible_wall", "wall", "wall", True),
])
def test_matching_captures_confirm_obstacle(first, second, kind, uncertain):
    room = live.Room("scope")
    now = datetime.now(timezone.utc)
    live.obstacle_ready(room, first, now - timedelta(seconds=6), 100)
    assert room.obstacle is None
    live.obstacle_ready(room, second, now, 106)
    assert room.obstacle["kind"] == kind
    assert room.obstacle["uncertain"] is uncertain
    alert = room.obstacle
    live.obstacle_ready(room, second, now + timedelta(seconds=1), 107)
    assert room.obstacle is alert


def test_open_door_resets_evidence_and_suppresses_closed_door():
    room = live.Room("scope")
    now = datetime.now(timezone.utc)
    for tick, label in enumerate(("closed_door", "open_door", "closed_door")):
        live.obstacle_ready(room, label, now + timedelta(seconds=tick), 100 + tick)
    assert room.obstacle is None
    live.obstacle_ready(room, "closed_door", now + timedelta(seconds=3), 103)
    assert room.obstacle["kind"] == "closed_door"
    live.obstacle_ready(room, "open_door", now + timedelta(seconds=4), 104)
    assert room.obstacle is None


def test_duplicate_timestamp_and_stale_capture_cannot_confirm():
    room = live.Room("scope")
    now = datetime.now(timezone.utc)
    live.obstacle_ready(room, "wall", now, 100)
    live.obstacle_ready(room, "wall", now, 106)
    assert room.obstacle is None
    live.obstacle_ready(room, "wall", now - timedelta(seconds=9), 107)
    assert room.obstacle is None


def test_saving_off_and_voice_priority(monkeypatch):
    room = live.Room("scope", obstacle_alerts=True)
    now = datetime.now(timezone.utc)
    monkeypatch.setattr(live, "monotonic", lambda: 100)
    with patch.object(live, "assess_obstacle", return_value="wall") as classify, \
            patch.object(live, "process_and_store") as store:
        with live.interactive_slot:
            live.check_obstacle(room, b"protected", now)
        assert not classify.called
        live.check_obstacle(room, b"protected", now)
        classify.assert_called_once_with(b"protected")
        store.assert_not_called()
        assert not room.storage_consent


def test_classifier_error_clears_evidence(monkeypatch):
    room = live.Room("scope", obstacle_alerts=True)
    now = datetime.now(timezone.utc)
    room.obstacle_evidence = ("wall", now - timedelta(seconds=1))
    monkeypatch.setattr(live, "monotonic", lambda: 100)
    with patch.object(live, "assess_obstacle", side_effect=RuntimeError):
        live.check_obstacle(room, b"protected", now)
    assert room.obstacle_evidence is None and room.obstacle is None


def test_classifier_checks_center_and_accepts_only_known_labels():
    with patch.object(obstacle, "is_enabled", return_value=True), \
            patch.object(obstacle, "available_memory_bytes", return_value=None), \
            patch.object(obstacle, "request_vision", side_effect=["open_door", "The path is safe."]) as vision:
        assert obstacle.assess_obstacle(b"protected") == "open_door"
        assert obstacle.assess_obstacle(b"protected") is None
        assert "central third" in vision.call_args.args[2]
        assert vision.call_args.kwargs["timeout"] == 5
