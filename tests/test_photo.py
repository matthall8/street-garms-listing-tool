"""EXIF orientation: every path sends the photo as a person sees it.

Images are built here with Pillow, so no real photo is needed. The path tests
stub get_art_agent rather than anything upstream, so the bytes they see are
the bytes read_art would send.
"""

import hashlib
from contextlib import nullcontext
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import ExifTags, Image
from pydantic_ai.usage import RunUsage

import eval_transcription
from app import create_app, routes
from labels import pipeline, transcribe
from labels.photo import upright
from labels.schemas import ArtNumberReading

ORIENTATION = ExifTags.Base.Orientation
WIDTH, HEIGHT = 40, 20
RED, WHITE = (255, 0, 0), (255, 255, 255)


def _image() -> Image.Image:
    """Landscape, white, with a red block in the stored top-left corner."""
    img = Image.new("RGB", (WIDTH, HEIGHT), WHITE)
    img.paste(RED, (0, 0, 10, 10))
    return img


def _encode(fmt: str, orientation: int | None = None) -> bytes:
    img, out, options = _image(), BytesIO(), {}
    if orientation is not None:
        exif = Image.Exif()
        exif[ORIENTATION] = orientation
        options["exif"] = exif.tobytes()
    if fmt == "MPO":  # two frames, as a camera writes it
        options.update(save_all=True, append_images=[_image()])
    img.save(out, format=fmt, **options)
    return out.getvalue()


def _is_red(pixel) -> bool:
    r, g, b = pixel[:3]
    return r > 200 and g < 60 and b < 60


class TestUntouched:
    @pytest.mark.parametrize(
        "fmt, media_type",
        [
            ("JPEG", "image/jpeg"),
            ("PNG", "image/png"),
            ("WEBP", "image/webp"),
        ],
    )
    def test_untagged_bytes_come_back_identical(self, fmt, media_type):
        data = _encode(fmt)
        assert upright(data, media_type) == (data, media_type)

    @pytest.mark.parametrize("orientation", [0, 1, 9])
    def test_orientation_outside_2_to_8_comes_back_identical(self, orientation):
        data = _encode("JPEG", orientation=orientation)
        assert upright(data, "image/jpeg") == (data, "image/jpeg")

    def test_unidentifiable_bytes_come_back_identical(self):
        assert upright(b"not-an-image", "image/heic") == (b"not-an-image", "image/heic")

    def test_other_errors_raise(self, monkeypatch):
        monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 10)  # 800 px > 2x the limit
        with pytest.raises(Image.DecompressionBombError):
            upright(_encode("JPEG", orientation=6), "image/jpeg")


class TestRotated:
    @pytest.mark.parametrize(
        "fmt, media_type",
        [
            ("JPEG", "image/jpeg"),
            ("MPO", "image/jpeg"),
            ("PNG", "image/png"),
            ("WEBP", "image/webp"),
        ],
    )
    def test_orientation_6_is_rotated_and_untagged(self, fmt, media_type):
        data = _encode(fmt, orientation=6)
        assert Image.open(BytesIO(data)).format == fmt, (
            "fixture didn't build the format"
        )

        out, out_type = upright(data, media_type)
        img = Image.open(BytesIO(out))
        assert out_type == media_type
        assert Image.MIME.get(img.format or "") == out_type, (
            "media type doesn't match the bytes"
        )
        assert img.size == (HEIGHT, WIDTH)
        assert img.getexif().get(ORIENTATION) is None
        # Orientation 6 is a quarter turn clockwise: stored top-left -> top-right.
        assert _is_red(img.getpixel((HEIGHT - 3, 3)))
        assert not _is_red(img.getpixel((3, 3)))

    def test_mpo_goes_out_as_jpeg_even_if_declared_mpo(self):
        _, out_type = upright(_encode("MPO", orientation=6), "image/mpo")
        assert out_type == "image/jpeg"


def _textured_jpeg() -> bytes:
    """A tagged JPEG with photo-like detail, built without randomness.

    A fractal and two gradients, so the encoder has edges and smooth areas to
    work on, at a size that isn't a multiple of the 16 px block.
    """
    size = (600, 404)
    channels = (
        Image.effect_mandelbrot(size, (-2.0, -1.2, 1.0, 1.2), 100),
        Image.linear_gradient("L").resize(size),
        Image.radial_gradient("L").resize(size),
    )
    exif = Image.Exif()
    exif[ORIENTATION] = 6
    out = BytesIO()
    Image.merge("RGB", channels).save(
        out, format="JPEG", quality=90, exif=exif.tobytes()
    )
    return out.getvalue()


class TestSameBytesEverywhere:
    """upright() re-encodes a tagged photo, and the bytes it sends are frozen
    (ADR-0007, *Config*). The gate ran on a Mac and the image runs on
    linux/amd64, so CI checks Linux gives the bytes the Mac gave.

    A mismatch is an image-handling change, not a fixture to refresh: compare
    the decoded pixels and decide before changing a hash. The input hash
    separates building the fixture from upright() itself.
    """

    INPUT_SHA256 = "be487126b4adad4a4e3779e9484048c8bad55f094e418dc4a605c1a0926125c1"
    OUTPUT_SHA256 = "5abf3e2f9db4da937d03e1f615e5019fa4c7281994d468eb1929f6b0ab61d550"

    def test_fixture_bytes(self):
        assert hashlib.sha256(_textured_jpeg()).hexdigest() == self.INPUT_SHA256

    def test_upright_bytes(self):
        out, out_type = upright(_textured_jpeg(), "image/jpeg")
        assert (out_type, Image.open(BytesIO(out)).size) == ("image/jpeg", (404, 600))
        assert hashlib.sha256(out).hexdigest() == self.OUTPUT_SHA256


# --- Every path goes through the helper ----------------------------------


@pytest.fixture
def sent(monkeypatch):
    """Stub the agent; record the (bytes, media_type) each call would send."""
    calls = []

    def run_sync(messages):
        content = messages[1]
        calls.append((content.data, content.media_type))
        # The run result's fields read_art reads.
        return SimpleNamespace(
            output=ArtNumberReading(art_number_raw=None, art_legible="not_visible"),
            response=SimpleNamespace(model_name="test"),
            usage=RunUsage(requests=1),
        )

    monkeypatch.setattr(
        transcribe, "get_art_agent", lambda model="": SimpleNamespace(run_sync=run_sync)
    )
    return calls


def _assert_upright(calls):
    assert len(calls) == 1
    data, media_type = calls[0]
    assert media_type == "image/jpeg"
    assert Image.open(BytesIO(data)).size == (HEIGHT, WIDTH)


@pytest.fixture
def tagged_file(tmp_path):
    path = tmp_path / "label.jpg"
    path.write_bytes(_encode("JPEG", orientation=6))
    return path


def test_cli_path_sends_upright(sent, tagged_file):
    pipeline.extract(tagged_file)
    _assert_upright(sent)


def test_web_path_sends_upright(sent, monkeypatch):
    """POST /items, with the photo store and the database stubbed; the read
    runs for real up to the stubbed agent."""
    monkeypatch.setattr("dotenv.load_dotenv", lambda *args, **kwargs: False)
    monkeypatch.setattr(routes.photos, "store_photo", lambda *args, **kwargs: None)
    monkeypatch.setattr(routes.db, "connect", lambda: nullcontext())
    monkeypatch.setattr(routes.db, "insert_item", lambda *args, **kwargs: None)
    response = TestClient(create_app()).post(
        "/items",
        files={
            "art_photo": (
                "label.jpg",
                BytesIO(_encode("JPEG", orientation=6)),
                "image/jpeg",
            ),
        },
    )
    assert response.status_code == 200
    _assert_upright(sent)


def test_harness_path_sends_upright(sent, tagged_file):
    eval_transcription.get_art_number_reading(tagged_file, model="test")
    _assert_upright(sent)


@pytest.mark.parametrize(
    "data, rotated",
    [
        (_encode("JPEG", orientation=6), True),
        (_encode("JPEG", orientation=1), False),
        (_encode("JPEG"), False),
        (_encode("PNG"), False),
    ],
    ids=["tagged 6", "tagged 1", "untagged JPEG", "untagged PNG"],
)
def test_rotated_is_true_only_when_upright_rotates(sent, data, rotated):
    read = transcribe.read_art(
        data, "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
    )
    assert read.rotated is rotated
    assert (sent[0][0] != data) is rotated
