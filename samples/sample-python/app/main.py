"""Application entry point."""
from app.api import users, items
from app.services.reporting import build_daily_report
from app.utils.config import load_settings

settings = load_settings()


def create_app():
    """Create the application object and register routers."""
    app = {"name": settings.app_name, "routers": [users.router, items.router]}
    return app


def run_daily_job():
    report = build_daily_report()
    return report


if __name__ == "__main__":
    create_app()
