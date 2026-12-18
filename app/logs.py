"""The app's log lines: one JSON object per line, with a `severity`.

On Cloud Run, Cloud Logging parses a line that is one JSON object into the
entry's jsonPayload, takes `severity` as the entry's severity and `message` as
its summary. A plain-text line gets no severity, and the ERROR alert filters on
it (deploy/alert-policy.json). Written by hand: a logging library would be a
new dependency.

Only what a caller passes as `json_fields` and the formatted message leave a
record. Never the traceback or an exception's message, which can carry values
(ADR-0009, D3).
"""

import json
import logging
from typing import Any

# Every logger under app/ is a child of this one.
APP_LOGGER = "app"


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        line: dict[str, Any] = {
            "severity": record.levelname,
            "message": record.getMessage(),
        }
        line.update(getattr(record, "json_fields", {}))
        return json.dumps(line, separators=(",", ":"))


_HANDLER = logging.StreamHandler()
_HANDLER.setFormatter(JsonFormatter())


def configure_logging() -> None:
    """Send the app's lines, INFO and above, to stderr as JSON. Without it only
    WARNING and above get out, through logging's last-resort handler, as plain
    text. Idempotent: tests call create_app() many times."""
    logger = logging.getLogger(APP_LOGGER)
    logger.setLevel(logging.INFO)
    if _HANDLER not in logger.handlers:
        logger.addHandler(_HANDLER)
