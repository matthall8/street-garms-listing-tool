"""FastAPI app factory for the label capture UI."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles

# The built frontend (`npm run build`). The same path locally and in the image.
FRONTEND_DIST = Path(__file__).parent.parent / "frontend" / "dist"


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
        app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True))
    return app
