"""Tiny audit log. Imports the reporting module which imports this one back,
creating a circular dependency that RepoPilot reports."""
from app.services.reporting import format_event


_events = []


def record_event(name: str, payload: dict):
    _events.append({"name": name, "payload": payload})


def recent_events(limit: int = 20):
    return [format_event(event) for event in _events[-limit:]]
