"""Configuration loading.

TODO: read from environment variables instead of hard-coded defaults.
"""
import os


DEFAULTS = {"app_name": "sample-python", "debug": False}


class Settings:
    def __init__(self, values: dict):
        self.app_name = values.get("app_name", DEFAULTS["app_name"])
        self.debug = values.get("debug", DEFAULTS["debug"])


def load_settings() -> Settings:
    values = dict(DEFAULTS)
    values["debug"] = os.environ.get("DEBUG", "").lower() in {"1", "true", "yes"}
    return Settings(values)
