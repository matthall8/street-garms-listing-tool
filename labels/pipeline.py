"""Transcribe, then decode. The join between the two halves."""

import mimetypes
from pathlib import Path

from labels.art_number import art_candidate, parse, split_art_line
from labels.catalogue import resolve
from labels.schemas import ArtNumberReading, Extraction
from labels.transcribe import ArtRead, transcribe

Photo = tuple[bytes, str]  # (image_bytes, media_type)

# Types the form and the CLI send on. The API also takes GIF; not offered.
ACCEPTED = frozenset({"image/jpeg", "image/png", "image/webp"})


class UnsupportedImageType(ValueError):
    """A photo of a type the API won't take, caught before any API call."""


def from_reading(art_read: ArtNumberReading, source: str = "") -> Extraction:
    """Parse, resolve and gate one ART read: everything after transcription.

    Makes no API call, so the eval replay and scorer can run it on saved
    reads: the same code the app runs. Not pure: resolve() reads the catalogue.
    """
    art_line = art_read.art_number_raw or ""
    split = split_art_line(art_line)
    decoded = parse(split.art_base or "")
    matched = resolve(split.art_base or art_candidate(art_line), art_read.art_legible)

    return Extraction(
        source_image=source,
        art_number_raw=art_read.art_number_raw,
        art_base=split.art_base,
        decoded=decoded.label,
        year=decoded.year,
        season=decoded.season,
        brand=decoded.brand,
        garment=decoded.garment,
        product_name=matched.product_name,
        catalogue_match=matched.status,
        resolved_key=matched.resolved_key,
        legibility=art_read.art_legible,
        all_reads=[a.model_dump() for a in art_read.ambiguous_characters],
        flags=list(decoded.flags) + list(split.problems),
        needs_review=(
            art_read.art_legible != "clear"
            or bool(art_read.ambiguous_characters)
            or bool(decoded.flags)
            or bool(split.problems)
            or decoded.format is None
            or decoded.year is None
            or matched.status in ("corrected", "ambiguous")
        ),
    )


def read_bytes(art: Photo, source: str = "") -> tuple[Extraction, ArtRead]:
    """Full pipeline over raw image bytes, with what the call reported: the
    route logs it (app/routes.py); the Extraction doesn't carry it."""
    art_read = transcribe(art=art)
    return from_reading(art_read.reading, source), art_read


def extract_bytes(art: Photo, source: str = "") -> Extraction:
    """Full pipeline over raw image bytes — the form web uploads arrive in."""
    return read_bytes(art, source)[0]


def _photo(path: Path) -> Photo:
    media_type = mimetypes.guess_type(path.name)[0] or "image/jpeg"
    if media_type not in ACCEPTED:
        raise UnsupportedImageType(f"Unsupported image type: {media_type}")
    return path.read_bytes(), media_type


def extract(art_image: Path) -> Extraction:
    """Full pipeline over files on disk."""
    return extract_bytes(art=_photo(art_image), source=str(art_image))
