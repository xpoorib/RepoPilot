"""Daily reporting.

Imports ``audit`` which imports ``reporting`` back (intentional cycle).
"""
from app.services.audit import recent_events


def format_event(event: dict) -> str:
    return f"{event['name']}: {event['payload']}"


def build_daily_report() -> dict:
    events = recent_events()
    return {"count": len(events), "lines": [format_event(e) for e in events]}
