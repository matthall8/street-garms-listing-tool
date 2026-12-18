"""
Stone Island / C.P. Company ART number parser.

Derived from Street Garms' own catalogue (~1,500 human-confirmed rows),
not from web sources. Every table below is DATA, not arithmetic: unknown
keys return None rather than extrapolating.

Four format families were found in the catalogue:
  A. SI numeric        581540923       -> shared with C.P. pre-2010 (brand 18)
  B. SI alphanumeric   K1S154100067    -> SS2025 onward
  C. CP transitional   14SCPUB04669    -> ~2011-2016
  D. CP modern         14CMOS045A      -> ~2017 onward
"""

import re
import string
from dataclasses import dataclass

# ---------------------------------------------------------------------------
# A. Season table for the SI numeric counter.
# Generated once from the linear rule, then FROZEN as data.
# Validated against 40 consecutive seasons in the catalogue (01=AW84 .. 81=AW24)
# with zero violations. Do not replace with a formula: a formula extrapolates
# forever, a table stops. '10' is left out: see SI_NAMESPACE.
# ---------------------------------------------------------------------------
SI_SEASON = {
    "01": (1984, "AW"),
    "02": (1985, "SS"),
    "03": (1985, "AW"),
    "04": (1986, "SS"),
    "05": (1986, "AW"),
    "06": (1987, "SS"),
    "07": (1987, "AW"),
    "08": (1988, "SS"),
    "09": (1988, "AW"),
    "11": (1989, "AW"),
    "12": (1990, "SS"),
    "13": (1990, "AW"),
    "14": (1991, "SS"),
    "15": (1991, "AW"),
    "16": (1992, "SS"),
    "17": (1992, "AW"),
    "18": (1993, "SS"),
    "19": (1993, "AW"),
    "20": (1994, "SS"),
    "21": (1994, "AW"),
    "22": (1995, "SS"),
    "23": (1995, "AW"),
    "24": (1996, "SS"),
    "25": (1996, "AW"),
    "26": (1997, "SS"),
    "27": (1997, "AW"),
    "28": (1998, "SS"),
    "29": (1998, "AW"),
    "30": (1999, "SS"),
    "31": (1999, "AW"),
    "32": (2000, "SS"),
    "33": (2000, "AW"),
    "34": (2001, "SS"),
    "35": (2001, "AW"),
    "36": (2002, "SS"),
    "37": (2002, "AW"),
    "38": (2003, "SS"),
    "39": (2003, "AW"),
    "40": (2004, "SS"),
    "41": (2004, "AW"),
    "42": (2005, "SS"),
    "43": (2005, "AW"),
    "44": (2006, "SS"),
    "45": (2006, "AW"),
    "46": (2007, "SS"),
    "47": (2007, "AW"),
    "48": (2008, "SS"),
    "49": (2008, "AW"),
    "50": (2009, "SS"),
    "51": (2009, "AW"),
    "52": (2010, "SS"),
    "53": (2010, "AW"),
    "54": (2011, "SS"),
    "55": (2011, "AW"),
    "56": (2012, "SS"),
    "57": (2012, "AW"),
    "58": (2013, "SS"),
    "59": (2013, "AW"),
    "60": (2014, "SS"),
    "61": (2014, "AW"),
    "62": (2015, "SS"),
    "63": (2015, "AW"),
    "64": (2016, "SS"),
    "65": (2016, "AW"),
    "66": (2017, "SS"),
    "67": (2017, "AW"),
    "68": (2018, "SS"),
    "69": (2018, "AW"),
    "70": (2019, "SS"),
    "71": (2019, "AW"),
    "72": (2020, "SS"),
    "73": (2020, "AW"),
    "74": (2021, "SS"),
    "75": (2021, "AW"),
    "76": (2022, "SS"),
    "77": (2022, "AW"),
    "78": (2023, "SS"),
    "79": (2023, "AW"),
    "80": (2024, "SS"),
    "81": (2024, "AW"),
}
# '10' is NOT a season. It appears with brand 15 and brand 18, alongside every
# "Re-Issue" and Nokia item in the catalogue, and the brand/garment characters
# after it decode correctly. Treat it as a non-seasonal namespace: decode the
# structure, return no season, let the DB or a human supply the date.
SI_NAMESPACE = {"10": "Re-Issue / non-seasonal"}

# B. Alphanumeric: letter = year, digit = season. Extend as new codes appear.
SI_ALPHA_SEASON = {
    "K1": (2025, "SS"),
    "K2": (2025, "AW"),
    "L1": (2026, "SS"),
    "L2": (2026, "AW"),
}

# D. C.P. modern counter. Same alternating shape, different origin (02 = SS2017).
# Keys 22-29 (SS2027 to AW2030) aren't backed by the catalogue.
CP_MODERN_SEASON = {
    "02": (2017, "SS"),
    "03": (2017, "AW"),
    "04": (2018, "SS"),
    "05": (2018, "AW"),
    "06": (2019, "SS"),
    "07": (2019, "AW"),
    "08": (2020, "SS"),
    "09": (2020, "AW"),
    "10": (2021, "SS"),
    "11": (2021, "AW"),
    "12": (2022, "SS"),
    "13": (2022, "AW"),
    "14": (2023, "SS"),
    "15": (2023, "AW"),
    "16": (2024, "SS"),
    "17": (2024, "AW"),
    "18": (2025, "SS"),
    "19": (2025, "AW"),
    "20": (2026, "SS"),
    "21": (2026, "AW"),
    "22": (2027, "SS"),
    "23": (2027, "AW"),
    "24": (2028, "SS"),
    "25": (2028, "AW"),
    "26": (2029, "SS"),
    "27": (2029, "AW"),
    "28": (2030, "SS"),
    "29": (2030, "AW"),
}

# Brand / line code — characters 3-4 of the SI numeric format.
BRAND = {
    "15": "Stone Island",
    "14": "Stone Island Denims",
    "16": "Stone Island Junior",
    "19": "Stone Island Shadow Project",
    "25": "Stone Island Limited Editions / collaborations",
    "26": "Stone Island Serie 100",
    "28": "Stone Island Internal Staff Use",
    "30": "Stone Island x Nokia",
    "18": "C.P. Company",
    "20": "C.P. Company Donna",
    "13": "C.P. Company Under 16",
    "11": "C.P. Company knitwear",
}

# Garment category — character 5. Digits and letters both occur.
GARMENT = {
    "0": "Leather / suede",
    "1": "Overshirt / shirt / light jacket",
    "2": "T-shirt / polo",
    "3": "Trousers",
    "4": "Jacket",
    "5": "Knitwear",
    "6": "Sweatshirt / hoodie",
    "7": "Parka / trench / long outerwear",
    "8": "Swim / beachwear",
    "9": "Bags / caps / accessories",
    "A": "Jacket",
    "B": "Swim shorts",
    "G": "Gilet / vest",
    "J": "Jeans / denim",
    "L": "Shorts / bermuda",
    "M": "Jacket",
    "N": "Headwear / knitted accessories",
    "Q": "Jacket / outerwear",
}

# D. C.P. modern garment codes — characters 4-5 of DDCAAADDDA.
CP_GARMENT = {
    "OW": "Outerwear",
    "OS": "Overshirt",
    "SH": "Shirt / overshirt",
    "SS": "Sweatshirt / hoodie",
    "KN": "Knitwear",
    "TS": "T-shirt",
    "PL": "Polo",
    "PA": "Trousers",
    "SP": "Sweatpants",
    "BE": "Bermuda",
    "BW": "Swimwear",
    "SB": "Shorts",
    "AC": "Accessories",
    "VE": "Gilet",
    "BZ": "Blazer",
}

FAKE_MARKER = "222"  # commonly reported on counterfeit SI wash labels

ART_CAPTIONS = ("ART.", "ART NO.")
SEPARATOR = re.compile(r"[ \t/]")  # ends the base; a hyphen never does (ADR-0005)

DISALLOWED = re.compile(
    r"[^\t\x20-\x7e]"
)  # anything but a tab or printable ASCII (ADR-0005)
# str.upper() maps some non-ASCII letters to ASCII ones; this never normalises
ASCII_UPPER = str.maketrans(string.ascii_lowercase, string.ascii_uppercase)

# The split's family prefixes (ADR-0005): shape only, never a season table, so
# an unknown season still splits. The SI numeric counter covers '10' too.
FAMILY_PREFIXES = {
    "si_numeric": re.compile(r"[0-9?]{4}"),  # DDDD
    "si_alpha": re.compile(r"[A-Z?][0-9?][S?]"),  # ADS
    "cp_modern": re.compile(
        r"([0-9?]{2}|[R?][FC?])[C?][MKSL?]"
    ),  # DD or RF/RC, C, line letter
    "cp_transitional": re.compile(
        r"[0-9?]{2}[SW?][C?]?[P?][U?]"
    ),  # DD, S/W, optional C, PU
}

# Full base shapes: each family's prefix, then letters or digits up to its
# length (ADR-0005)
FAMILY_BASES = {
    "si_numeric": re.compile(r"[0-9?]{4}[0-9A-Z?]{4,5}"),
    "si_alpha": re.compile(r"[A-Z?][0-9?][S?][0-9A-Z?]{9}"),
    "cp_modern": re.compile(r"([0-9?]{2}|[R?][FC?])[C?][MKSL?][0-9A-Z?]{6}"),
    "cp_transitional": re.compile(r"[0-9?]{2}[SW?][C?]?[P?][U?][0-9A-Z?]{6}"),
}

# Tail shapes after each family's base, in the order they're read: a field
# appears at most once, and may be skipped. A ? fits any one character, the LOT
# letters and hyphens included; no two shapes in a family share a length, so a
# piece fits at most one (ADR-0005)
FAMILY_TAILS = {
    "si_numeric": (
        ("art_suffix", re.compile(r"[0-9?]{2,4}")),  # colour code
        (
            "art_lot",
            re.compile(
                r"[L?][O?][T?][A-Z?][-?][0-9?]{2}[-?][0-9?]{5}"  # short LOT
                r"|[A-Z?][-?][0-9?]{2}[-?][L?][O?][T?][A-Z?][-?][0-9?]{4}[-?][0-9?]{5}"  # long LOT
            ),
        ),
    ),
    "si_alpha": (),
    "cp_modern": (
        ("art_suffix", re.compile(r"[0-9?]{6}[A-Z?]")),  # fabric code
    ),
    "cp_transitional": (),
}


@dataclass
class Art:
    raw: str
    format: str | None = None
    year: int | None = None
    season: str | None = None
    brand: str | None = None
    garment: str | None = None
    flags: tuple = ()

    @property
    def label(self) -> str:
        """Human-readable string for the review sheet, e.g. 'AW 2007 - Jacket'."""
        bits = []
        if self.season and self.year:
            bits.append(f"{self.season} {self.year}")
        if self.brand:
            bits.append(self.brand)
        if self.garment:
            bits.append(self.garment)
        return " \u00b7 ".join(bits) if bits else "Unrecognised"


@dataclass
class ArtSplit:
    art_caption: str | None = None
    art_base: str | None = None
    art_unmatched: tuple[str, ...] = ()
    problems: tuple[str, ...] = ()
    art_suffix: str | None = None
    art_lot: str | None = None


def parse(raw: str) -> Art:
    s = re.sub(r"[\s\-]", "", (raw or "").upper())
    s = s.split("/")[0]  # trailing colour code: <base>/DDD
    flags = ("possible-counterfeit-marker",) if FAKE_MARKER in s else ()

    # B. SI alphanumeric: ADADDDDDDDDD
    m = re.match(r"^([KL][12])S(.{2})(.)", s)
    if m and m.group(1) in SI_ALPHA_SEASON:
        yr, sn = SI_ALPHA_SEASON[m.group(1)]
        return Art(
            raw,
            "si_alpha",
            yr,
            sn,
            BRAND.get(m.group(2)),
            GARMENT.get(m.group(3)),
            flags,
        )

    # D. CP modern: DDAAAADDDA
    m = re.match(r"^(\d{2}|R[FC])C([MKSL])([A-Z]{2})", s)
    if m:
        yr, sn = CP_MODERN_SEASON.get(m.group(1), (None, None))
        f = flags
        if m.group(2) in "SL":
            f += ("collab-or-special-line-verify-season",)
        if m.group(1) in ("RF", "RC"):
            f += ("reorder-prefix-no-season",)
        return Art(
            raw, "cp_modern", yr, sn, "C.P. Company", CP_GARMENT.get(m.group(3)), f
        )

    # C. CP transitional: DDAAAAADDDDD
    m = re.match(r"^(\d{2})([SW])C?PU", s)
    if m:
        return Art(
            raw,
            "cp_transitional",
            2000 + int(m.group(1)),
            "SS" if m.group(2) == "S" else "AW",
            "C.P. Company",
            None,
            flags,
        )

    # A. SI numeric: DDDDD DDDD  (min 8 chars — shorter means a truncated entry)
    m = re.match(r"^(\d{2})(\d{2})([0-9A-Z])", s)
    if m and len(s) >= 8:
        pre, brand, garment = m.group(1), m.group(2), m.group(3)
        if pre in SI_NAMESPACE:
            return Art(
                raw,
                "si_namespace",
                None,
                None,
                BRAND.get(brand),
                GARMENT.get(garment),
                flags + ("no-season-in-code",),
            )
        if pre in SI_SEASON:
            yr, sn = SI_SEASON[pre]
            return Art(
                raw, "si_numeric", yr, sn, BRAND.get(brand), GARMENT.get(garment), flags
            )

    if re.match(r"^\d{2}", s) and len(s) < 8:
        return Art(raw, None, flags=flags + ("truncated",))
    if re.match(r"^C(PU|M[A-Z]{2})", s):
        return Art(raw, None, flags=flags + ("truncated-cp-prefix-missing",))
    return Art(raw, None, flags=flags + ("unrecognised",))


def split_art_line(art_line: str) -> ArtSplit:
    art_line = art_line.strip(string.whitespace)  # ASCII only: never normalise the read
    art_line_upper = art_line.translate(ASCII_UPPER)
    art_caption, rest = None, art_line
    problems = ("question_mark",) if "?" in art_line else ()
    if DISALLOWED.search(art_line):
        problems += ("disallowed_character",)
    for caption in ART_CAPTIONS:
        if art_line_upper.startswith(caption):
            idx = len(caption)
            art_caption, rest = art_line[:idx], art_line[idx:].lstrip(" \t")
            break
    families = [
        name
        for name, prefix in FAMILY_PREFIXES.items()
        if prefix.match(rest.translate(ASCII_UPPER))
    ]
    if len(families) != 1:
        return ArtSplit(
            art_caption=art_caption,
            art_unmatched=(rest,) if rest else (),
            problems=problems + ("art_unmatched",),
        )
    base = SEPARATOR.split(rest, maxsplit=1)[0]  # the base ends at the first separator
    tail = rest[len(base) :]
    if not FAMILY_BASES[families[0]].fullmatch(base.translate(ASCII_UPPER)):
        return ArtSplit(art_caption=art_caption, problems=problems + ("base_shape",))
    tails = {}
    for field, shape in FAMILY_TAILS[families[0]]:
        # a separator, then the piece up to the next one; the separator is
        # dropped with a matched piece and kept with an unmatched one
        m = re.match(r"(?:[ \t]*/[ \t]*|[ \t]+)([^ \t/]*)", tail)
        if m and shape.fullmatch(m.group(1).translate(ASCII_UPPER)):
            tails[field] = m.group(1)  # matched in upper case, stored as read
            tail = tail[m.end() :]
    tail = tail.strip(string.whitespace)
    return ArtSplit(
        art_caption=art_caption,
        art_base=base.translate(ASCII_UPPER),
        **tails,
        art_unmatched=(tail,) if tail else (),
        problems=problems + (("art_unmatched",) if tail else ()),
    )


def art_candidate(art_line: str) -> str:
    """What the catalogue looks up when the split fails: the line without its
    caption, up to the first separator (ADR-0005, *When the split fails*)."""
    art_line = art_line.strip(string.whitespace)
    caption = split_art_line(art_line).art_caption or ""
    return SEPARATOR.split(art_line[len(caption) :].lstrip(" \t"), maxsplit=1)[0]
