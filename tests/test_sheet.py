"""app/sheet.py, with the credentials and the session mocked. That no
credentials are built at import is checked in tests/test_db.py, with the
other clients."""

import re
from types import SimpleNamespace
from unittest import mock

import pytest
import requests

from app import sheet
from tests import synthetic as s

SHEET_ID = "zz-sheet-id"
TAB_ID = 12345
LEADING_ZERO = "0" + s.SPLIT_SI_9


def _response(status: int) -> requests.Response:
    """A real Response, so raise_for_status() runs rather than a mock of it."""
    response = requests.Response()
    response.status_code = status
    response.url = "https://sheets.invalid/"
    return response


@pytest.fixture
def session(monkeypatch):
    monkeypatch.setenv("SHEET_ID", SHEET_ID)
    monkeypatch.setenv("SHEET_TAB_ID", str(TAB_ID))
    sheet._session.cache_clear()
    credentials = mock.sentinel.credentials
    with (
        mock.patch.object(
            sheet.google.auth, "default", return_value=(credentials, None)
        ) as default,
        mock.patch.object(sheet, "AuthorizedSession") as cls,
    ):
        cls.return_value.post.return_value = _response(200)
        yield SimpleNamespace(default=default, cls=cls, post=cls.return_value.post)
    sheet._session.cache_clear()


def test_append_sends_one_appendcells_on_the_tab(session):
    sheet.add_to_sheet(LEADING_ZERO)

    session.post.assert_called_once()
    (url,), kwargs = session.post.call_args
    assert (
        url == f"https://sheets.googleapis.com/v4/spreadsheets/{SHEET_ID}:batchUpdate"
    )
    assert kwargs == {
        "json": {
            "requests": [
                {
                    "appendCells": {
                        "sheetId": TAB_ID,
                        "rows": [
                            {
                                "values": [
                                    {},
                                    {"userEnteredValue": {"stringValue": LEADING_ZERO}},
                                    {
                                        "userEnteredValue": {
                                            "formulaValue": sheet.FORMULA_C
                                        }
                                    },
                                    {
                                        "userEnteredValue": {
                                            "formulaValue": sheet.FORMULA_D
                                        }
                                    },
                                    {
                                        "userEnteredValue": {
                                            "formulaValue": sheet.FORMULA_E
                                        }
                                    },
                                ]
                            }
                        ],
                        "fields": "userEnteredValue",
                    }
                }
            ]
        },
        "timeout": sheet.APPEND_TIMEOUT_S,
    }


def test_the_value_goes_as_a_string_with_its_leading_zero(session):
    sheet.add_to_sheet(LEADING_ZERO)

    cells = session.post.call_args.kwargs["json"]["requests"][0]["appendCells"]["rows"][
        0
    ]["values"]
    assert cells[0] == {}, "column A is left for staff"
    value = cells[1]["userEnteredValue"]
    assert list(value) == ["stringValue"]
    assert value["stringValue"] == LEADING_ZERO
    assert value["stringValue"].startswith("0")


FORMULAS = [sheet.FORMULA_C, sheet.FORMULA_D, sheet.FORMULA_E]


def _cells(session) -> list[dict]:
    return session.post.call_args.kwargs["json"]["requests"][0]["appendCells"]["rows"][
        0
    ]["values"]


def test_columns_c_to_e_get_the_formulas_as_formulas(session):
    sheet.add_to_sheet(LEADING_ZERO)

    cells = _cells(session)
    assert len(cells) == 5, "A empty, B the value, C to E the formulas"
    assert [cell["userEnteredValue"] for cell in cells[2:]] == [
        {"formulaValue": formula} for formula in FORMULAS
    ]


def test_the_formulas_never_carry_the_value(session):
    """They read B from the Sheet, so a value is never turned into formula
    text: B stays raw text (ADR-0008, D7)."""
    sheet.add_to_sheet(LEADING_ZERO)
    first = _cells(session)[2:]
    sheet.add_to_sheet(s.SPLIT_SI_9)
    second = _cells(session)[2:]

    assert first == second
    for cell in first:
        assert LEADING_ZERO not in cell["userEnteredValue"]["formulaValue"]


@pytest.mark.parametrize("formula", FORMULAS, ids=["C", "D", "E"])
def test_each_formula_reads_its_own_row_and_names_no_fixed_row(formula):
    """appendCells picks the row, so a formula can't name one: it finds its
    own with ROW(). A cell reference with a row number, such as $B2, would
    point every appended row at that one row."""
    assert formula.startswith('=LET(art, INDIRECT("B"&ROW()), ')
    assert re.search(r"\$?[A-Z]{1,2}\$?\d+", formula) is None


@pytest.mark.parametrize("formula", FORMULAS, ids=["C", "D", "E"])
def test_each_formula_closes_every_bracket_it_opens(formula):
    depth = 0
    for char in formula:
        depth += (char == "(") - (char == ")")
        assert depth >= 0, "a bracket closes before it opens"
    assert depth == 0


def test_the_session_has_the_sheets_scope_and_never_refreshes_and_resends(session):
    sheet.add_to_sheet(LEADING_ZERO)

    session.default.assert_called_once_with(
        scopes=["https://www.googleapis.com/auth/spreadsheets"]
    )
    session.cls.assert_called_once_with(
        mock.sentinel.credentials, max_refresh_attempts=0
    )


def test_the_session_is_built_once(session):
    sheet.add_to_sheet(LEADING_ZERO)
    sheet.add_to_sheet(LEADING_ZERO)

    session.default.assert_called_once()
    session.cls.assert_called_once()
    assert session.post.call_count == 2


@pytest.mark.parametrize("status", [400, 401, 403, 404, 429, 500, 503])
def test_a_non_2xx_response_raises(session, status):
    session.post.return_value = _response(status)

    with pytest.raises(requests.HTTPError):
        sheet.add_to_sheet(LEADING_ZERO)


def test_an_exception_from_the_session_raises(session):
    session.post.side_effect = requests.Timeout()

    with pytest.raises(requests.Timeout):
        sheet.add_to_sheet(LEADING_ZERO)
    session.post.assert_called_once()


@pytest.mark.parametrize("name", ["SHEET_ID", "SHEET_TAB_ID"])
def test_missing_configuration_raises_and_sends_nothing(session, monkeypatch, name):
    monkeypatch.delenv(name)

    with pytest.raises(KeyError):
        sheet.add_to_sheet(LEADING_ZERO)
    session.post.assert_not_called()


def test_a_tab_id_that_is_not_a_number_raises_and_sends_nothing(session, monkeypatch):
    monkeypatch.setenv("SHEET_TAB_ID", "intake")

    with pytest.raises(ValueError):
        sheet.add_to_sheet(LEADING_ZERO)
    session.post.assert_not_called()
