"""The module boundaries CLAUDE.md describes under *Flow*, checked statically.

Imports are read with ast rather than by importing anything, so a violation
can't hide behind a lazy import inside a function, and nothing here needs an
API key. tests/ is left out on purpose: the route tests import `app`.
"""

import ast
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SOURCES = sorted(
    [*(ROOT / "labels").rglob("*.py"), *(ROOT / "app").rglob("*.py"), ROOT / "main.py"]
)

# Each external client, and the one module allowed to import it (ADR-0008, D8).
MODEL_CLIENTS = (
    "pydantic_ai",
    "anthropic",
    "openai",
    "httpx",
    "requests",
    "urllib.request",
    "urllib3",
    "http.client",
    "aiohttp",
)
API_CLIENTS = {
    **dict.fromkeys(MODEL_CLIENTS, "labels/transcribe.py"),
    "psycopg": "app/db.py",
    "google.cloud.sql": "app/db.py",
    "google.cloud.storage": "app/photos.py",
    "google.auth": "app/sheet.py",
}


def _module(path: Path) -> str:
    """labels/catalogue.py -> labels.catalogue, app/__init__.py -> app."""
    parts = path.relative_to(ROOT).with_suffix("").parts
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


def _imports(path: Path) -> list[tuple[int, str]]:
    """(line, module) for every import anywhere in the file.

    `from a import b` yields both a and a.b, since b may be a submodule.
    Relative imports are resolved against the file's package.
    """
    package = (
        _module(path)
        if path.name == "__init__.py"
        else _module(path).rpartition(".")[0]
    )
    found = []
    for node in ast.walk(ast.parse(path.read_text(), filename=str(path))):
        if isinstance(node, ast.Import):
            found += [(node.lineno, alias.name) for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            base = node.module or ""
            if node.level:
                anchor = (
                    package.rsplit(".", node.level - 1)[0]
                    if node.level > 1
                    else package
                )
                base = f"{anchor}.{base}" if base else anchor
            found.append((node.lineno, base))
            found += [(node.lineno, f"{base}.{alias.name}") for alias in node.names]
    return found


def _within(name: str, package: str) -> bool:
    return name == package or name.startswith(package + ".")


def _violations(paths, forbidden) -> list[str]:
    return [
        f"{path.relative_to(ROOT)}:{line} imports {name}"
        for path in paths
        for line, name in _imports(path)
        if forbidden(name)
    ]


def _source(relative: str) -> Path:
    path = ROOT / relative
    assert path.exists(), f"{relative} is gone: update tests/test_boundaries.py"
    return path


class TestImportGraph:
    def test_sources_found(self):
        assert _source("labels/transcribe.py") in SOURCES
        assert _source("main.py") in SOURCES
        assert any(path.parent.name == "app" for path in SOURCES)

    @pytest.mark.parametrize("client, owner", sorted(API_CLIENTS.items()))
    def test_each_client_is_imported_only_by_its_module(self, client, owner):
        # ROOT / owner, not _source(owner): an owner may not exist yet, and
        # until it does nothing may import its client.
        others = [p for p in SOURCES if p != ROOT / owner]
        bad = _violations(others, lambda name: _within(name, client))
        assert not bad, (
            f"ADR-0008, D8: {owner} is the only importer of {client}.\n"
            + "\n".join(bad)
        )

    def test_schemas_imports_nothing_of_ours(self):
        bad = _violations(
            [_source("labels/schemas.py")], lambda name: _within(name, "labels")
        )
        assert not bad, (
            "CLAUDE.md, Flow: schemas.py is shared vocabulary and imports "
            "nothing of ours.\n" + "\n".join(bad)
        )

    @pytest.mark.parametrize(
        "importer, imported",
        [("art_number", "catalogue"), ("catalogue", "art_number")],
    )
    def test_decoder_and_catalogue_stay_apart(self, importer, imported):
        bad = _violations(
            [_source(f"labels/{importer}.py")],
            lambda name: _within(name, f"labels.{imported}"),
        )
        assert not bad, (
            "CLAUDE.md, Flow: art_number.py and catalogue.py don't know about "
            "each other; pipeline.py is where they meet.\n" + "\n".join(bad)
        )

    def test_nothing_imports_app_or_main(self):
        bad = [
            v
            for top in ("app", "main")
            for v in _violations(
                # app/ importing its own submodules is not a violation.
                [p for p in SOURCES if not _within(_module(p), top)],
                lambda name, top=top: _within(name, top),
            )
        ]
        assert not bad, (
            "CLAUDE.md, Flow: nothing imports app/ or main.py.\n" + "\n".join(bad)
        )


def _agent_calls(path: Path) -> list[ast.Call]:
    """Every Agent(...) or <module>.Agent(...) call in the file."""
    return [
        node
        for node in ast.walk(ast.parse(path.read_text(), filename=str(path)))
        if isinstance(node, ast.Call)
        and (
            (isinstance(node.func, ast.Name) and node.func.id == "Agent")
            or (isinstance(node.func, ast.Attribute) and node.func.attr == "Agent")
        )
    ]


class TestSharedTimeout:
    """CLAUDE.md, Engineering constraints: all model calls use the shared 60s
    timeout. Read from source, not by building the agents, so CI needs no key."""

    def test_model_settings_timeout_is_60(self):
        from labels.transcribe import MODEL_SETTINGS

        assert MODEL_SETTINGS.get("timeout") == 60, (
            "CLAUDE.md, Engineering constraints: all model calls use the shared "
            f"60s timeout, but MODEL_SETTINGS is {MODEL_SETTINGS!r}."
        )

    def test_every_agent_passes_model_settings(self):
        path = _source("labels/transcribe.py")
        calls = _agent_calls(path)
        assert calls, (
            "no Agent(...) call found in labels/transcribe.py: update this test"
        )
        bad = [
            f"labels/transcribe.py:{call.lineno} Agent(...) without model_settings=MODEL_SETTINGS"
            for call in calls
            if not any(
                kw.arg == "model_settings"
                and isinstance(kw.value, ast.Name)
                and kw.value.id == "MODEL_SETTINGS"
                for kw in call.keywords
            )
        ]
        assert not bad, (
            "CLAUDE.md, Engineering constraints: all model calls use the shared "
            "60s timeout (MODEL_SETTINGS).\n" + "\n".join(bad)
        )


class TestExplicitRetries:
    """CLAUDE.md, Engineering constraints: the client's retries and the
    agent's output retries are set explicitly, not left to library defaults.
    Read from source, as TestSharedTimeout is; tests/test_transcribe.py,
    TestRetries, shows the values take effect."""

    def test_every_agent_sets_its_output_retries(self):
        path = _source("labels/transcribe.py")
        calls = _agent_calls(path)
        assert calls, (
            "no Agent(...) call found in labels/transcribe.py: update this test"
        )
        bad = [
            f"labels/transcribe.py:{call.lineno} Agent(...) without retries={{'output': OUTPUT_RETRIES}}"
            for call in calls
            if not any(
                kw.arg == "retries"
                and isinstance(kw.value, ast.Dict)
                and any(
                    isinstance(k, ast.Constant)
                    and k.value == "output"
                    and isinstance(v, ast.Name)
                    and v.id == "OUTPUT_RETRIES"
                    for k, v in zip(kw.value.keys, kw.value.values, strict=True)
                )
                for kw in call.keywords
            )
        ]
        assert not bad, (
            "CLAUDE.md, Engineering constraints: set the agent's output retries "
            "explicitly.\n" + "\n".join(bad)
        )

    def test_the_client_retries_are_set(self):
        tree = ast.parse(_source("labels/transcribe.py").read_text())
        assigned = [
            node
            for node in ast.walk(tree)
            if isinstance(node, ast.Assign)
            and any(
                isinstance(t, ast.Attribute) and t.attr == "max_retries"
                for t in node.targets
            )
            and isinstance(node.value, ast.Name)
            and node.value.id == "CLIENT_RETRIES"
        ]
        assert assigned, (
            "CLAUDE.md, Engineering constraints: set the Anthropic client's "
            "retries explicitly (`.max_retries = CLIENT_RETRIES`)."
        )

    def test_the_retries_are_counts(self):
        from labels.transcribe import CLIENT_RETRIES, OUTPUT_RETRIES

        assert isinstance(CLIENT_RETRIES, int) and CLIENT_RETRIES >= 0
        assert isinstance(OUTPUT_RETRIES, int) and OUTPUT_RETRIES >= 0
