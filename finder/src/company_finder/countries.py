"""Which country a text speaks of: by its name in many languages, by the calling code of a telephone number, by the way an address is written there."""

from __future__ import annotations

import re
from functools import lru_cache
from importlib import resources

from .words import plain, several

#: How towns and postal codes are written, where nobody else writes them so.
_STATES = (
    "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|"
    "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|"
    "Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|"
    "Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming"
)
WRITTEN = {
    "US": re.compile(
        rf"[A-Za-z]{{2}}\.?,?\s*(?:\|\s*)?\b(?:{_STATES})\.?,?\s*(?:\|\s*)?\d{{5}}(?:-\d{{4}})?\b(?!-\d|\s+(?!US|United)[A-Z][a-z])"
    ),
    "CA": re.compile(r"\b[ABCEGHJ-NPRSTVXY]\d[A-Z][ -]?\d[A-Z]\d\b"),
    "GB": re.compile(r"\b[A-Z]{1,2}\d[A-Z\d]?\s\d[ABD-HJLNP-UW-Z]{2}\b"),
    "AU": re.compile(
        r"\b(?:NSW|VIC|Vic|QLD|Qld|WA|SA|TAS|Tas|ACT|NT|New South Wales|Victoria|Queensland|Western Australia|South Australia|Tasmania),?\s*(?:\|\s*)?\d{4}\b"
    ),
    "IE": re.compile(
        r"\b(?:[AC-FHKNPRTV-Y]\d[\dW])\s?[\dAC-FHKNPRTV-Y]{4}\b(?=.{0,40}\b(?:Ireland|Co\.?\b|County))|\bCo\.\s(?:Dublin|Cork|Galway|Kerry|Mayo|Meath|Kildare|Wicklow|Wexford|Limerick|Tipperary|Clare|Donegal|Louth)\b"
    ),
    "NL": re.compile(r"\b[1-9]\d{3}\s?(?!SA|SD|SS)[A-Z]{2}\s+[A-Z]"),
    "BR": re.compile(
        r"\bCEP\b|\bCNPJ\b|\b\d{5}-\d{3}\b(?=.{0,60}\b(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b)"
    ),
    "PL": re.compile(r"\b\d{2}-\d{3}\s+[A-ZŁŚŻŹĆ]|\bsp\.? z o\.? ?o\b", re.I),
    "PT": re.compile(r"\b\d{4}-\d{3}\s+[A-ZÀ-Ž]"),
}
#: Forms of a company that only one country has.
_FORMS = {
    "PL": r"sp\.? ?z ?o\.? ?o\.?",
    "IT": r"s\.?r\.?l\.?s?|p\. ?iva|partita iva",
    "CZ": r"s\. ?r\. ?o\.",
    "HU": r"kft\.?|zrt\.?",
    "LT": r"uab",
    "DK": r"aps|cvr",
    "NL": r"b\.? ?v\.?|kvk",
    "BR": r"ltda\.?|cnpj",
    "AU": r"pty\.? ltd\.?|abn",
    "IN": r"pvt\.? ltd\.?|private limited|gstin",
    "TR": r"a\.ş\.|ltd\. şti\.",
    "ID": r"\bpt\.? [A-Z]",
}


#: Names of countries that are also those of a state or a person: then a town of the country has to stand there too.
_ALSO = {"GE": ("tbilisi", "batumi", "sakartvelo", "republic of georgia"), "JO": ("amman",)}
#: Endings that anybody buys, wherever they are.
_FOR_EVERYBODY = several(
    "CO ME IO AI TV FM CC WS TO LY GG SH LA SO ST VC AG AM AS BZ NU SC TK ML GA CF GQ IM MU GL LI CM PW MD IS"
)


@lru_cache(maxsize=1)
def _table() -> dict[str, tuple[str, tuple[str, ...]]]:
    table = {}
    for line in resources.files(__package__).joinpath("countries.txt").read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            code, calling, names = line.split(" ", 2)
            table[code] = (calling.strip("-"), tuple(one.strip() for one in names.split(",")))
    return table


def known(code: str) -> bool:
    return code in _table()


def name(code: str) -> str:
    """In English."""
    return _table()[code][1][0] if code in _table() else ""


def code_of(text: str) -> str:
    """`Germany`, `DE`, `Deutschland` -> `DE`"""
    text = " ".join(text.split()).strip(" .,")
    if text.upper() in _table():
        return text.upper()
    if text.upper() == "UK":
        return "GB"
    same = plain(text)
    return next(
        (code for code, (_, names) in _table().items() if same and any(plain(one) == same for one in names)), ""
    )


@lru_cache(maxsize=512)
def _names(code: str) -> re.Pattern[str]:
    names = [re.escape(plain(one)) for one in _table()[code][1] if len(plain(one)) > 3]
    return re.compile(rf"(?<!\w)(?:{'|'.join(names) or '(?!)'})(?!\w)")


def signs(code: str, text: str, website: str) -> set[str]:
    """What speaks for this country: "named", "phone", "written", "form", "ending"."""
    if code not in _table():
        return set()
    calling, names = _table()[code]
    found: set[str] = set()
    if _names(code).search(plain(text)) or any(
        re.search(rf"(?<![\w.]){re.escape(one)}(?![\w.])", text) for one in names if len(plain(one)) <= 3
    ):
        found.add("named")
    if calling and re.search(rf"(?:\+|\b00)\s?\(?{calling}\)?[\s()./\-–]*\d", text):
        found.add("phone")
    if code in ("US", "CA") and re.search(r"(?:\+|\b00)1[\s().\-–]*\d{3}", text):
        found.add("phone")
    if code in WRITTEN and WRITTEN[code].search(text):
        found.add("written")
    if code in _FORMS and re.search(rf"(?i)(?<!\w)(?:{_FORMS[code]})(?!\w)", text):
        found.add("form")
    if website.rpartition(".")[2].upper() == {"GB": "UK"}.get(code, code):
        found.add("ending")
    if code in _ALSO and found == {"named"} and not any(town in plain(text) for town in _ALSO[code]):
        return set()
    return found


def by_ending(website: str) -> str:
    """`acme.pl` -> `PL`; "" for an ending that is sold all over the world, such as .io."""
    ending = website.rpartition(".")[2].upper()
    code = {"UK": "GB"}.get(ending, ending)
    return code if code in _table() and ending not in _FOR_EVERYBODY else ""


def is_state(text: str) -> bool:
    """Ohio, OH, NSW, Ontario"""
    return (
        re.fullmatch(
            rf"(?:{_STATES}|NSW|VIC|QLD|TAS|ACT|ON|BC|QC|AB|MB|SK|NS|NB|SP|RJ|MG|RS|SC|PR|BA)\b.{{0,12}}",
            " ".join(text.split()),
        )
        is not None
    )


def named(text: str) -> set[str]:
    """All countries a text names."""
    small = plain(text)
    return {code for code in _table() if _names(code).search(small)}
