"""How many people work there, read from the words of a page: `people("a team of 25") -> "11-50"`.

The model only shows the words. A number counts when it is people that it counts, and people who work there: not "30 years", "120 seats" or "15 apprentices"."""

from __future__ import annotations

import re

from . import words
from .words import plain

_BANDS = ((10, "1-10"), (50, "11-50"), (200, "51-200"), (500, "201-500"), (1_000, "501-1000"), (5_000, "1001-5000"))
_MORE = re.compile(
    r"\b(?:over|more than|above|exceeds|uber|mehr als|plus de|oltre|piu di|mas de|mais de|ponad|meer dan|over de|mer an|mer enn|mere end|yli|tobb mint|peste|preko|vise od|vice nez|viac ako|"
    r"daugiau nei|vairak neka|ule|более|над|понад|πανω απο) $"
)
#: What else a number may count on such a line.
_OTHERS = re.compile(
    r"years?|yrs|ans|annees|jahren?|anni|anos|lat|let|rokiv|godina|metu|ar|aar|vuotta|ev|"
    r"clients?|customers?|patients?|students?|pupils?|members?|guests?|seats?|users?|visitors?|kunden|clienti|clientes|membri|mitglieder|uczniow|"
    r"countries|country|lander|pays|paesi|paises|krajach|cities|locations?|offices?|branches|stores?|shops?|projects?|products?|brands?|days?|hours?|percent|km|m2|qm|eur|euros?|usd|million\w*|mio|mln|"
    r"апартаментов|лет|клиентов"
)
#: Not everybody who works there.
_A_PART = re.compile(
    r"disabled|niepelnosprawn\w*|apprentic\w*|trainees?|auszubildende\w*|azubis?|apprentis|volunteers?|freiwillige\w*|benevoles|volontari|voluntarios|freelanc\w*|women|men"
)
#: "120 people" may be a hall. These say that the people work.
_JUST_PEOPLE = re.compile(
    r"people|persons?|personen|menschen|personnes|persone|personas|pessoas|mensen|osob\w*|lidi|oameni|людей|человек|人"
)
_THEY_WORK = re.compile(
    r"\b(?:team\w*|staff|crew|work\w*|employ\w*|company|firm|strong|we are|arbeit\w*|beschaftig\w*|sind wir|wir sind|equipe|equipo|squadra|lavora\w*|occupa|trabaja\w*|trabalha\w*|emprega\w*|zatrudnia\w*|pracuj\w*|"
    r"zespol\w*|tym\w*|zamestnav\w*|werken|werkzaam|jobber|arbetar|arbejder|dolgoz\w*|lucreaza|angajeaza|zaposljava|radi|работа\w*|коллектив\w*|команд\w*|従業員|社員|员工)"
)
_TIMES = {"tys": 1_000, "tis": 1_000, "tausend": 1_000, "thousand": 1_000, "mila": 1_000, "mille": 1_000, "mil": 1_000, "tusen": 1_000, "tusind": 1_000, "duizend": 1_000, "k": 1_000, "тыс": 1_000, "тис": 1_000, "hundred": 100, "hundert": 100}  # fmt: skip
_TENS = {
    word: 10 * (at + 2)
    for at, word in enumerate(["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"])
}
_VAGUE = re.compile(
    r"\b(?:hundreds|thousands|dozens|dutzende|hunderte|tausende|centinaia|migliaia|cientos|miles de|centenas|centaines|milliers|setki|tysiace|desitky|stovky)\b"
)
_GROUPS = re.compile(r"(?<=\d)[ .,'’  ](?=\d{3}(?!\d))")


def band(number: int) -> str:
    return next((name for most, name in _BANDS if number <= most), "5001+")


def people(text: str, wanted: str = "") -> str:
    """The band, or "" when no number of people who work there stands in the text. `wanted`: only this number counts."""
    small, mine = _in_digits(text), {int(one) for one in re.findall(r"\d+", _in_digits(wanted))}
    if _VAGUE.search(small):
        return ""
    said = small.split()
    best: tuple[int, int] | None = None
    for at, word in enumerate(said):
        number = int(word) if word.isdigit() and len(word) < 8 else words.NUMBERS.get(word, 0)
        if not number or (mine and number not in mine) or (at and said[at - 1].isdigit()):
            continue
        after, low = at + 1, number
        if (
            after < len(said)
            and said[after] in ("to", "bis", "a", "do", "tot", "until", "and", "et", "und")
            and after + 1 < len(said)
            and said[after + 1].isdigit()
        ):
            after += 1
        if after < len(said) and said[after].isdigit() and int(said[after]) > low:  # "10-15", "10 to 15"
            number, after = (low + int(said[after])) // 2, after + 1
        elif _MORE.search(f"{' '.join(said[max(0, at - 3) : at])} ") or said[after : after + 1] == ["plusplus"]:
            number += 1
        distance = _counts(said, at, after)
        if distance is None or (re.fullmatch(words.YEAR, word) and distance > 1):  # "since 2004 our team"
            continue
        if best is None or distance < best[0]:
            best = distance, number
    return band(best[1]) if best else ""


def _counts(said: list[str], at: int, after: int) -> int | None:
    """How far from the number the people stand that it counts; None when it counts something else."""
    behind = [word for word in said[after : after + 7] if word != "plusplus"]
    for step, word in enumerate(behind, 1):
        if _OTHERS.fullmatch(word):
            return None if step == 1 or not _before(said, at) else _before(said, at)
        if words.PEOPLE.fullmatch(word):
            if any(_A_PART.fullmatch(one) for one in behind[: step + 2]):
                return None
            return step if not _JUST_PEOPLE.fullmatch(word) or _THEY_WORK.search(" ".join(said)) else None
    return _before(said, at)


def _before(said: list[str], at: int) -> int | None:
    """`team of 25`, `Mitarbeiter: 25`"""
    for step, word in enumerate(reversed(said[max(0, at - 5) : at]), 1):
        if words.PEOPLE.fullmatch(word) or word in ("size", "numberofemployees"):
            return step if not _JUST_PEOPLE.fullmatch(word) else None
        if _OTHERS.fullmatch(word):
            return None
    return None


def _in_digits(text: str) -> str:
    """Folded, with `1,200` as 1200, `twenty-five` as 25, `2 tys.` as 2000, and `50+` as "50 plusplus"."""
    small = plain(_GROUPS.sub("", text).replace("+", " plusplus "))
    small = re.sub(
        r"(?<=\d)(?=[\u3040-\u9fff\uac00-\ud7af])|(?<=[\u3040-\u9fff\uac00-\ud7af])(?=\d)", " ", small
    )  # 120名
    small = re.sub(
        rf"\b({'|'.join(_TENS)})(?: (one|two|three|four|five|six|seven|eight|nine))?\b",
        lambda hit: str(_TENS[hit[1]] + words.NUMBERS.get(hit[2] or "", 1 if hit[2] else 0)),
        small,
    )

    def times(hit: re.Match[str]) -> str:
        number = int(hit[1]) if hit[1].isdigit() else words.NUMBERS.get(hit[1], 1)
        return str(number * _TIMES[hit[2]] + int(hit[3] or 0))

    numbers = "|".join(["a", "one", *words.NUMBERS])
    return re.sub(rf"(?<!\d )\b(\d{{1,4}}|{numbers}) ({'|'.join(_TIMES)})\b(?: and (\d{{1,2}})\b)?", times, small)
