"""FastAPI app factory for the label capture UI."""

import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles
from starlette.responses import Response
from starlette.types import Scope

# The built frontend (`npm run build`). The same path locally and in the image.
FRONTEND_DIST = Path(__file__).parent.parent / "frontend" / "dist"


class FrontendFiles(StaticFiles):
    """StaticFiles that makes the browser revalidate HTML on every load.

    Without Cache-Control a browser caches index.html heuristically, so after
    a deploy it can keep one that names hashed assets the new image no longer
    has. `no-cache` keeps the cached copy but asks first; the ETag makes that a
    304. Keyed on the file served, so it covers / as well as /index.html. The
    header is set on whatever file_response returns, the 304 included.
    """

    def file_response(
        self,
        full_path: str | os.PathLike[str],
        stat_result: os.stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        if Path(full_path).suffix == ".html":
            response.headers["cache-control"] = "no-cache"
        return response


def create_app() -> FastAPI:
    from dotenv import load_dotenv

    load_dotenv()

    from app.logs import configure_logging

    configure_logging()

    app = FastAPI()

    from app.errors import LogUnhandledErrors
    from app.routes import invalid_request, router

    app.include_router(router)
    app.add_exception_handler(RequestValidationError, invalid_request)
    app.add_middleware(LogUnhandledErrors)
    # After the router, so the API routes match first. Only if built: without a
    # build the app still starts and / is a 404. check_dir=False instead would
    # make every unmatched path a 500 (Starlette checks on the first request).
    if FRONTEND_DIST.is_dir():
        app.mount("/", FrontendFiles(directory=FRONTEND_DIST, html=True))
    return app
