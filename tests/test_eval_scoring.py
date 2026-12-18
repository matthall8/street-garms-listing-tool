"""The eval scoring path: the functions that produce every number we act on.

Nothing here touches the network. `eval_transcription` imports cleanly because
the agents in labels/transcribe.py are built lazily, so no API key is needed.

The negative-case tests matter most. A manifest row of NONE means "this photo
contains no ART number", and scoring it as an ordinary case used to divide by
zero. The fix omits `cer` entirely rather than setting it to None — pydantic-
evals rejects a None metric and discards the WHOLE case result, including
`exact`, which ConfidenceRates keys on. TestNegativeBranch pins that down.
"""

import argparse
import hashlib
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from typing import cast

import pytest
from PIL import ExifTags, Image
from pydantic import Field, create_model
from pydantic_ai.usage import RunUsage
from pydantic_evals import Case, Dataset
from pydantic_evals.evaluators import EvaluatorContext
from pydantic_evals.reporting import EvaluationReport, EvaluationReportAdapter
from pydantic_evals.reporting.analyses import ScalarResult, TableResult

import eval_transcription
from eval_transcription import (
    NO_ART_NUMBER,
    BaseExactCounts,
    ConfidenceRates,
    CorrectArtBase,
    CorrectArtNumber,
    PerPhotoCounts,
    levenshtein,
    load_manifest,
    normalise,
)
from labels import transcribe
from labels.photo import upright
from labels.schemas import AmbiguousCharacter, ArtLegibility, ArtNumberReading
from tests import synthetic as s


def ctx(expected, raw, legible: ArtLegibility = "clear") -> EvaluatorContext:
    """Stand-in for EvaluatorContext. evaluate() reads only these two attributes.

    A rename upstream would leave these tests green while the harness broke, so
    the end-to-end wiring is covered by `rates()` below instead.
    """
    # Deliberate test fake, not a real EvaluatorContext: keep the cast.
    return cast(
        EvaluatorContext,
        SimpleNamespace(
            expected_output=expected,
            output=ArtNumberReading(art_number_raw=raw, art_legible=legible),
        ),
    )


def score(expected, raw, legible: ArtLegibility = "clear") -> dict:
    return CorrectArtNumber().evaluate(ctx(expected, raw, legible))


def reading(spec) -> ArtNumberReading:
    """(expected, raw, legible, ambiguous_count) -> the model output it stands for."""
    _, raw, legible, ambiguous_count = spec
    return ArtNumberReading(
        art_number_raw=raw,
        art_legible=legible,
        ambiguous_characters=[
            AmbiguousCharacter(position=p + 1, reading="0", alternative="O")
            for p in range(ambiguous_count)
        ],
    )


def scalars_of(analyses) -> dict:
    """title -> value for report analyses that must all be scalars."""
    out = {}
    for a in analyses:
        assert isinstance(a, ScalarResult), f"{a.title!r} is not a scalar"
        out[a.title] = a.value
    return out


def rates(*specs) -> dict:
    """Run the real scoring path over stub readings; return {title: value}.

    Each spec is (expected, raw, legible, ambiguous_count). The task is a dict
    lookup, so this is offline and needs no API key — but it exercises the
    genuine pydantic-evals wiring that ConfidenceRates reads through.
    """
    readings, cases = {}, []
    for i, spec in enumerate(specs):
        name = f"case{i}"
        readings[name] = reading(spec)
        cases.append(Case(name=name, inputs=name, expected_output=spec[0]))

    report = Dataset(
        name="rates",
        cases=cases,
        evaluators=[CorrectArtNumber()],
        report_evaluators=[ConfidenceRates()],
    ).evaluate_sync(lambda n: readings[n])
    return scalars_of(report.analyses)


def per_photo(photos: dict, expected: dict | None = None) -> tuple[dict, dict]:
    """Run photos through the real path with --repeat; return (table, rates).

    `photos` maps a name to one spec per repeat, so each read can differ. A spec
    of None makes that read fail, as an API error would. A photo's manifest
    value comes from its first real spec, or from `expected` — needed when every
    read fails (default "ABC"). Serial, so the order reads are drawn in doesn't
    matter — only the counts are asserted.
    """
    expected = expected or {}
    repeat = len(next(iter(photos.values())))
    # A short list would surface as a failed read and a long one would be
    # silently truncated — either way a typo here would pose as a failure count.
    assert all(len(specs) == repeat for specs in photos.values())
    queues = {name: iter(specs) for name, specs in photos.items()}

    def task(name):
        spec = next(queues[name])
        if spec is None:
            raise RuntimeError("read failed")
        return reading(spec)

    cases = [
        Case(
            name=name,
            inputs=name,
            expected_output=expected.get(
                name, next((s[0] for s in specs if s is not None), "ABC")
            ),
        )
        for name, specs in photos.items()
    ]
    report = Dataset(
        name="per-photo",
        cases=cases,
        evaluators=[CorrectArtNumber()],
        report_evaluators=[ConfidenceRates(), PerPhotoCounts()],
    ).evaluate_sync(task, repeat=repeat, max_concurrency=1)

    [table] = [a for a in report.analyses if a.title == "per photo"]
    assert isinstance(table, TableResult)
    rows = {row[0]: dict(zip(table.columns, row, strict=True)) for row in table.rows}
    scalars = scalars_of(a for a in report.analyses if a.title != "per photo")
    return rows, scalars


class TestLevenshtein:
    def test_identical_is_zero(self):
        assert levenshtein("05CMSH022A", "05CMSH022A") == 0

    def test_both_empty_is_zero(self):
        assert levenshtein("", "") == 0

    @pytest.mark.parametrize("a,b", [("", "ABC"), ("ABC", "")])
    def test_against_empty_is_the_other_length(self, a, b):
        assert levenshtein(a, b) == 3

    def test_single_substitution(self):
        assert levenshtein("50184868", "50184B68") == 1

    def test_single_insertion(self):
        assert levenshtein("5018486", "50184868") == 1

    def test_counts_every_edit(self):
        assert levenshtein("ABCDEF", "ABCXYZ") == 3

    def test_is_symmetric(self):
        assert levenshtein("K1S154", "K15154") == levenshtein("K15154", "K1S154")


class TestNormalise:
    def test_strips_spaces(self):
        assert normalise("05CMSH022A 004275A") == "05CMSH022A004275A"

    def test_upcases(self):
        assert normalise("k1s154100067") == "K1S154100067"

    def test_keeps_leading_zeros(self):
        assert normalise("0126422791") == "0126422791"

    @pytest.mark.parametrize("value", [None, "", "   "])
    def test_empty_inputs_give_empty_string(self, value):
        assert normalise(value) == ""

    def test_never_returns_none(self):
        """is_negative compares against the string NONE, so this must be a str."""
        assert isinstance(normalise(None), str)


class TestPositiveBranch:
    """A manifest row carrying a real code."""

    def test_exact_match_scores_clean(self):
        result = score("6915G0424", "6915G0424")
        assert result["exact"] is True
        assert result["cer"] == 0.0
        assert result["kind"] == "positive"

    def test_mismatch_is_not_exact_and_has_positive_cer(self):
        result = score("50184868", "50184B68")
        assert result["exact"] is False
        assert result["cer"] == pytest.approx(1 / 8)

    def test_spacing_and_case_do_not_count_as_errors(self):
        result = score("05CMSH022A 004275A", "05cmsh022a004275a")
        assert result["exact"] is True
        assert result["cer"] == 0.0

    def test_no_read_at_all_is_a_full_miss(self):
        """A positive case where the model returned nothing: cer 1.0, not a crash."""
        result = score("6915G0424", None, legible="not_visible")
        assert result["exact"] is False
        assert result["cer"] == 1.0

    def test_legibility_is_carried_through(self):
        assert (
            score("6915G0424", "6915G0424", legible="partial")["legibility"]
            == "partial"
        )


class TestNegativeBranch:
    """A manifest row of NONE: the photo contains no ART number."""

    def test_no_code_returned_is_correct(self):
        result = score(NO_ART_NUMBER, None, legible="not_visible")
        assert result["exact"] is True
        assert result["kind"] == "negative"

    def test_cer_is_omitted_entirely(self):
        """The regression. A None metric makes pydantic-evals discard the whole
        case result — including `exact`, which ConfidenceRates keys on."""
        result = score(NO_ART_NUMBER, None, legible="not_visible")
        assert "cer" not in result

    def test_fabricating_a_code_is_not_exact(self):
        """The failure the negative case exists to catch."""
        result = score(NO_ART_NUMBER, "581540923")
        assert result["exact"] is False
        assert "cer" not in result

    @pytest.mark.parametrize("raw", ["?", "?????", "??  ??"])
    def test_an_all_question_mark_read_is_not_a_fabrication(self, raw):
        """ART_PROMPT rule 3 tells the model to write "?" for characters it can't
        read. On a photo with no code that is the honest answer, not an invention,
        and counting it would inflate the metric this change exists to create."""
        result = score(NO_ART_NUMBER, raw, legible="partial")
        assert result["exact"] is True

    @pytest.mark.parametrize("raw", ["?8?", "58?54", "0"])
    def test_a_partial_read_with_real_characters_is_a_fabrication(self, raw):
        """strip("?") only clears the ends, so any surviving character means the
        model claimed to read something that isn't on the label."""
        assert score(NO_ART_NUMBER, raw, legible="partial")["exact"] is False

    def test_question_marks_do_not_rescue_a_positive_case(self):
        """The leniency is scoped to negatives. Against a real expected code an
        all-? read is still a complete miss."""
        result = score("581540923", "?????")
        assert result["exact"] is False
        assert result["cer"] == 1.0

    def test_sentinel_is_case_and_space_insensitive(self):
        """normalise() runs first, so a sloppy manifest entry still registers."""
        assert score(" none ", None, legible="not_visible")["kind"] == "negative"

    def test_illegible_with_no_code_still_counts_as_correct(self):
        """Saying 'illegible' rather than 'not_visible' is a lesser error: no code
        was invented. The distinction stays visible in the legibility label."""
        result = score(NO_ART_NUMBER, None, legible="illegible")
        assert result["exact"] is True
        assert result["legibility"] == "illegible"

    def test_kind_is_a_string_not_a_bool(self):
        """Booleans returned from evaluate() become assertions and get pooled into
        the headline pass rate. `kind` must not do that."""
        assert isinstance(score(NO_ART_NUMBER, None, "not_visible")["kind"], str)


CORRECT = ("ABC", "ABC", "clear", 0)  # positive, read right
WRONG_AND_SURE = ("ABC", "XYZ", "clear", 0)  # positive, wrong, unflagged
WRONG_BUT_FLAGGED = ("ABC", "XYZ", "clear", 1)  # positive, wrong, flagged
NOT_READ = ("ABC", None, "not_visible", 0)  # positive, nothing came back
CLEAN_NEGATIVE = (NO_ART_NUMBER, None, "not_visible", 0)
FABRICATION = (NO_ART_NUMBER, "581540923", "clear", 0)


class TestConfidenceRates:
    """The whole-run rates. These reach into pydantic-evals internals, so they
    are exercised through a real report rather than a stubbed one — a library
    change here would produce wrong percentages, not an exception."""

    def test_overconfident_counts_clear_wrong_and_unflagged(self):
        assert rates(CORRECT, WRONG_AND_SURE)["overconfident"] == 50.0

    def test_flagging_removes_a_read_from_overconfident(self):
        assert rates(CORRECT, WRONG_BUT_FLAGGED)["overconfident"] == 0.0

    def test_adding_a_negative_does_not_move_overconfident(self):
        """The guarantee that keeps this comparable to pre-negative-case runs:
        the positive rates are scoped to positives, so the denominator is
        unchanged by anything in the negative half of the set."""
        without = rates(CORRECT, WRONG_AND_SURE)["overconfident"]
        with_negative = rates(CORRECT, WRONG_AND_SURE, CLEAN_NEGATIVE)["overconfident"]
        assert without == with_negative == 50.0

    def test_fabrication_is_over_negatives_only(self):
        """Two negatives, one fabricated: 50%. The three positives must not
        dilute it."""
        result = rates(CORRECT, CORRECT, CORRECT, CLEAN_NEGATIVE, FABRICATION)
        assert result["fabricated on no-code photos"] == 50.0

    def test_fabrication_declared_clear_is_tracked_separately(self):
        result = rates(CLEAN_NEGATIVE, FABRICATION)
        assert result["fabricated and declared clear"] == 50.0

    def test_a_flagged_fabrication_is_not_declared_clear(self):
        quiet = (NO_ART_NUMBER, "581540923", "partial", 0)
        result = rates(CLEAN_NEGATIVE, quiet)
        assert result["fabricated on no-code photos"] == 50.0
        assert result["fabricated and declared clear"] == 0.0

    def test_negative_rates_are_omitted_when_the_set_has_none(self):
        """A --limit run that truncates past the negatives lands here."""
        result = rates(CORRECT, WRONG_AND_SURE)
        assert "fabricated on no-code photos" not in result
        assert "fabricated and declared clear" not in result

    def test_positive_rates_are_omitted_when_the_set_is_all_negative(self):
        result = rates(CLEAN_NEGATIVE, FABRICATION)
        assert "missed" not in result
        assert "overconfident" not in result
        assert "flagged but correct" not in result

    def test_clear_but_wrong_is_omitted_when_nothing_was_clear(self):
        murky = ("ABC", "XYZ", "partial", 0)
        assert "clear but wrong" not in rates(murky)

    def test_flagged_but_correct_measures_review_queue_noise(self):
        flagged_right = ("ABC", "ABC", "clear", 1)
        assert rates(flagged_right, CORRECT)["flagged but correct"] == 50.0


class TestMissed:
    """Positive cases where the model returned no characters at all.

    Judged on the output, not the legibility label, so the two ways of declining
    count the same and an all-"?" read counts as an attempt. This separates
    "didn't find the code" from "misread it", which exact and cer conflate.
    """

    def test_a_null_read_is_missed(self):
        assert rates(CORRECT, NOT_READ)["missed"] == 50.0

    @pytest.mark.parametrize("raw", ["", "   "])
    def test_a_blank_read_is_missed(self, raw):
        assert rates(("ABC", raw, "not_visible", 0))["missed"] == 100.0

    def test_illegible_with_no_code_is_missed_too(self):
        """The label says a code is present; the output still has none."""
        assert rates(("ABC", None, "illegible", 0))["missed"] == 100.0

    @pytest.mark.parametrize("raw", ["?", "?????", "58?54"])
    def test_a_question_mark_read_is_an_attempt(self, raw):
        """The model located the code and marked what it couldn't read. That is
        a transcription failure, not a detection one."""
        assert rates(("ABC", raw, "partial", 0))["missed"] == 0.0

    def test_a_wrong_read_is_an_attempt(self):
        assert rates(WRONG_AND_SURE)["missed"] == 0.0

    def test_an_empty_clear_read_is_missed_and_overconfident(self):
        """Incoherent but allowed by the schema. It counts in both rates, which
        the README states; pinned so a change to either is deliberate."""
        result = rates(("ABC", None, "clear", 0))
        assert result["missed"] == 100.0
        assert result["overconfident"] == 100.0

    def test_a_declined_read_is_never_overconfident(self):
        """Why a model that declines most photos shows a clean overconfident
        rate: a not_visible miss sits in the denominator, never the numerator."""
        result = rates(CORRECT, NOT_READ)
        assert result["missed"] == 50.0
        assert result["overconfident"] == 0.0

    def test_negatives_do_not_move_missed(self):
        """Scoped to positives like the other rates, so adding negatives to the
        manifest cannot shift it."""
        without = rates(CORRECT, NOT_READ)["missed"]
        with_negatives = rates(CORRECT, NOT_READ, CLEAN_NEGATIVE, FABRICATION)["missed"]
        assert without == with_negatives == 50.0


class TestPerPhotoCounts:
    """The table the decision rule in ADR-0006 is read from: one row per photo,
    counts out of --repeat. Run through the real pydantic-evals repeat path,
    since grouping reads by photo depends on its source_case_name."""

    def test_counts_every_read_of_a_photo(self):
        rows, _ = per_photo({"a": [CORRECT, NOT_READ, NOT_READ]})
        assert rows["a"]["reads"] == 3
        assert rows["a"]["exact"] == 1
        assert rows["a"]["missed"] == 2

    def test_overconfident_uses_the_same_test_as_the_rate(self):
        """A wrong read with a flagged character goes to review, so it is not
        overconfident here either."""
        rows, _ = per_photo({"a": [WRONG_AND_SURE, WRONG_AND_SURE, WRONG_BUT_FLAGGED]})
        assert rows["a"]["overconfident"] == 2

    def test_a_negative_row_counts_fabricated_clear_only(self):
        rows, _ = per_photo({"n": [CLEAN_NEGATIVE, FABRICATION, FABRICATION]})
        assert rows["n"]["kind"] == "negative"
        assert rows["n"]["fabricated clear"] == 2
        assert rows["n"]["missed"] is None
        assert rows["n"]["overconfident"] is None

    def test_a_positive_row_leaves_fabrication_blank(self):
        rows, _ = per_photo({"a": [CORRECT, CORRECT]})
        assert rows["a"]["fabricated clear"] is None

    def test_a_failed_read_shows_as_fewer_reads(self):
        """The denominator the pooled rates hide: which photo lost a read."""
        rows, _ = per_photo({"a": [CORRECT, None, CORRECT], "b": [CORRECT] * 3})
        assert rows["a"]["reads"] == 2
        assert rows["b"]["reads"] == 3

    def test_a_photo_that_lost_every_read_still_gets_a_row(self):
        """Otherwise it would vanish from the win/loss tally unnoticed."""
        rows, _ = per_photo({"a": [None] * 3, "b": [CORRECT] * 3})
        assert rows["a"]["reads"] == 0
        assert rows["a"]["kind"] == "positive"
        assert rows["a"]["missed"] == 0

    def test_a_negative_that_lost_every_read_keeps_its_kind(self):
        """Kind comes from the manifest value, since there's no scored read to
        carry a label — and losing the only negative must not go unseen."""
        rows, _ = per_photo(
            {"n": [None] * 2, "a": [CORRECT] * 2}, expected={"n": NO_ART_NUMBER}
        )
        assert rows["n"]["kind"] == "negative"
        assert rows["n"]["reads"] == 0
        assert rows["n"]["fabricated clear"] == 0
        assert rows["n"]["missed"] is None

    def test_a_single_run_keys_rows_on_the_photo_name(self):
        """At --repeat 1 pydantic-evals sets no source_case_name, so the row
        falls back to the case name — which is the photo."""
        rows, _ = per_photo({"b": [CORRECT], "a": [NOT_READ]})
        assert rows["a"]["reads"] == rows["b"]["reads"] == 1
        assert rows["a"]["missed"] == 1

    def test_rows_are_sorted_by_photo(self):
        rows, _ = per_photo({"b": [CORRECT] * 2, "a": [CORRECT] * 2})
        assert list(rows) == ["a", "b"]

    def test_the_table_and_the_rates_count_the_same_reads(self):
        """Summed over photos, the table must reproduce the pooled rates. If
        the two ever disagree, the decision rule and the headline number are
        being judged on different definitions."""
        rows, scalars = per_photo(
            {
                "a": [CORRECT, NOT_READ, WRONG_AND_SURE],
                "b": [NOT_READ, None, WRONG_BUT_FLAGGED],  # a failed read, where
                "n": [CLEAN_NEGATIVE, FABRICATION, None],  # the two could drift
            }
        )
        positive_reads = sum(
            r["reads"] for r in rows.values() if r["kind"] == "positive"
        )
        negative_reads = rows["n"]["reads"]

        def pooled(column, reads):
            return 100 * sum(r[column] or 0 for r in rows.values()) / reads

        assert pooled("missed", positive_reads) == pytest.approx(scalars["missed"])
        assert pooled("overconfident", positive_reads) == pytest.approx(
            scalars["overconfident"]
        )
        assert pooled("fabricated clear", negative_reads) == pytest.approx(
            scalars["fabricated and declared clear"]
        )


def base_score(expected_base, raw, legible: ArtLegibility = "clear") -> dict:
    """CorrectArtBase over one read. Its art_base comes from the split, not
    the catalogue, so these tests need no catalogue patch or fixture."""
    return CorrectArtBase().evaluate(
        cast(
            EvaluatorContext,
            SimpleNamespace(
                metadata={"expected_art_base": expected_base},
                output=ArtNumberReading(art_number_raw=raw, art_legible=legible),
            ),
        )
    )


class TestCorrectArtBase:
    def test_the_base_read_from_a_full_line_is_correct(self):
        line = f"ART. {s.SPLIT_SI_9}/{s.SPLIT_COLOUR[:3]}"
        assert base_score(s.SPLIT_SI_9, line) == {
            "base_kind": "positive",
            "base_exact": True,
        }

    def test_a_different_base_is_wrong(self):
        assert base_score(s.SPLIT_SI_9, s.SPLIT_SI_8)["base_exact"] is False

    def test_a_failed_split_is_wrong(self):
        """No art_base comes back, which never equals an expected one."""
        marked = s.SPLIT_SI_9[:5] + "?" + s.SPLIT_SI_9[6:]
        assert base_score(s.SPLIT_SI_9, marked)["base_exact"] is False

    def test_no_read_is_wrong(self):
        assert base_score(s.SPLIT_SI_9, None, "not_visible")["base_exact"] is False

    def test_the_expected_base_is_compared_ignoring_spacing_and_case(self):
        assert (
            base_score(f" {s.SPLIT_CP_MODERN.lower()} ", s.SPLIT_CP_MODERN)[
                "base_exact"
            ]
            is True
        )

    def test_a_negative_is_correct_with_no_base(self):
        assert base_score(NO_ART_NUMBER, None, "not_visible") == {
            "base_kind": "negative",
            "base_exact": True,
        }

    def test_a_negative_with_a_base_is_wrong(self):
        assert base_score(NO_ART_NUMBER, s.SPLIT_SI_9)["base_exact"] is False

    @pytest.mark.parametrize(
        "expected,kind",
        [
            ("", "unlabelled"),
            (None, "unlabelled"),
            ("UNKNOWN", "unknown"),
            ("unknown", "unknown"),
        ],
    )
    def test_a_row_with_no_usable_base_is_left_out(self, expected, kind):
        """No base_exact, so it can't pass or fail; base_kind says why."""
        assert base_score(expected, s.SPLIT_SI_9) == {"base_kind": kind}

    def test_base_kind_is_a_string_not_a_bool(self):
        """As with `kind`: a bool would become an assertion."""
        assert isinstance(base_score(s.SPLIT_SI_9, s.SPLIT_SI_9)["base_kind"], str)


RIGHT, WRONG = s.SPLIT_SI_9, s.SPLIT_SI_8  # reads of a photo whose base is RIGHT


def base_counts(photos: dict) -> dict:
    """Run photos through the real path with --repeat; return {title: rows}.

    `photos` maps a name to (expected_art_base, garment, side, reads), one raw
    line per repeat; None makes that read fail, as an API error would. Serial,
    as in per_photo().
    """
    repeat = len(next(iter(photos.values()))[3])
    assert all(len(p[3]) == repeat for p in photos.values())
    queues = {name: iter(p[3]) for name, p in photos.items()}

    def task(name):
        raw = next(queues[name])
        if raw is None:
            raise RuntimeError("read failed")
        return ArtNumberReading(art_number_raw=raw, art_legible="clear")

    cases = [
        Case(
            name=name,
            inputs=name,
            metadata={"expected_art_base": base, "garment": garment, "side": side},
        )
        for name, (base, garment, side, _) in photos.items()
    ]
    report = Dataset(
        name="base-exact",
        cases=cases,
        evaluators=[CorrectArtBase()],
        report_evaluators=[BaseExactCounts()],
    ).evaluate_sync(task, repeat=repeat, max_concurrency=1)

    tables = {}
    for a in report.analyses:
        assert isinstance(a, TableResult)
        tables[a.title] = [dict(zip(a.columns, row, strict=True)) for row in a.rows]
    return tables


def rates_of(tables: dict) -> tuple[str, dict]:
    """(title, {rate: (n, of, %)}) of the base-exact rates table."""
    [title] = [t for t in tables if t.startswith("base-exact")]
    return title, {r[""]: (r["n"], r["of"], r["%"]) for r in tables[title]}


def photo_rows(tables: dict) -> dict:
    return {r["photo"]: r for r in tables["base per photo"]}


class TestBaseExactCounts:
    def test_two_of_three_is_correct_and_one_is_not(self):
        rows = photo_rows(
            base_counts(
                {
                    "a": (RIGHT, "g1", "back", [RIGHT, RIGHT, WRONG]),
                    "b": (RIGHT, "g2", "back", [RIGHT, WRONG, WRONG]),
                }
            )
        )
        assert (rows["a"]["correct reads"], rows["a"]["correct"]) == (2, "✔")
        assert (rows["b"]["correct reads"], rows["b"]["correct"]) == (1, "✗")

    def test_the_rule_is_printed_with_the_rates(self):
        title, _ = rates_of(base_counts({"a": (RIGHT, "g1", "back", [RIGHT] * 3)}))
        assert title == "base-exact (correct: at least 2 of 3 reads)"

    def test_a_single_read_needs_one(self):
        tables = base_counts({"a": (RIGHT, "g1", "back", [RIGHT])})
        assert rates_of(tables)[0] == "base-exact (correct: at least 1 of 1 reads)"
        assert photo_rows(tables)["a"]["correct"] == "✔"

    def test_a_lost_read_counts_against_repeat(self):
        """Two of three still needed: a failed read can't lower the bar."""
        rows = photo_rows(
            base_counts(
                {
                    "a": (RIGHT, "g1", "back", [RIGHT, RIGHT, None]),
                    "b": (RIGHT, "g2", "back", [RIGHT, WRONG, None]),
                    "c": (RIGHT, "g3", "back", [None] * 3),
                }
            )
        )
        assert (rows["a"]["reads"], rows["a"]["correct"]) == (2, "✔")
        assert (rows["b"]["reads"], rows["b"]["correct"]) == (2, "✗")
        assert (rows["c"]["reads"], rows["c"]["correct"]) == (0, "✗")

    def test_rates_are_counts_over_positives(self):
        _, rates = rates_of(
            base_counts(
                {
                    "a": (RIGHT, "g1", "back", [RIGHT, RIGHT, WRONG]),
                    "b": (RIGHT, "g2", "back", [RIGHT, WRONG, None]),
                    "n": (NO_ART_NUMBER, "g3", "front", ["", "", ""]),
                }
            )
        )
        assert rates["photos correct"] == (1, 2, 50.0)
        assert rates["reads correct"] == (3, 5, 60.0)  # scored reads only
        assert rates["negatives correct"] == (1, 1, 100.0)

    def test_a_negative_follows_the_same_rule(self):
        rows = photo_rows(
            base_counts(
                {
                    "m": (NO_ART_NUMBER, "g1", "front", ["", "", RIGHT]),
                    "n": (NO_ART_NUMBER, "g2", "front", ["", RIGHT, RIGHT]),
                }
            )
        )
        assert (rows["m"]["correct"], rows["n"]["correct"]) == ("✔", "✗")

    def test_rows_with_no_usable_base_are_counted_and_left_out(self):
        tables = base_counts(
            {
                "a": (RIGHT, "g1", "back", [RIGHT] * 3),
                "u": ("UNKNOWN", "g2", "back", [RIGHT] * 3),
                "v": ("", "g3", "back", [RIGHT] * 3),
            }
        )
        _, rates = rates_of(tables)
        assert rates["photos correct"] == (1, 1, 100.0)
        assert rates["left out: unknown"][:2] == (1, 3)
        assert rates["left out: unlabelled"][:2] == (1, 3)
        rows = photo_rows(tables)
        assert rows["u"]["kind"] == "unknown" and rows["u"]["correct"] is None

    def test_garment_sides_are_counts_only(self):
        """No verdict per side: dev has second shots of one side."""
        tables = base_counts(
            {
                "a": (RIGHT, "g1", "back", [RIGHT] * 3),
                "a_second": (RIGHT, "g1", "back", [WRONG] * 3),
                "b": (NO_ART_NUMBER, "g1", "front", [""] * 3),
                "c": ("UNKNOWN", "g2", "back", [RIGHT] * 3),
            }
        )
        sides = {(r["garment"], r["side"]): r for r in tables["garment-sides"]}
        assert sides[("g1", "back")] == {
            "garment": "g1",
            "side": "back",
            "photos": 2,
            "correct": 1,
            "left out": 0,
        }
        assert (
            sides[("g1", "front")]["photos"],
            sides[("g1", "front")]["correct"],
        ) == (1, 1)
        assert sides[("g2", "back")]["left out"] == 1


def schema_variant(**fields) -> type[ArtNumberReading]:
    """ArtNumberReading with its name and docstring, `fields` overridden: the
    schema the model would see after a description edit."""
    return create_model(
        "ArtNumberReading",
        __base__=ArtNumberReading,
        __doc__=ArtNumberReading.__doc__,
        **fields,
    )


class TestRunMetadata:
    """The header's fingerprints of what the model sees, each its own field."""

    @pytest.fixture
    def header(self, tmp_path, monkeypatch):
        manifest = tmp_path / "manifest.csv"
        manifest.write_text("id,photo\n", encoding="utf-8")
        monkeypatch.setattr(eval_transcription, "MANIFEST", manifest)
        monkeypatch.setattr(eval_transcription, "git", lambda *a: "")
        args = argparse.Namespace(model="test", limit=None, repeat=1, note="")
        return lambda: eval_transcription.run_metadata(args)

    def test_a_changed_schema_description_changes_the_schema_fingerprint(
        self, header, monkeypatch
    ):
        before = header()
        # The control: an unchanged copy keeps the fingerprint, so the edit
        # below is what moves it.
        monkeypatch.setattr(eval_transcription, "ArtNumberReading", schema_variant())
        assert header()["schema"] == before["schema"]

        monkeypatch.setattr(
            eval_transcription,
            "ArtNumberReading",
            schema_variant(
                art_number_raw=(str | None, Field(default=None, description="Changed."))
            ),
        )
        after = header()
        assert after["schema"] != before["schema"]
        assert (after["prompt"], after["user_message"]) == (
            before["prompt"],
            before["user_message"],
        )

    def test_a_changed_user_message_changes_its_fingerprint(self, header, monkeypatch):
        before = header()
        monkeypatch.setattr(eval_transcription, "ART_USER_MESSAGE", "Changed.")
        after = header()
        assert after["user_message"] != before["user_message"]
        assert (after["prompt"], after["schema"]) == (
            before["prompt"],
            before["schema"],
        )

    def test_versions_name_python_and_each_package(self, header):
        assert header()["versions"].startswith("python ")
        for package in eval_transcription.PACKAGES:
            assert f"{package} " in header()["versions"]

    def test_a_missing_package_is_recorded_not_fatal(self, monkeypatch):
        monkeypatch.setattr(eval_transcription, "PACKAGES", ("zz-not-a-package",))
        assert eval_transcription.versions().endswith("zz-not-a-package not installed")


HEADER = "id,photo,garment,side,expected_art_number,expected_art_base,note"


@pytest.fixture
def paths(tmp_path, monkeypatch):
    """The harness's paths and git, patched on the module as MANIFEST is in
    TestLoadManifest, so main() runs end to end under tmp_path."""
    # A live run loads .env; unpatched, a real key would outlive the test.
    monkeypatch.setattr("dotenv.load_dotenv", lambda *args, **kwargs: False)
    monkeypatch.setattr(eval_transcription, "EVALS", tmp_path)
    monkeypatch.setattr(eval_transcription, "MANIFEST", tmp_path / "manifest.csv")
    monkeypatch.setattr(eval_transcription, "PHOTOS", tmp_path / "photos")
    monkeypatch.setattr(eval_transcription, "RESULTS", tmp_path / "results")
    monkeypatch.setattr(
        eval_transcription, "git", lambda *a: "" if a[0] == "status" else "abc1234"
    )
    return tmp_path


def tagged_jpeg() -> bytes:
    """A synthetic JPEG with EXIF orientation 6, as a phone tags a sideways
    shot: upright() rotates it, so what is sent differs from the file."""
    exif = Image.Exif()
    exif[ExifTags.Base.Orientation] = 6
    out = BytesIO()
    Image.new("RGB", (40, 20), (255, 255, 255)).save(
        out, format="JPEG", exif=exif.tobytes()
    )
    return out.getvalue()


def no_api(monkeypatch, why="a replay must not call the model"):
    def fail(*_, **__):
        raise AssertionError(why)

    monkeypatch.setattr(eval_transcription, "get_art_number_reading", fail)


class TestPhotoRecord:
    """The photos a live run sends, hashed by manifest id into its header."""

    def run(self, paths, monkeypatch, rows, photos, *flags) -> int:
        """main() offline. `photos` maps a filename to its bytes; a name in
        `rows` but not here is a missing photo."""
        (paths / "photos").mkdir(exist_ok=True)
        for name, data in photos.items():
            (paths / "photos" / name).write_bytes(data)
        (paths / "manifest.csv").write_text(HEADER + "\n" + rows, encoding="utf-8")
        monkeypatch.setattr("sys.argv", ["eval", "--model", "test", *flags])
        return eval_transcription.main()

    @staticmethod
    def saved(paths):
        [saved] = (paths / "results").glob("*.json")
        return EvaluationReportAdapter.validate_json(saved.read_bytes())

    ROWS = f"p1,a,g1,back,,{RIGHT},\np2,b,g2,back,,{RIGHT},\n"

    def test_the_record_is_a_sha256_per_id(self, paths, monkeypatch):
        """Full hashes, so one photo can be checked with `shasum -a 256`."""
        assert self.run(paths, monkeypatch, self.ROWS, {"a": b"one", "b": b"two"}) == 0
        meta = self.saved(paths).experiment_metadata or {}
        assert meta["photo_hashes"] == {
            "p1": hashlib.sha256(b"one").hexdigest(),
            "p2": hashlib.sha256(b"two").hexdigest(),
        }
        assert len(meta["photos"]) == 12

    def test_a_changed_photo_byte_changes_the_record(self, paths, monkeypatch):
        self.run(paths, monkeypatch, self.ROWS, {"a": b"one", "b": b"two"}, "--no-save")
        cases = load_manifest()
        before = eval_transcription.photo_metadata(cases)
        (paths / "photos" / "b").write_bytes(b"twO")
        after = eval_transcription.photo_metadata(cases)
        assert after["photo_hashes"]["p1"] == before["photo_hashes"]["p1"]
        assert after["photo_hashes"]["p2"] != before["photo_hashes"]["p2"]
        assert after["photos"] != before["photos"]

    def test_a_tagged_photo_is_hashed_as_sent(self, paths, monkeypatch):
        """The hash is of upright()'s output, the bytes read_art sends,
        not of the file."""
        tagged = tagged_jpeg()
        self.run(paths, monkeypatch, self.ROWS, {"a": tagged, "b": b"two"}, "--no-save")
        hashes = eval_transcription.photo_metadata(load_manifest())["photo_hashes"]
        sent, _ = upright(tagged, "image/jpeg")
        assert hashes["p1"] == hashlib.sha256(sent).hexdigest()
        assert hashes["p1"] != hashlib.sha256(tagged).hexdigest()
        assert hashes["p2"] == hashlib.sha256(b"two").hexdigest()

    @pytest.mark.parametrize(
        "data", [tagged_jpeg(), b"one"], ids=["tagged", "untagged"]
    )
    def test_the_hash_is_of_the_bytes_the_agent_receives(
        self, tmp_path, monkeypatch, data
    ):
        """Checked against what the agent gets, not a second upright() call:
        a step added after upright() in read_art must show here too."""
        path = tmp_path / s.PHOTO
        path.write_bytes(data)
        received = []

        def run_sync(messages):
            received.append(messages[1].data)
            return SimpleNamespace(
                output=ArtNumberReading(art_number_raw=None, art_legible="not_visible"),
                response=SimpleNamespace(model_name="test"),
                usage=RunUsage(requests=1),
            )

        monkeypatch.setattr(
            transcribe,
            "get_art_agent",
            lambda model="": SimpleNamespace(run_sync=run_sync),
        )
        eval_transcription.get_art_number_reading(path, model="test")
        record = eval_transcription.photo_metadata(
            [Case(name=s.PHOTO, inputs=str(path), metadata={"id": "p1"})]
        )
        assert record["photo_hashes"] == {"p1": hashlib.sha256(received[0]).hexdigest()}

    @pytest.mark.parametrize(
        "name", [s.PHOTO, s.NEGATIVE_PHOTO, s.WEBP_PHOTO, s.PHOTO_STEM]
    )
    def test_the_read_and_the_record_use_the_same_media_type(
        self, tmp_path, monkeypatch, name
    ):
        """Else the record could hash bytes upright() made for another type."""
        path = tmp_path / name
        path.write_bytes(b"one")
        seen = {}

        def read(data, media_type, model):
            seen["read"] = media_type
            return transcribe.ArtRead(
                ArtNumberReading(art_legible="not_visible"),
                "test",
                RunUsage(requests=1),
                rotated=False,
            )

        def record(data, media_type):
            seen["record"] = media_type
            return data, media_type

        monkeypatch.setattr(eval_transcription, "read_art", read)
        monkeypatch.setattr(eval_transcription, "upright", record)
        eval_transcription.get_art_number_reading(path, model="test")
        eval_transcription.photo_metadata(
            [Case(name=name, inputs=str(path), metadata={"id": "p1"})]
        )
        assert seen["read"] == seen["record"]

    def test_a_missing_photo_is_none_and_its_read_fails(self, paths, monkeypatch):
        assert self.run(paths, monkeypatch, self.ROWS, {"a": b"one"}) == 0
        report = self.saved(paths)
        assert (report.experiment_metadata or {})["photo_hashes"]["p2"] is None
        assert [f.name for f in report.failures] == ["b"]

    def test_one_entry_per_photo_whatever_the_repeat(self, paths, monkeypatch):
        self.run(
            paths, monkeypatch, self.ROWS, {"a": b"one", "b": b"two"}, "--repeat", "3"
        )
        assert list((self.saved(paths).experiment_metadata or {})["photo_hashes"]) == [
            "p1",
            "p2",
        ]

    def test_limit_hashes_only_the_cases_run(self, paths, monkeypatch):
        self.run(
            paths, monkeypatch, self.ROWS, {"a": b"one", "b": b"two"}, "--limit", "1"
        )
        assert list((self.saved(paths).experiment_metadata or {})["photo_hashes"]) == [
            "p1"
        ]

    @pytest.mark.parametrize(
        "rows,problem",
        [
            (f"p1,a,g1,back,,{RIGHT},\n,b,g2,back,,{RIGHT},\n", "b has no id"),
            (
                f"p1,a,g1,back,,{RIGHT},\np1,b,g2,back,,{RIGHT},\n",
                "id p1 is on more than one row",
            ),
        ],
    )
    def test_a_blank_or_repeated_id_stops_before_any_read(
        self, paths, monkeypatch, capsys, rows, problem
    ):
        no_api(monkeypatch, "the run should have stopped before reading")
        assert self.run(paths, monkeypatch, rows, {"a": b"one", "b": b"two"}) == 1
        assert problem in capsys.readouterr().out
        assert not (paths / "results").exists()

    def test_a_repeated_id_past_the_limit_does_not_stop_the_run(
        self, paths, monkeypatch
    ):
        """Only the cases run are keyed, so only they must be unique."""
        rows = self.ROWS + f"p2,c,g3,back,,{RIGHT},\n"
        assert self.run(paths, monkeypatch, rows, {"a": b"one"}, "--limit", "1") == 0

    def test_the_printed_header_leaves_out_the_per_photo_record(
        self, paths, monkeypatch, capsys
    ):
        """It would fill the header; the saved report keeps it."""
        self.run(paths, monkeypatch, self.ROWS, {"a": b"one", "b": b"two"})
        out = capsys.readouterr().out
        assert "photos: " in out and "photo_hashes" not in out
        assert "photo_hashes" in (self.saved(paths).experiment_metadata or {})


class TestBaselineWarnings:
    """--baseline: the output schema, user message and photos must match, or
    the diff compares more than the one change being tested."""

    SETTINGS = {
        "max_tokens": 4096,
        "thinking": "not sent",
        "timeout": 60,
        "client_retries": 2,
        "output_retries": 1,
    }
    RUN = {
        "schema": "s1",
        "user_message": "u1",
        "versions": "v1",
        "model_settings": SETTINGS,
        "photo_hashes": {"p1": "h1", "p2": "h2"},
    }

    def warnings(self, **baseline):
        return eval_transcription.baseline_warnings(baseline, self.RUN)

    def test_a_matching_baseline_warns_nothing(self):
        assert self.warnings(**self.RUN) == []

    def test_a_different_schema_warns(self):
        [warning] = self.warnings(**{**self.RUN, "schema": "s0"})
        assert "output schema differs" in warning and "s0 -> s1" in warning

    def test_a_different_user_message_warns(self):
        [warning] = self.warnings(**{**self.RUN, "user_message": "u0"})
        assert "user message differs" in warning and "u0 -> u1" in warning

    def test_different_versions_warn(self):
        """A library upgrade can change what's sent without moving the schema."""
        [warning] = self.warnings(**{**self.RUN, "versions": "v0"})
        assert "versions line differs" in warning and "v0 -> v1" in warning

    def test_different_model_settings_warn_naming_each_change(self):
        """Not `model`: a comparison usually changes it on purpose. A setting
        is what goes with it unseen."""
        then = {**self.SETTINGS, "max_tokens": 1024, "client_retries": 0}
        [warning] = self.warnings(**{**self.RUN, "model_settings": then})
        assert warning == (
            "warning: the model settings differ from the baseline's "
            "(client_retries: 0 -> 2, max_tokens: 1024 -> 4096)"
        )

    def test_a_setting_in_one_record_only_warns(self):
        then = {k: v for k, v in self.SETTINGS.items() if k != "thinking"}
        [warning] = self.warnings(**{**self.RUN, "model_settings": then})
        assert "thinking: None -> not sent" in warning

    def test_photo_differences_are_named_by_id(self):
        warnings = self.warnings(
            **{**self.RUN, "photo_hashes": {"p1": "h0", "p3": "h3"}}
        )
        assert warnings == [
            "warning: photos changed: p1",
            "warning: photos only in the baseline: p3",
            "warning: photos only in this run: p2",
        ]

    def test_a_photo_missing_now_counts_as_changed(self):
        run = {**self.RUN, "photo_hashes": {"p1": None}}
        assert eval_transcription.baseline_warnings(
            {**self.RUN, "photo_hashes": {"p1": "h1"}}, run
        ) == ["warning: photos changed: p1"]

    def test_a_baseline_from_before_the_fields_says_not_recorded(self):
        assert self.warnings(model="m", prompt="abc") == [
            "warning: the output schema is not recorded in the baseline",
            "warning: the user message is not recorded in the baseline",
            "warning: the versions line is not recorded in the baseline",
            "warning: the model settings are not recorded in the baseline",
            "warning: the photo record is not recorded in the baseline",
        ]

    def test_main_prints_them_before_any_read(self, paths, monkeypatch, capsys):
        """End to end: a saved run, one photo byte changed, then --baseline."""
        record = TestPhotoRecord()
        record.run(paths, monkeypatch, record.ROWS, {"a": b"one", "b": b"two"})
        [baseline] = (paths / "results").glob("*.json")
        capsys.readouterr()

        def read(*_, **__):
            print("READ")
            return ArtNumberReading(art_legible="not_visible")

        monkeypatch.setattr(eval_transcription, "get_art_number_reading", read)
        record.run(
            paths,
            monkeypatch,
            record.ROWS,
            {"a": b"one", "b": b"twO"},
            "--baseline",
            str(baseline),
            "--no-save",
        )
        out = capsys.readouterr().out
        assert "warning: photos changed: p2" in out
        assert out.index("warning: photos changed") < out.index("READ")
        assert "output schema" not in out and "user message" not in out
        assert "versions line" not in out and "model settings" not in out


class TestCallRecord:
    """A live run's calls: usage per read on its case, totals and the
    reported model name in the header, and the settings sent."""

    def run(self, paths, monkeypatch, *flags):
        record = TestPhotoRecord()
        assert record.run(paths, monkeypatch, record.ROWS, {"a": b"one"}, *flags) == 0
        return record.saved(paths)

    def test_each_read_records_its_usage(self, paths, monkeypatch):
        """At the default 4 workers too: the task runs in a worker thread."""
        report = self.run(paths, monkeypatch, "--repeat", "2")
        assert [r.metrics["requests"] for r in report.cases] == [1, 1]
        assert all(r.metrics["input_tokens"] > 0 for r in report.cases)
        assert [r.attributes["reported_model"] for r in report.cases] == [
            "test",
            "test",
        ]

    def test_the_header_totals_the_reads(self, paths, monkeypatch):
        report = self.run(paths, monkeypatch, "--repeat", "3")
        usage = (report.experiment_metadata or {})["usage"]
        assert list(usage) == list(eval_transcription.USAGE_FIELDS)
        for field in usage:
            assert usage[field] == sum(r.metrics.get(field, 0) for r in report.cases)
        assert usage["requests"] == 3

    def test_a_failed_read_records_no_call(self, paths, monkeypatch):
        """Photo b is missing, so its read fails before any call."""
        report = self.run(paths, monkeypatch)
        assert [f.name for f in report.failures] == ["b"]
        assert (report.experiment_metadata or {})["usage"]["requests"] == 1

    def test_the_header_names_the_model_the_api_reported(self, paths, monkeypatch):
        meta = self.run(paths, monkeypatch).experiment_metadata or {}
        assert (meta["model"], meta["reported_model"]) == ("test", "test")

    def test_two_reported_names_are_both_listed(self):
        cases = [
            SimpleNamespace(attributes={"reported_model": m}, metrics={})
            for m in ("m-2", "m-1", "m-2")
        ]
        report = cast(EvaluationReport, SimpleNamespace(cases=cases))
        assert eval_transcription.call_metadata(report)["reported_model"] == "m-1, m-2"

    def test_no_successful_read_reports_no_name(self):
        report = cast(EvaluationReport, SimpleNamespace(cases=[]))
        assert eval_transcription.call_metadata(report) == {
            "reported_model": None,
            "usage": dict.fromkeys(eval_transcription.USAGE_FIELDS, 0),
        }

    def test_the_header_records_the_settings_sent(self, paths, monkeypatch):
        meta = self.run(paths, monkeypatch).experiment_metadata or {}
        assert meta["model_settings"] == transcribe.SETTINGS_RECORD
        assert {
            "client_retries",
            "output_retries",
            "thinking",
            "effort",
            "max_tokens",
            "timeout",
        } <= set(meta["model_settings"])

    def test_the_printed_header_shows_them(self, paths, monkeypatch, capsys):
        self.run(paths, monkeypatch)
        out = capsys.readouterr().out
        for field in ("model_settings", "reported_model", "usage", "requests"):
            assert field in out


class TestReplay:
    """--replay end to end: a saved report's reads, rescored by main() with
    no API call."""

    @pytest.fixture
    def harness(self, paths, monkeypatch):
        no_api(monkeypatch)
        return paths

    def source(self, tmp_path, reads: dict, **metadata) -> Path:
        """Save a report as a live run would. `reads` maps a filename to one
        raw line per repeat; None makes that read fail. `metadata` adds header
        fields; without it the header predates user_message and schema."""
        repeat = len(next(iter(reads.values())))
        queues = {name: iter(lines) for name, lines in reads.items()}

        def task(path):
            raw = next(queues[path.name])
            if raw is None:
                raise RuntimeError("read failed")
            return ArtNumberReading(art_number_raw=raw, art_legible="clear")

        report = Dataset(
            name="source",
            cases=[Case(name=n, inputs=tmp_path / n) for n in reads],
        ).evaluate_sync(
            task,
            repeat=repeat,
            max_concurrency=1,
            metadata={
                "model": "source:model",
                "prompt": "abc",
                "repeat": repeat,
                **metadata,
            },
        )
        path = tmp_path / "source.json"
        path.write_bytes(EvaluationReportAdapter.dump_json(report))
        return path

    def replay(self, tmp_path, monkeypatch, source, rows, *flags):
        (tmp_path / "manifest.csv").write_text(HEADER + "\n" + rows, encoding="utf-8")
        monkeypatch.setattr("sys.argv", ["eval", "--replay", str(source), *flags])
        assert eval_transcription.main() == 0
        [saved] = (tmp_path / "results").glob("*.json")
        return EvaluationReportAdapter.validate_json(saved.read_bytes()), saved

    def test_a_saved_live_run_replays_to_the_same_base_exact_results(
        self, paths, monkeypatch
    ):
        """The JSON round trip: a live run's report is saved, its outputs
        reload as plain dicts, and the replay rebuilds them into readings.
        The offline model returns no read, so the positive is wrong and the
        negative right."""
        (paths / "photos").mkdir()
        for photo in ("a", "n"):
            (paths / "photos" / photo).write_bytes(b"not an image")
        (paths / "manifest.csv").write_text(
            f"{HEADER}\np1,a,g1,back,,{RIGHT},\n"
            f"p2,n,g1,front,{NO_ART_NUMBER},{NO_ART_NUMBER},\n",
            encoding="utf-8",
        )

        def analyses(report):
            return {
                a.title: a.rows
                for a in report.analyses
                if isinstance(a, TableResult) and a.title != "garment-sides"
            }

        monkeypatch.setattr("sys.argv", ["eval", "--model", "test", "--repeat", "3"])
        assert eval_transcription.main() == 0
        [live_file] = (paths / "results").glob("*.json")
        live = EvaluationReportAdapter.validate_json(live_file.read_bytes())

        no_api(monkeypatch)
        monkeypatch.setattr("sys.argv", ["eval", "--replay", str(live_file)])
        assert eval_transcription.main() == 0
        [replay_file] = (paths / "results").glob("*-replay.json")
        replay = EvaluationReportAdapter.validate_json(replay_file.read_bytes())

        assert analyses(replay) == analyses(live)
        rows = {r[0]: r for r in analyses(replay)["base per photo"]}
        assert (rows["a"][-1], rows["n"][-1]) == ("✗", "✔")

    def test_saved_reads_are_scored_against_todays_manifest(self, harness, monkeypatch):
        source = self.source(harness, {"a": [RIGHT, RIGHT, WRONG]})
        report, _ = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n"
        )
        [table] = [a for a in report.analyses if a.title == "base per photo"]
        assert isinstance(table, TableResult)
        [row] = table.rows
        assert dict(zip(table.columns, row, strict=True))["correct"] == "✔"

    def test_it_records_the_source_and_the_scoring_commit(self, harness, monkeypatch):
        source = self.source(harness, {"a": [RIGHT] * 3})
        report, saved = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n", "--note", "check"
        )
        meta = report.experiment_metadata or {}
        assert meta["replay_of"] == "source.json"
        assert (meta["model"], meta["prompt"], meta["repeat"]) == (
            "source:model",
            "abc",
            3,
        )
        assert (meta["commit"], meta["dirty"], meta["note"]) == (
            "abc1234",
            False,
            "check",
        )
        assert saved.name.endswith("-source_model-replay.json")

    def test_it_copies_what_the_model_saw_from_the_source(self, harness, monkeypatch):
        """The reads came from the source's user message, schema and photos,
        not today's."""
        source = self.source(
            harness,
            {"a": [RIGHT]},
            user_message="def",
            schema="ghi",
            photos="jkl",
            photo_hashes={"p1": "mno"},
        )
        report, _ = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n"
        )
        meta = report.experiment_metadata or {}
        assert (
            meta["user_message"],
            meta["schema"],
            meta["photos"],
            meta["photo_hashes"],
        ) == ("def", "ghi", "jkl", {"p1": "mno"})

    def test_it_copies_the_sources_versions(self, harness, monkeypatch):
        """The libraries that made the reads, so --baseline against a replay
        compares them; the scoring run's are pinned by its commit."""
        source = self.source(harness, {"a": [RIGHT]}, versions="old")
        report, _ = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n"
        )
        assert (report.experiment_metadata or {})["versions"] == "old"

    def test_a_source_from_before_the_fields_records_none(self, harness, monkeypatch):
        """Not today's values: those would claim the reads saw them."""
        source = self.source(harness, {"a": [RIGHT]})
        report, _ = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n"
        )
        meta = report.experiment_metadata or {}
        assert (
            meta["user_message"],
            meta["schema"],
            meta["photos"],
            meta["photo_hashes"],
            meta["versions"],
        ) == (None, None, None, None, None)
        assert (meta["model_settings"], meta["reported_model"], meta["usage"]) == (
            None,
            None,
            None,
        )

    def test_it_copies_the_sources_calls(self, harness, monkeypatch):
        """The settings, model name and usage of the calls that made the reads.
        A replay makes no call, so it records none of its own."""
        usage = {"requests": 3, "input_tokens": 30}
        source = self.source(
            harness,
            {"a": [RIGHT]},
            model_settings={"max_tokens": 1},
            reported_model="m-1",
            usage=usage,
        )
        report, _ = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n"
        )
        meta = report.experiment_metadata or {}
        assert (meta["model_settings"], meta["reported_model"], meta["usage"]) == (
            {"max_tokens": 1},
            "m-1",
            usage,
        )

    def test_a_failed_source_read_fails_again(self, harness, monkeypatch):
        """The photo keeps its --repeat runs, so the lost read still counts against it."""
        source = self.source(harness, {"a": [RIGHT, None, None], "b": [None] * 3})
        report, _ = self.replay(
            harness,
            monkeypatch,
            source,
            f"p1,a,g1,back,,{RIGHT},\np2,b,g2,back,,{RIGHT},\n",
        )
        assert (len(report.cases), len(report.failures)) == (1, 5)

    def test_photos_on_one_side_only_are_named_and_not_scored(
        self, harness, monkeypatch, capsys
    ):
        source = self.source(harness, {"a": [RIGHT], "gone": [RIGHT]})
        report, _ = self.replay(
            harness,
            monkeypatch,
            source,
            f"p1,a,g1,back,,{RIGHT},\np2,new,g2,back,,{RIGHT},\n",
        )
        assert [c.name for c in report.cases] == ["a"]
        out = capsys.readouterr().out
        assert "not scored: gone" in out and "not scored: new" in out

    def test_a_dirty_tree_warns(self, harness, monkeypatch, capsys):
        monkeypatch.setattr(
            eval_transcription,
            "git",
            lambda *a: " M x.py" if a[0] == "status" else "abc1234",
        )
        source = self.source(harness, {"a": [RIGHT]})
        report, _ = self.replay(
            harness, monkeypatch, source, f"p1,a,g1,back,,{RIGHT},\n"
        )
        assert (report.experiment_metadata or {})["dirty"] is True
        assert "warning: uncommitted changes" in capsys.readouterr().out

    @pytest.mark.parametrize(
        "flags",
        [
            ["--no-save"],
            ["--model", "test"],
            ["--repeat", "3"],
            ["--limit", "1"],
            ["--baseline", "x.json"],
        ],
    )
    def test_flags_it_sets_itself_are_rejected(self, monkeypatch, flags):
        monkeypatch.setattr("sys.argv", ["eval", "--replay", "x.json", *flags])
        with pytest.raises(SystemExit) as exc:
            eval_transcription.main()
        assert exc.value.code == 2


class TestBaseOnlyRow:
    """A row with expected_art_base but no legacy value. The legacy metrics
    must pass over it, not crash or count it."""

    def test_correct_art_number_returns_nothing(self):
        assert score(None, "ABC") == {}

    def test_per_photo_and_the_rates_leave_it_out(self):
        rows, scalars = per_photo(
            {"a": [CORRECT, NOT_READ], "b": [WRONG_AND_SURE] * 2}, expected={"b": None}
        )
        _, without = per_photo({"a": [CORRECT, NOT_READ]})
        assert list(rows) == ["a"]
        assert scalars == without


class TestLoadManifest:
    """The loader is the only thing keeping a blank row away from the evaluator.

    MANIFEST is patched on the module, which is where load_manifest looks it up
    at call time — the same rule as the transcribe patch target in CLAUDE.md.
    """

    def write(
        self, tmp_path, monkeypatch, body, header="photo,expected_art_number,note"
    ):
        manifest = tmp_path / "manifest.csv"
        manifest.write_text(header + "\n" + body, encoding="utf-8")
        monkeypatch.setattr(eval_transcription, "MANIFEST", manifest)

    def test_blank_expected_is_skipped(self, tmp_path, monkeypatch):
        self.write(tmp_path, monkeypatch, "a.jpg,123456789,\nb.jpg,,not labelled yet\n")
        assert [c.name for c in load_manifest()] == ["a.jpg"]

    def test_blank_expected_warns_once_per_dropped_row(
        self, tmp_path, monkeypatch, capsys
    ):
        """Silence here is how a photo vanishes from the eval unnoticed."""
        self.write(tmp_path, monkeypatch, "a.jpg,,\nb.jpg,,\nc.jpg,123456789,\n")
        load_manifest()
        out = capsys.readouterr().out
        assert out.count("skipping") == 2
        assert "a.jpg" in out and "b.jpg" in out

    def test_the_warning_names_the_sentinel(self, tmp_path, monkeypatch, capsys):
        self.write(tmp_path, monkeypatch, "a.jpg,,\n")
        load_manifest()
        assert NO_ART_NUMBER in capsys.readouterr().out

    def test_sentinel_rows_are_kept(self, tmp_path, monkeypatch):
        """The distinction the blank guard exists to protect."""
        self.write(tmp_path, monkeypatch, f"a.jpg,{NO_ART_NUMBER},\nb.jpg,,\n")
        cases = load_manifest()
        assert [c.name for c in cases] == ["a.jpg"]
        assert cases[0].expected_output == NO_ART_NUMBER

    def test_rows_without_a_photo_are_skipped_silently(self, tmp_path, monkeypatch):
        self.write(tmp_path, monkeypatch, ",123456789,\na.jpg,123456789,\n")
        assert [c.name for c in load_manifest()] == ["a.jpg"]

    def test_note_is_carried_into_case_metadata(self, tmp_path, monkeypatch):
        self.write(tmp_path, monkeypatch, "a.jpg,123456789,faded garment dyed\n")
        metadata = load_manifest()[0].metadata
        assert metadata is not None
        assert metadata["note"] == "faded garment dyed"

    def test_unknown_in_the_legacy_column_is_skipped_with_a_warning(
        self, tmp_path, monkeypatch, capsys
    ):
        """UNKNOWN belongs to the run 0 columns. Scored here, it would be a
        code no read can match."""
        self.write(tmp_path, monkeypatch, "a,UNKNOWN,\nb,123456789,\n")
        assert [c.name for c in load_manifest()] == ["b"]
        assert "skipping a" in capsys.readouterr().out

    def test_expected_art_line_changes_no_case(self, tmp_path, monkeypatch):
        """`expected_art_line`, filled or blank, leaves the cases as they were."""
        legacy = "a,123456789,faded\nb,NONE,\nc,,\n"
        self.write(tmp_path, monkeypatch, legacy)
        before = [(c.name, c.expected_output, c.metadata) for c in load_manifest()]
        self.write(
            tmp_path,
            monkeypatch,
            'a,123456789,"ART. 123456789",faded\nb,NONE,NONE,\nc,,,\n',
            header="photo,expected_art_number,expected_art_line,note",
        )
        assert [
            (c.name, c.expected_output, c.metadata) for c in load_manifest()
        ] == before

    def test_id_changes_only_its_own_metadata(self, tmp_path, monkeypatch):
        """`id` keys the photo record; nothing scored reads it."""

        def view():
            cases = load_manifest()
            ids = [(c.metadata or {}).pop("id") for c in cases]
            return ids, [(c.name, c.expected_output, c.metadata) for c in cases]

        legacy = "a,123456789,faded\nb,NONE,\nc,,\n"
        self.write(tmp_path, monkeypatch, legacy)
        ids_before, before = view()
        self.write(
            tmp_path,
            monkeypatch,
            "p1,a,123456789,faded\np2,b,NONE,\np3,c,,\n",
            header="id,photo,expected_art_number,note",
        )
        ids_after, after = view()
        assert (ids_before, ids_after) == (["", ""], ["p1", "p2"])
        assert after == before

    def test_scored_columns_keep_every_old_case(self, tmp_path, monkeypatch):
        """Adding the base-exact columns can't move the legacy metrics against
        a baseline: every old case stays, with the same expected value and note."""

        def legacy_view():
            return [
                (c.name, c.expected_output, (c.metadata or {})["note"])
                for c in load_manifest()
            ]

        self.write(tmp_path, monkeypatch, f"a,{s.EXPECTED_CODE},faded\nb,NONE,\nc,,\n")
        before = legacy_view()
        self.write(
            tmp_path,
            monkeypatch,
            f"p1,a,g1,back,{s.EXPECTED_CODE},,UNKNOWN,faded\n"
            "p2,b,g1,front,NONE,NONE,NONE,\n"
            "p3,c,g2,back,,,,\n",
            header="id,photo,garment,side,expected_art_number,expected_art_line,expected_art_base,note",
        )
        assert legacy_view() == before

    FULL = "id,photo,garment,side,expected_art_number,expected_art_base,note"

    def test_a_base_only_row_is_a_case_with_no_legacy_value(
        self, tmp_path, monkeypatch
    ):
        self.write(
            tmp_path,
            monkeypatch,
            f"p1,a,g1,back,,{s.EXPECTED_CODE},\n",
            header=self.FULL,
        )
        [case] = load_manifest()
        assert case.expected_output is None
        assert case.metadata == {
            "id": "p1",
            "note": "",
            "garment": "g1",
            "side": "back",
            "expected_art_base": s.EXPECTED_CODE,
        }

    def test_legacy_unknown_beside_a_base_warns_and_keeps_the_row(
        self, tmp_path, monkeypatch, capsys
    ):
        self.write(
            tmp_path,
            monkeypatch,
            f"p1,a,g1,back,UNKNOWN,{s.EXPECTED_CODE},\n",
            header=self.FULL,
        )
        [case] = load_manifest()
        assert case.expected_output is None
        out = capsys.readouterr().out
        assert "UNKNOWN" in out and "skipping" not in out

    @pytest.mark.parametrize(
        "legacy,base", [("", ""), ("", "UNKNOWN"), ("UNKNOWN", "")]
    )
    def test_a_row_with_neither_value_is_skipped_with_one_line(
        self, tmp_path, monkeypatch, capsys, legacy, base
    ):
        self.write(
            tmp_path, monkeypatch, f"p1,a,g1,back,{legacy},{base},\n", header=self.FULL
        )
        assert load_manifest() == []
        out = capsys.readouterr().out
        assert out.count("\n") == 1 and "skipping a" in out


class TestSentinelSafety:
    def test_no_real_art_number_decodes_as_the_sentinel(self):
        """NONE must be unreachable as a genuine code, or a real row would be
        silently scored as a negative."""
        from labels.art_number import parse

        assert parse(NO_ART_NUMBER).format is None

    def test_a_real_code_is_never_treated_as_negative(self):
        assert score("581540923", "581540923")["kind"] == "positive"
