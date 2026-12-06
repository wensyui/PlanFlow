"""Offline Realtime event-attribution tests for the B/C harness.

These tests never connect to Supabase. They feed Phoenix frames into the same
watch/attribution helpers used by tests/e2e/real_supabase.py and cover:
- self UPDATE echo on the current account topic;
- a cross-account event on the other topic;
- historical join/leave state and a delayed old-topic event;
- phase snapshots for events that arrive after the test phase changed.

Run from the repository root:
    python tests/e2e/phase20_bc_event_mock.py
"""

import contextlib
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import real_supabase as R  # noqa: E402


class FakeWebSocket:
    def __init__(self, url="ws://mock/realtime/v1/websocket"):
        self.url = url
        self.handlers = {}

    def on(self, event, callback):
        self.handlers.setdefault(event, []).append(callback)

    def emit(self, direction, frame):
        message = json.dumps(frame)
        for callback in self.handlers.get(direction, []):
            callback(message)


class FakePage:
    def __init__(self):
        self.websocket_handlers = []

    def on(self, event, callback):
        if event == "websocket":
            self.websocket_handlers.append(callback)

    def attach(self, websocket):
        for callback in self.websocket_handlers:
            callback(websocket)


def join_frame(topic):
    return [None, None, topic, "phx_join", {}]


def leave_frame(topic):
    return [None, None, topic, "phx_leave", {}]


def change_frame(topic, event_type="UPDATE"):
    return [
        None, None, topic, "postgres_changes",
        {"data": {"type": event_type, "record": {}, "columns": []}},
    ]


def topic(uid):
    return f"realtime:planflow-{uid}"


def test_self_echo_is_allowed_and_cross_event_is_detected():
    page = FakePage()
    phase = {"value": "B-edit"}
    watch = R.watch_realtime(page, "B", phase)
    websocket = FakeWebSocket()
    page.attach(websocket)
    websocket.emit("framesent", join_frame(topic("uid-b")))

    assert watch["join"] == 1
    assert R.active_topics(watch) == {topic("uid-b")}
    assert R.topic_for_user(watch, "uid-b") == topic("uid-b")

    websocket.emit("framereceived", change_frame(topic("uid-b")))
    self_event = watch["events"][-1]
    assert self_event["page"] == "B"
    assert self_event["phase"] == "B-edit"
    assert self_event["type"] == "UPDATE"
    assert self_event["topic"] == topic("uid-b")
    assert isinstance(self_event["at"], float)
    assert R.event_belongs_to_user(self_event, "uid-b")
    assert not R.event_belongs_to_user(self_event, "uid-c")
    assert R.cross_account_events(watch, "uid-b") == [], "self echo must be allowed"

    websocket.emit("framereceived", change_frame(topic("uid-c")))
    cross_event = watch["events"][-1]
    assert cross_event["topic"] == topic("uid-c")
    assert not R.event_belongs_to_user(cross_event, "uid-b")
    assert R.cross_account_events(watch, "uid-b") == [cross_event], \
        "cross-account event must be detected, not ignored"
    print("PASS Mock event attribution: self echo allowed, cross-account event detected")


def test_historical_leave_and_delayed_old_event():
    page = FakePage()
    phase = {"value": "switch"}
    watch = R.watch_realtime(page, "main", phase)
    websocket = FakeWebSocket()
    page.attach(websocket)

    websocket.emit("framesent", join_frame(topic("uid-b")))
    websocket.emit("framereceived", change_frame(topic("uid-b")))
    leave_marker = len(watch["topic_events"])
    websocket.emit("framesent", leave_frame(topic("uid-b")))
    websocket.emit("framesent", join_frame(topic("uid-c")))

    assert R.active_topics(watch) == {topic("uid-c")}
    assert R.topic_for_user(watch, "uid-b") is None
    assert R.topic_for_user(watch, "uid-c") == topic("uid-c")
    assert ("leave", topic("uid-b")) in watch["topic_events"][leave_marker:]
    assert ("leave", topic("uid-b")) not in watch["topic_events"][:leave_marker], \
        "active-state replay must not treat a historical leave as current"

    websocket.emit("framereceived", change_frame(topic("uid-b")))
    delayed = watch["events"][-1]
    assert delayed["topic"] == topic("uid-b")
    assert R.active_topics(watch) == {topic("uid-c")}, "delayed event must not revive old topic"
    assert not R.event_belongs_to_user(delayed, "uid-c")
    assert R.cross_account_events(watch, "uid-c")[-1] == delayed, \
        "delayed old-account event must be detectable"
    print("PASS Mock historical/delayed events: old topic stays retired, event is attributed")


def test_event_phase_is_snapshotted():
    page = FakePage()
    phase = {"value": "B-edit"}
    watch = R.watch_realtime(page, "B", phase)
    websocket = FakeWebSocket()
    page.attach(websocket)
    websocket.emit("framesent", join_frame(topic("uid-b")))

    websocket.emit("framereceived", change_frame(topic("uid-b")))
    phase["value"] = "C-edit"
    websocket.emit("framereceived", change_frame(topic("uid-b")))

    assert [event["phase"] for event in watch["events"]] == ["B-edit", "C-edit"]
    assert all(event["page"] == "B" for event in watch["events"])
    assert all(event["topic"] == topic("uid-b") for event in watch["events"])
    print("PASS Mock event phase snapshots: residual/delayed events keep their arrival phase")


def test_failure_dump_is_complete():
    rpc_events = [{
        "page": "B",
        "phase": "B-edit",
        "network": "ok",
        "base": 75,
        "saved": True,
        "version": 76,
    }]
    watch = {
        "join": 1,
        "types": ["UPDATE"],
        "events": [{"page": "B", "phase": "B-edit", "type": "UPDATE", "topic": topic("uid-b")}],
        "topics": {topic("uid-b")},
        "leaves": set(),
        "topic_events": [("join", topic("uid-b"))],
    }
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        R.dump_bc_debug("BC_TEST", rpc_events, {"B": watch})
    text = output.getvalue()
    assert "BC_TEST_RPC_EVENTS" in text
    assert '"phase": "B-edit"' in text and '"saved": true' in text
    assert "BC_TEST_REALTIME_B" in text
    assert topic("uid-b") in text
    print("PASS Mock failure diagnostics: complete RPC and Realtime records are printed")


def main():
    test_self_echo_is_allowed_and_cross_event_is_detected()
    test_historical_leave_and_delayed_old_event()
    test_event_phase_is_snapshotted()
    test_failure_dump_is_complete()
    print("ALL PHASE 20 B/C EVENT MOCK TESTS PASSED")


if __name__ == "__main__":
    main()
