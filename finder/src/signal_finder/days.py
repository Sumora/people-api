"""Days, in the spellings of many countries: the one a feed or a page gives, and those that stand in a text.

What could be two days is none: 04/05/2026 counts only where we know which number is the month."""

from __future__ import annotations

import re
import unicodedata
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any

#: The months as they stand in a date, small and without accents. Yours is missing? Send a pull request.
_NAMES = {
    1: "january jan januar jaenner janner janvier janv enero ene janeiro gennaio gen januari stycznia styczen sty ledna leden januara ianuarie sijecnja sijecanj "
    "januarja tammikuuta tammikuu jaanuar janvaris janvari sausio sausis ocak января январь січня януари ιανουαριου",
    2: "february feb februar fevrier fevr fevereiro fev febrero febbraio febbr februari lutego luty lut unora unor februara februarie veljace veljaca februarja "
    "helmikuuta helmikuu veebruar februaris vasario vasaris subat февраля февраль лютого февруари φεβρουαριου",
    3: "march mar marz maerz mars marzo marco maart marca marzec brezna brezen marec marcius martie ozujka ozujak marta mart maaliskuuta maaliskuu marts "
    "kovo kovas марта март березня μαρτιου",
    4: "april apr avril avr abril abr aprile kwietnia kwiecien kwi dubna duben aprila aprilis aprilie travnja travanj huhtikuuta huhtikuu aprill balandzio "
    "nisan апреля апрель квітня април απριλιου",
    5: "may mai mayo maio maggio mag mei maja maj kvetna kveten majus svibnja svibanj toukokuuta toukokuu maijs geguzes mayis мая маи травня μαιου",
    6: "june jun juni juin junio junho giugno giu czerwca czerwiec cze cervna cerven juna junius iunie lipnja lipanj kesakuuta kesakuu juuni junijs birzelio "
    "haziran июня июнь червня юни ιουνιου",
    7: "july jul juli juillet juil julio julho luglio lug lipca lipiec lip cervence cervenec jula julius iulie srpnja srpanj heinakuuta heinakuu juuli julijs "
    "liepos temmuz июля июль липня юли ιουλιου",
    8: "august aug aout agosto ago augustus sierpnia sierpien sie srpna srpen augusta augusztus kolovoza kolovoz elokuuta elokuu augusts rugpjucio agustos "
    "agustus августа август серпня αυγουστου",
    9: "september sep sept septembre septiembre setiembre setembro set settembre sett wrzesnia wrzesien wrz zari septembra szeptember septembrie rujna rujan "
    "syyskuuta syyskuu septembris rugsejo eylul сентября сентябрь вересня септември σεπτεμβριου",
    10: "october oct oktober okt octobre octubre outubro out ottobre ott pazdziernika pazdziernik paz rijna rijen oktobra octombrie lokakuuta lokakuu oktoober "
    "oktobris spalio ekim октября октябрь жовтня октомври οκτωβριου",
    11: "november nov novembre noviembre novembro listopada listopad lis listopadu novembra noiembrie studenoga studenog studeni marraskuuta marraskuu "
    "novembris lapkricio kasim ноября ноябрь ноември νοεμβριου",
    12: "december dec dez dezember decembre dicembre dic diciembre dezembro grudnia grudzien gru prosince prosinec decembra decembrie prosinca prosinac "
    "joulukuuta joulukuu detsember decembris gruodzio aralik desember des декабря декабрь дек грудня декември δεκεμβριου",
}
_MONTH = {name: month for month, names in _NAMES.items() for name in names.split()}
MONTHS = frozenset(_MONTH)
#: The same word means another month there.
_ELSEWHERE = {"hr": {"listopada": 10, "listopad": 10}, "ua": {"листопада": 11}}
#: Where the month is written before the day.
_MONTH_FIRST = ("us", "ph")

_YEAR = r"(20\d\d)"
_WORD = r"([^\W\d_]{3,12})"
_DAY = r"(\d{1,2})"
_ISO = re.compile(rf"(?<!\d){_YEAR}([-/.])(\d{{1,2}})\2(\d{{1,2}})(?!\d)")
_EASTERN = re.compile(rf"(?<!\d){_YEAR}\s?[年년]\s?{_DAY}\s?[月월]\s?{_DAY}\s?[日일]")
_NUMBERS = re.compile(rf"(?<![\d./-]){_DAY}([./-])\s?{_DAY}\2\s?{_YEAR}(?!\d)")
_DAY_FIRST = re.compile(
    rf"(?<!\d){_DAY}(?:st|nd|rd|th|er|\.|º|ª)?[\s-]{{1,3}}(?:de |of |d')?{_WORD}\.?,?[\s-]{{1,3}}(?:de |del |do )?{_YEAR}(?!\d)"
)
_MONTH_AHEAD = re.compile(rf"(?<!\w){_WORD}\.?\s{{1,3}}{_DAY}(?:st|nd|rd|th)?,?\s{{1,3}}{_YEAR}(?!\d)")
_YEAR_AHEAD = re.compile(
    rf"(?<!\d){_YEAR}\.?\s{{0,3}}(?:m\. )?(?!gada){_WORD}\s{{1,3}}{_DAY}(?!\d)|(?<!\d){_YEAR}\. gada {_DAY}\. {_WORD}"
)
_LATIN = str.maketrans({"ł": "l", "ø": "o", "ß": "s", "đ": "d", "ı": "i", "æ": "a", " ": " ", " ": " ", "’": "'"})


def today() -> date:
    return datetime.now(UTC).date()


def flat(text: str) -> str:
    """Small letters without accents, in every alphabet."""
    plain = unicodedata.normalize("NFKD", text.lower().translate(_LATIN))
    return "".join(letter for letter in plain if not unicodedata.combining(letter))


def given(value: Any) -> date | None:
    """The day of a machine-made value: an ISO date, the date of a feed, or milliseconds since 1970. In the time zone it is written in."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int | float) or (
        isinstance(value, str) and re.fullmatch(r"1[5-9]\d{8}(?:\d{3})?", value.strip())
    ):
        seconds = float(value) / (1000 if float(value) > 1e11 else 1)
        return datetime.fromtimestamp(seconds, UTC).date() if 1e9 < seconds < 4e9 else None
    text = str(value).strip()[:80]
    if found := re.match(r"(\d{4})-(\d{2})-(\d{2})(?!\d)", text):
        return _day(*map(int, found.groups()))
    try:
        return parsedate_to_datetime(text).date()
    except (TypeError, ValueError, IndexError):
        return next(iter(named(text)), None)


def named(text: str, land: str = "") -> list[date]:
    """Every whole date that stands in a text, in its order. `land` is the country of the website, such as "de"."""
    plain, found = flat(text), list[tuple[int, date | None]]()
    if "20" not in plain:
        return []
    for one in _ISO.finditer(plain):
        found.append((one.start(), _day(int(one[1]), int(one[3]), int(one[4]))))
    for one in _EASTERN.finditer(plain):
        found.append((one.start(), _day(int(one[1]), int(one[2]), int(one[3]))))
    for one in _NUMBERS.finditer(plain):
        found.append((one.start(), _of_numbers(int(one[1]), int(one[3]), int(one[4]), one[2], land)))
    months = _MONTH | _ELSEWHERE.get(land, {})
    for one in _DAY_FIRST.finditer(plain):
        found.append((one.start(), _day(int(one[3]), months.get(one[2], 0), int(one[1]))))
    for one in _MONTH_AHEAD.finditer(plain):
        found.append((one.start(), _day(int(one[3]), months.get(one[1], 0), int(one[2]))))
    for one in _YEAR_AHEAD.finditer(plain):
        year, word, day = (one[1], one[2], one[3]) if one[1] else (one[4], one[6], one[5])
        found.append((one.start(), _day(int(year), months.get(word, 0), int(day))))
    return list(dict.fromkeys(day for _, day in sorted(found, key=lambda it: it[0]) if day))


_NO_YEAR = re.compile(
    rf"(?<!\w){_WORD}\.?\s{{1,3}}{_DAY}(?:st|nd|rd|th)?(?![\w.:])|(?<![\d.:]){_DAY}(?:st|nd|rd|th|\.|º|ª)?\s{{1,3}}(?:de |of )?{_WORD}(?!\w)"
)


def recalled(text: str, day: date) -> list[date]:
    """The days a sentence speaks of when it was written on that day: "On December 3" is the last one before it."""
    found, plain = named(text), flat(text)
    for one in _NO_YEAR.finditer(plain):
        month, number = (_MONTH.get(one[1], 0), one[2]) if one[1] else (_MONTH.get(one[4], 0), one[3])
        if re.match(r",?\s*(?:de |del |do )?20\d\d", plain[one.end() :]):
            continue  # it has a year
        here = _day(day.year, month, int(number))
        if here and here > day + timedelta(days=1):
            here = _day(day.year - 1, month, int(number)) if (here - day).days > 180 else None  # soon, and not long ago
        if here and (day - here).days < 300:  # "from January 17 to 20", written in December, is soon and not long ago
            found.append(here)
    return found


def _of_numbers(first: int, second: int, year: int, sign: str, land: str) -> date | None:
    if sign == "." or second > 12 >= first or first > 12 >= second:
        return _day(year, second, first) if sign == "." or first > 12 else _day(year, first, second)
    if first == second:
        return _day(year, first, second)
    if land in _MONTH_FIRST:
        return _day(year, first, second)
    return _day(year, second, first) if len(land) == 2 else None


def _day(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def window(days: int, now: date | None = None) -> tuple[date, date]:
    """The first and the last day that count. Somewhere it is tomorrow already."""
    now = now or today()
    return now - timedelta(days=days), now + timedelta(days=1)


def said(day: date) -> str:
    """As people write it: 22 December 2026."""
    return f"{day:%-d %B %Y}"
