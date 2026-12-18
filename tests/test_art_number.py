"""Pins the season tables in labels/art_number.py."""

from labels.art_number import CP_MODERN_SEASON, SI_SEASON

# Today's values, written out as literals from the tables on main. Not checked
# against the catalogue: a disagreement is for season-triage (TODO.md).
PINNED_SI_SEASON = {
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

PINNED_CP_MODERN_SEASON = {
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


class TestSeasonTablesPinned:
    """Pins the season tables' current values so a rewrite can't change them.

    This doesn't claim the values are correct: whether they match the
    catalogue waits for season-triage (TODO.md, parser-tests).
    """

    def test_si_season_matches_todays_values(self):
        assert SI_SEASON == PINNED_SI_SEASON

    def test_cp_modern_season_matches_todays_values(self):
        assert CP_MODERN_SEASON == PINNED_CP_MODERN_SEASON

    def test_si_namespace_key_is_not_a_season(self):
        assert "10" not in SI_SEASON
