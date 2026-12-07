"""Date helpers not currently imported anywhere (unused module sample)."""
from datetime import date, timedelta


def last_n_days(n: int):
    today = date.today()
    return [today - timedelta(days=offset) for offset in range(n)]


def iso_week_label(day: date) -> str:
    year, week, _ = day.isocalendar()
    return f"{year}-W{week:02d}"
