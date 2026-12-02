"""app/logs.py on its own: the JSON line and the setup create_app() does.
What the routes log through it is in tests/test_routes.py."""

import json
import logging
import sys

from app import create_app, logs
from app.logs import APP_LOGGER, JsonFormatter

RAW = "raw-error-text-that-must-not-leave"


def _record(level: int = logging.ERROR, exc_info=None) -> logging.LogRecord:
    return logging.LogRecord("app.test", level, __file__, 1, "%s failed", ("POST /items",),
                             exc_info)


def test_a_line_is_one_json_object_with_severity_and_message():
    record = _record(logging.INFO)
    record.json_fields = {"status": "ok", "requests": 1}
    line = JsonFormatter().format(record)
    assert "\n" not in line
    assert json.loads(line) == {"severity": "INFO", "message": "POST /items failed",
                                "status": "ok", "requests": 1}


def test_a_traceback_never_reaches_the_line():
    try:
        raise RuntimeError(RAW)
    except RuntimeError:
        record = _record(exc_info=sys.exc_info())
    line = JsonFormatter().format(record)
    assert RAW not in line and "Traceback" not in line


def test_create_app_sends_info_and_above_through_one_json_handler(monkeypatch):
    monkeypatch.setattr("dotenv.load_dotenv", lambda *args, **kwargs: False)
    create_app()
    create_app()
    logger = logging.getLogger(APP_LOGGER)
    assert logger.level == logging.INFO
    assert logger.handlers.count(logs._HANDLER) == 1
    assert isinstance(logs._HANDLER.formatter, JsonFormatter)
