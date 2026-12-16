import os
from functools import cache

import google.auth
from google.auth.transport.requests import AuthorizedSession

# One append of one short row, Cloud Run to the Sheets API: normally well
# under a second, so a call still going after this is hung. Staff are waiting
# on the screen, so it stays short. Bounds the POST only: a token refresh on
# Cloud Run asks the metadata server with its own timeout and retries.
APPEND_TIMEOUT_S = 10

# Columns C to E: the founder's lookups. appendCells picks the row, so a
# formula can't name it ($B2); each finds its own with INDIRECT and ROW().
# They read B from the Sheet, so the value is never written into a formula.
FORMULA_C = """=LET(art, INDIRECT("B"&ROW()), brand, INDIRECT("A"&ROW()), IF(LEN(TRIM(art))>0,IFERROR(VLOOKUP(UPPER(TRIM(art)),'Art Numbers raw'!$A:$D,2,FALSE),IF(LEN(TRIM(brand))>0,IFERROR(VLOOKUP(UPPER(TRIM(brand)),Brands!$A:$B,2,FALSE),""),"")),IF(LEN(TRIM(brand))>0,IFERROR(VLOOKUP(UPPER(TRIM(brand)),Brands!$A:$B,2,FALSE),""),"")))"""
FORMULA_D = """=LET(art, INDIRECT("B"&ROW()), IF(LEN(TRIM(art))=0,"",IFERROR(VLOOKUP(UPPER(TRIM(art)),'Art Numbers raw'!$A:$D,3,FALSE),"")))"""
FORMULA_E = """=LET(art, INDIRECT("B"&ROW()), IF(LEN(TRIM(art))=0,"",IFERROR(VLOOKUP(UPPER(TRIM(art)),'Art Numbers raw'!$A:$D,4,FALSE),"")))"""


@cache
def _session() -> AuthorizedSession:
    """Built on first use, never at import: building it looks up credentials."""
    credentials, _ = google.auth.default(
        scopes=["https://www.googleapis.com/auth/spreadsheets"]
    )
    return AuthorizedSession(credentials, max_refresh_attempts=0)


def add_to_sheet(final_value: str) -> None:
    session = _session()
    sheet_tab_id = int(os.environ["SHEET_TAB_ID"])
    url = f"https://sheets.googleapis.com/v4/spreadsheets/{os.environ['SHEET_ID']}:batchUpdate"
    body = {
        "requests": [
            {
                "appendCells": {
                    "sheetId": sheet_tab_id,
                    "rows": [
                        {
                            "values": [
                                {},
                                {"userEnteredValue": {"stringValue": final_value}},
                                {"userEnteredValue": {"formulaValue": FORMULA_C}},
                                {"userEnteredValue": {"formulaValue": FORMULA_D}},
                                {"userEnteredValue": {"formulaValue": FORMULA_E}},
                            ]
                        }
                    ],
                    "fields": "userEnteredValue",
                }
            }
        ]
    }
    response = session.post(url, json=body, timeout=APPEND_TIMEOUT_S)
    response.raise_for_status()
