"""The JSON API: read a label photo, confirm the value, send it to the Sheet.

Routes are plain `def`: the read uses run_sync, which can't run inside an
`async def` route (ADR-0008, D4).
"""

import logging
import os
import time
from datetime import UTC, datetime
from io import BytesIO
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from PIL import Image
from pydantic import BaseModel, ConfigDict

from app import db, photos, sheet
from labels.pipeline import ACCEPTED, UnsupportedImageType, read_bytes
from labels.schemas import ArtNumberReading, Extraction
from labels.transcribe import ART_MODEL, ART_PROMPT, USAGE_FIELDS, ArtRead, fingerprint

# The Claude API's per-image limits, from Anthropic's vision docs, *Request
# limits* (https://platform.claude.com/docs/en/build-with-claude/vision,
# checked 2026-11-20). "10 MB (base64-encoded)", read strictly as 10,000,000
# bytes: 7,500,000 raw bytes is exactly that once base64 adds a third.
# "The maximum dimensions for each image are 8000x8000 px." Below that, the
# API downscales a long edge over 2576 px rather than rejecting it, so there's
# no lower cap.
MAX_UPLOAD_BYTES = 7_500_000
MAX_SIDE_PX = 8000

# Pillow's format -> the media type it must be declared as. Pillow opens many
# iPhone JPEGs as MPO (labels/photo.py, _SAVE_AS).
_DECLARED_AS = {
    "JPEG": "image/jpeg",
    "MPO": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
}

# POST /items failure bodies: fixed, never the raw error or the client's
# media type (ADR-0008, D3).
NO_PHOTO = "Add a photo of the label showing the ART number."
NOT_AN_IMAGE = "That file isn't a photo we can read. Use a JPEG, PNG or WebP."
TOO_LARGE = (
    "That photo is too large. Take it again at the camera's standard resolution."
)
PHOTO_NOT_SAVED = "The photo couldn't be saved. Try again."
READ_FAILED = "The label couldn't be read. Try again."
READ_NOT_SAVED = "The read couldn't be saved. Try again."

# POST /items/{id}/confirm failure bodies: fixed, never the value sent.
FINAL_VALUE_BLANK = "Enter the ART number."
FINAL_VALUE_UNREADABLE = "Replace each ? with the character on the label."
NOTHING_TO_CONFIRM = "There's no read to confirm. Upload the photo again."
ITEM_NOT_FOUND = "That item wasn't found. Upload the photo again."
ALREADY_CONFIRMED = "This item was already confirmed with a different ART number."
CONFIRM_NOT_SAVED = "The confirm couldn't be saved. Try again."

# POST /items/{id}/post-to-sheet failure bodies; an unknown ID is
# ITEM_NOT_FOUND. An empty read is never confirmed, so it gets NOT_CONFIRMED,
# which mustn't say there's no ART number.
NOT_CONFIRMED = "This item hasn't been confirmed, so there's nothing to post."
FINAL_VALUE_NOT_LOADED = "The confirmed value couldn't be loaded. Try again."

# Any route's malformed request: FastAPI's default 422 echoes the input.
INVALID_REQUEST = "The request wasn't valid."


class ErrorBody(BaseModel):
    """An error response's whole body: one fixed message."""

    detail: str


logger = logging.getLogger(__name__)
# Every route's 4xx answer is this body. "4XX" also drops FastAPI's 422 from
# the schema: the handler below answers 400 (fastapi/openapi/utils.py adds a
# 422 only when a route has none of "422", "4XX" or "default").
router = APIRouter(responses={"4XX": {"model": ErrorBody}})


class UploadTooLarge(Exception):
    pass


class NotAnImage(Exception):
    pass


def _too_large(f: UploadFile) -> bool:
    """Whether an upload is over the byte cap. An unknown size counts as over."""
    return f.size is None or f.size > MAX_UPLOAD_BYTES


def _check_image(data: bytes, media_type: str) -> tuple[int, int]:
    """Raise unless the bytes are an image of the declared type within the
    API's pixel limit; else its (width, height). Reads only: the bytes stored
    and read are the bytes uploaded (ADR-0008, D9).

    The format match does most of the work. Format and size come from the
    header, without decoding pixels; verify() runs last, since the image
    can't be used after it, and checks little for JPEG.
    """
    try:
        img = Image.open(BytesIO(data))
    except Image.DecompressionBombError:  # over about 179M px
        raise UploadTooLarge(TOO_LARGE) from None
    except Exception:
        raise NotAnImage(NOT_AN_IMAGE) from None
    with img:
        if _DECLARED_AS.get(img.format or "") != media_type:
            raise NotAnImage(NOT_AN_IMAGE)
        if max(img.size) > MAX_SIDE_PX:
            raise UploadTooLarge(TOO_LARGE)
        try:
            img.verify()
        except Exception:
            raise NotAnImage(NOT_AN_IMAGE) from None
        return img.size


def _read(f: UploadFile | None):
    """Pull the upload off the form and check it, before anything is stored.
    Returns ((bytes, media_type), (width, height)) or None."""
    if f is None or not f.filename:
        return None
    if _too_large(f):  # first, before Pillow
        raise UploadTooLarge(TOO_LARGE)
    # content_type is the raw header, which can carry parameters after a `;`.
    # None is taken as JPEG; a different real format is then NotAnImage.
    media_type = (f.content_type or "").split(";")[0].strip().lower() or "image/jpeg"
    if media_type not in ACCEPTED:
        raise UnsupportedImageType(f"Unsupported image type: {media_type}")
    data = f.file.read()
    size = _check_image(data, media_type)
    return (
        data,
        media_type,
    ), size  # the client's filename is unused: source is the item ID


class ItemCreated(BaseModel):
    """POST /items' whole response: anything else the read found stays on the
    server (ADR-0008, D3, D4). value_shown is None for an empty read."""

    id: UUID
    value_shown: str | None


class SheetOutcome(BaseModel):
    """The whole response of a confirm and of Post to Sheet (ADR-0008, D7):
    `sent` when the append succeeded, `failed` when it raised or wasn't 2xx
    (a timed-out one may still have landed), `unknown` for a repeated
    confirm, which makes no append."""

    sheet: Literal["sent", "failed", "unknown"]


def _route(endpoint) -> str:
    """The method and template of the route that serves `endpoint`: the
    APIRoute the router puts in scope["route"], which names the route in the
    unhandled-error line (app/errors.py). So both spell it the same way, and
    no route takes the request to find it."""
    (route,) = [
        r for r in router.routes if isinstance(r, APIRoute) and r.endpoint is endpoint
    ]
    return f"{','.join(sorted(route.methods or ()))} {route.path}"


def _log_failure(route: str, step: str, exc: Exception) -> None:
    """One line per failed request: the route's template (never the item ID),
    the step and the exception's class, never its message, which can carry
    values (ADR-0009, D3)."""
    error = type(exc).__name__
    logger.error(
        "%s failed: step=%s error=%s",
        route,
        step,
        error,
        extra={"json_fields": {"route": route, "step": step, "error": error}},
    )


def _ms_since(started: float) -> int:
    return round((time.monotonic() - started) * 1000)


CreateStatus = Literal["ok", "photo_failed", "read_failed", "insert_failed"]

# POST /items' record: these keys and no others. Enums, fingerprints, counts
# and measurements only (ADR-0009, D3): no item ID, no value read, and no
# needs_review or catalogue_match, which would make the review rate readable
# mid-trial (ADR-0007). A key the request never reached is null.
RECORD_FIELDS = (
    "status",
    "error",
    "legibility",
    "commit",
    "prompt",
    "model",
    "reported_model",
    "read_ms",
    *USAGE_FIELDS,
    "upload_bytes",
    "width",
    "height",
    "rotated",
)


def _log_create(
    route: str,
    status: CreateStatus,
    data: bytes,
    size: tuple[int, int],
    read_ms: int | None = None,
    read: ArtRead | None = None,
    exc: Exception | None = None,
) -> None:
    """POST /items' one line per request that passed validation: INFO when
    `ok`, else ERROR. The upload's bytes and size are as uploaded; `rotated`
    says when what was sent differs. A failed read has no `read`."""
    width, height = size
    fields = {
        "status": status,
        "error": type(exc).__name__ if exc is not None else None,
        "legibility": read.reading.art_legible if read else None,
        "commit": os.environ.get("COMMIT"),  # set in the image (Dockerfile)
        "prompt": fingerprint(ART_PROMPT.encode()),  # as the eval report headers'
        "model": ART_MODEL,
        "reported_model": read.model_name if read else None,
        "read_ms": read_ms,
        **{f: getattr(read.usage, f) if read else None for f in USAGE_FIELDS},
        "upload_bytes": len(data),
        "width": width,
        "height": height,
        "rotated": read.rotated if read else None,
    }
    level = logging.INFO if status == "ok" else logging.ERROR
    logger.log(level, "%s %s", route, status, extra={"json_fields": fields})


def _append(route: str, final_value: str) -> SheetOutcome:
    """Append the final value to the Sheet. A failure is an outcome, not an
    error: a confirm is already saved by then, so the route still answers 200
    (ADR-0008, D7, as amended 2026-11-19)."""
    try:
        sheet.add_to_sheet(final_value)
    except Exception as exc:
        _log_failure(route, "sheets", exc)
        return SheetOutcome(sheet="failed")
    return SheetOutcome(sheet="sent")


def _reading(extraction: Extraction) -> dict:
    """The model's read, rebuilt from the Extraction in ArtNumberReading's
    shape, so the eval replay can load it and run it through from_reading().
    model_validate, not the constructor: it checks legibility against the
    model's values at runtime, where Extraction only types it as str."""
    return ArtNumberReading.model_validate(
        {
            "art_number_raw": extraction.art_number_raw,
            "art_legible": extraction.legibility,
            "ambiguous_characters": extraction.all_reads,
        }
    ).model_dump()


@router.post("/items", response_model=ItemCreated)
def create_item(art_photo: Annotated[UploadFile | None, File()] = None):
    """Validate, store the photo, read, then insert the row. A rejected upload
    stores nothing; a failure at any later step is a failed read, a 502
    (ADR-0008, D5)."""
    # One record per upload past validation (_log_create); a rejection logs
    # none: Cloud Run's request log has its 400 or 413.
    route = _route(create_item)
    item_id = uuid4()
    received_at = datetime.now(UTC)
    try:
        art = _read(art_photo)
    except (UnsupportedImageType, NotAnImage):
        raise HTTPException(status_code=400, detail=NOT_AN_IMAGE) from None
    except UploadTooLarge:
        raise HTTPException(status_code=413, detail=TOO_LARGE) from None
    if art is None:
        raise HTTPException(status_code=400, detail=NO_PHOTO)

    (data, media_type), size = art

    try:
        photos.store_photo(item_id, data, media_type)
    except Exception as exc:
        _log_create(route, "photo_failed", data, size, exc=exc)
        raise HTTPException(status_code=502, detail=PHOTO_NOT_SAVED) from None

    # Timed here, not in labels/, so a read that raises is timed too.
    read = None
    started = time.monotonic()
    try:
        extraction, read = read_bytes(art=(data, media_type), source=str(item_id))
        reading = _reading(extraction)
    except Exception as exc:
        _log_create(route, "read_failed", data, size, _ms_since(started), read, exc)
        raise HTTPException(status_code=502, detail=READ_FAILED) from None
    read_ms = _ms_since(started)

    try:
        with db.connect() as conn:
            db.insert_item(
                conn,
                item_id=item_id,
                received_at=received_at,
                revision=os.environ.get("K_REVISION"),  # NULL off Cloud Run
                reading=reading,
                value_shown=extraction.art_base,
            )
    except Exception as exc:
        # The photo stays, orphaned (ADR-0008, D5).
        _log_create(route, "insert_failed", data, size, read_ms, read, exc)
        raise HTTPException(status_code=502, detail=READ_NOT_SAVED) from None

    _log_create(route, "ok", data, size, read_ms, read)
    return ItemCreated(id=item_id, value_shown=extraction.art_base)


class ConfirmRequest(BaseModel):
    """POST /items/{id}/confirm's whole request: the final value as entered.
    The value shown is never taken from the client (ADR-0008, D5)."""

    model_config = ConfigDict(extra="forbid")

    final_value: str


@router.post("/items/{item_id}/confirm", response_model=SheetOutcome)
def confirm_item(item_id: UUID, body: ConfirmRequest) -> SheetOutcome:
    """Record the final value; the server works out unchanged or edited
    (ADR-0008, D5). Then append it to the Sheet: `sent` or `failed`. A repeat
    with the same final value succeeds again, after a lost response, but makes
    no append and answers `unknown`; with a different one it is refused, and
    changes nothing (D7, as amended 2026-11-19)."""
    route = _route(confirm_item)
    final_value = body.final_value
    # Before any database call. strip() trims more than D5's spaces: stricter
    # here is fine, and the outcome uses D5's comparison, in app/db.py.
    if not final_value.strip():
        raise HTTPException(status_code=400, detail=FINAL_VALUE_BLANK)
    if "?" in final_value:
        raise HTTPException(status_code=400, detail=FINAL_VALUE_UNREADABLE)

    try:
        with db.connect() as conn:
            result = db.confirm_item(
                conn,
                item_id=item_id,
                final_value=final_value,
                confirmed_at=datetime.now(UTC),
            )
    except Exception as exc:
        _log_failure(route, "confirm", exc)
        raise HTTPException(status_code=502, detail=CONFIRM_NOT_SAVED) from None

    # After the connection closes: an append that hangs doesn't hold it.
    match result:
        case "confirmed":
            return _append(route, final_value)
        case "repeated":
            return SheetOutcome(sheet="unknown")
        case "empty_read":
            raise HTTPException(status_code=400, detail=NOTHING_TO_CONFIRM)
        case "not_found":
            raise HTTPException(status_code=404, detail=ITEM_NOT_FOUND)
        case "conflict":
            raise HTTPException(status_code=409, detail=ALREADY_CONFIRMED)


@router.post("/items/{item_id}/post-to-sheet", response_model=SheetOutcome)
def post_to_sheet(item_id: UUID) -> SheetOutcome:
    """Append a confirmed item's stored final value to the Sheet again: `sent`
    or `failed`. No body, so no value from the request can reach the Sheet. It
    checks no Sheet state, so it never refuses a second append (ADR-0008, D7,
    as amended 2026-11-19)."""
    route = _route(post_to_sheet)
    try:
        with db.connect() as conn:
            result = db.confirmed_final_value(conn, item_id=item_id)
    except Exception as exc:
        _log_failure(route, "load", exc)
        raise HTTPException(status_code=502, detail=FINAL_VALUE_NOT_LOADED) from None

    # After the connection closes, as in confirm_item.
    match result:
        case ("confirmed", final_value):
            return _append(route, final_value)
        case ("unconfirmed", _):
            raise HTTPException(status_code=409, detail=NOT_CONFIRMED)
        case ("not_found", _):
            raise HTTPException(status_code=404, detail=ITEM_NOT_FOUND)


def invalid_request(request: Request, exc: Exception) -> JSONResponse:
    """Every route's RequestValidationError: a 400 with a fixed message, never
    FastAPI's 422, whose body echoes what was sent. Registered in
    create_app()."""
    return JSONResponse(status_code=400, content={"detail": INVALID_REQUEST})
