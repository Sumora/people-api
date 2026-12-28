"""Official registers that anybody may read, asked for the company instead of the people: its name in law, number, address, year and, in France and Norway, its size.

The registers, their terms, how a website prints their numbers and how a company is found there are those of `whorunsit.registers`; the pauses between two questions too."""

from __future__ import annotations

import math
import re
import time
from collections.abc import Callable, Sequence
from typing import Any
from urllib.parse import urlencode

from whorunsit import registers
from whorunsit.registers import Get
from whorunsit.titles import slug

from .check import LIKELY, SURE, Fact
from .site import Read, label_of
from .size import band
from .words import flat

PATIENCE = 3.0  # seconds that others may be ahead of us at a register
_HOSTS = {
    "fr": "recherche-entreprises.api.gouv.fr",
    "no": "data.brreg.no",
    "cz": "ares.gov.cz",
    "sk": "api.statistics.sk",
    "gb": "api.company-information.service.gov.uk",
}
#: What the French register calls a number of people: the lowest of each step.
_FRENCH_STEPS = {
    "01": (1, "1 ou 2"), "02": (3, "3 à 5"), "03": (6, "6 à 9"), "11": (12, "10 à 19"), "12": (20, "20 à 49"), "21": (52, "50 à 99"), "22": (100, "100 à 199"), "31": (201, "200 à 249"),
    "32": (250, "250 à 499"), "41": (501, "500 à 999"), "42": (1_001, "1 000 à 1 999"), "51": (2_000, "2 000 à 4 999"), "52": (5_001, "5 000 à 9 999"), "53": (10_000, "10 000 et plus"),
}  # fmt: skip


def look(
    website: str, called: str, reads: Sequence[Read], country: str = "", get: Get | None = None
) -> list[dict[str, Fact]]:
    """What the register of its country says about the companies whose numbers the website prints, or about the only one with its name and its town.
    One of them may be the agency that made the website, or the house where it is kept: see `theirs`."""
    get = get or registers.fetch
    lines = [line for one in reads for line in one.sheet.lines]
    text = "\n".join(line for line in lines if len(line) < 1_500)
    ending = website.rpartition(".")[2].lower()
    for land in registers._lands(country, ending, text):
        if land not in _ASK or _busy(land):
            continue
        its = registers.REGISTERS[land]
        printed = [re.sub(r"\D", "", found[1]) for found in its.numbers.finditer(text)]
        numbers = list(dict.fromkeys(number[:9] if land == "fr" else number for number in printed if its.valid(number)))
        if (
            not numbers and called and land == registers._ENDINGS.get(ending) and land != "no"
        ):  # Norway wants ten seconds between two questions
            numbers = [its.find(website, called, {registers.fold(line) for line in lines if len(line) <= 200}, get)]
        if len(numbers) <= 3:  # more is a group that lists its companies
            return [found for number in numbers if number and (found := _ASK[land](number, get))]
    return []


def _busy(land: str) -> bool:
    """So many are waiting there that the answer would come too late, and we would only make the queue longer."""
    host = _HOSTS[land]
    return registers._LAST.get(host, -math.inf) + registers._PAUSE.get(host, 1.0) > time.monotonic() + PATIENCE


def theirs(some: Sequence[dict[str, Fact]], website: str, names: Sequence[str]) -> dict[str, Fact]:
    """The one that has the company's own name, by what its website calls it or by the address of the website; nothing when none has, or two."""
    mine = {one for one in (*(slug(name) for name in names), flat(label_of(website))) if len(one) > 2}
    fits = [found for found in some if any(_same(slug(str(found["legal_name"].value)), one) for one in mine)]
    return fits[0] if len(fits) == 1 else {}


def _same(one: str, other: str) -> bool:
    """`acmecabanes` and `acme`, but not `prestashop` and `shop`"""
    short, long = sorted((one, other), key=len)
    return bool(short) and (
        short == long or (len(short) > 3 and long.startswith(short)) or (len(short) > 6 and short in long)
    )


def _facts(url: str, **values: Any) -> dict[str, Fact]:
    """The year is that of today's form of the company, and an old one may have begun long before: Michelin stands there with 1955."""
    return {field: Fact(value, url, LIKELY if field == "founded" else SURE) for field, value in values.items() if value}


def _year(text: Any) -> int:
    found = re.match(r"(1[5-9]\d\d|20\d\d)\b", str(text or ""))
    return int(found[1]) if found else 0


def _text(value: Any) -> str:
    return " ".join(value.split()) if isinstance(value, str) else ""


def _part(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _rows(value: Any) -> list[dict[str, Any]]:
    return [one for one in value if isinstance(one, dict)] if isinstance(value, list) else []


def _france(number: str, get: Get) -> dict[str, Fact]:
    question = urlencode({"q": number, "minimal": "true", "include": "siege", "per_page": 1})
    one = next(iter(_rows(_part(get(f"{registers._SIRENE}?{question}")).get("results"))), {})
    if one.get("siren") != number or one.get("etat_administratif") != "A" or one.get("statut_diffusion", "O") != "O":
        return {}
    if str(one.get("nature_juridique") or "1").startswith("1"):
        return {}  # a sole trader is a private person
    seat, url = _part(one.get("siege")), f"https://annuaire-entreprises.data.gouv.fr/entreprise/{number}"
    found = _facts(
        url,
        legal_name=_text(one.get("nom_raison_sociale") or one.get("nom_complet")),
        address=_text(seat.get("adresse")),
        town=_text(seat.get("libelle_commune")).title(),
        country="FR",
        founded=_year(one.get("date_creation")),
        register=f"SIREN {number[:3]} {number[3:6]} {number[6:9]}",
    )
    if step := _FRENCH_STEPS.get(str(one.get("tranche_effectif_salarie") or "")):
        when = one.get("annee_tranche_effectif_salarie")
        found["size"] = Fact(band(step[0]), url, SURE, f"{step[1]} salariés" + (f" ({when})" if when else ""))
    return found if "legal_name" in found else {}


def _norway(number: str, get: Get) -> dict[str, Fact]:
    one = _part(get(f"{registers._BRREG}/{number}"))
    if (
        not _text(one.get("navn"))
        or one.get("slettedato")
        or one.get("konkurs")
        or _part(one.get("organisasjonsform")).get("kode", "ENK") == "ENK"
    ):
        return {}  # gone, or a private person
    seat, url = _part(one.get("forretningsadresse")), f"https://virksomhet.brreg.no/nb/oppslag/enheter/{number}"
    lines = seat.get("adresse")
    street = ", ".join(filter(None, map(_text, lines if isinstance(lines, list) else [])))
    place = f"{_text(seat.get('postnummer'))} {_text(seat.get('poststed'))}".strip()
    found = _facts(
        url,
        legal_name=_text(one["navn"]),
        address=f"{street}, {place}" if street and place else "",
        town=_text(seat.get("poststed")).title(),
        country=_text(seat.get("landkode")) or "NO",
        founded=_year(one.get("stiftelsesdato")),
        register=f"Org.nr. {number[:3]} {number[3:6]} {number[6:9]}",
    )
    if isinstance(many := one.get("antallAnsatte"), int) and many > 0:
        found["size"] = Fact(band(many), url, SURE, f"{many} ansatte")
    return found


def _czechia(number: str, get: Get) -> dict[str, Fact]:
    one = _part(get(f"{registers._ARES}/ekonomicke-subjekty/{number}"))
    form = str(one.get("pravniForma") or "101")
    if not _text(one.get("obchodniJmeno")) or one.get("datumZaniku") or form.startswith("10") or form in ("424", "425"):
        return {}  # gone, or a private person
    seat = _part(one.get("sidlo"))
    return _facts(
        f"https://ares.gov.cz/ekonomicke-subjekty?ico={number}",
        legal_name=_text(one["obchodniJmeno"]),
        address=_text(seat.get("textovaAdresa")),
        town=_text(seat.get("nazevObce")),
        country="CZ",
        founded=_year(one.get("datumVzniku")),
        register=f"IČO {number}",
    )


def _slovakia(number: str, get: Get) -> dict[str, Fact]:
    there = _rows(_part(get(f"{registers._RPO}/search?identifier={number}")).get("results"))
    one = _part(get(f"{registers._RPO}/entity/{there[0].get('id')}")) if len(there) == 1 else {}
    if one.get("termination") or not (forms := _rows(one.get("legalForms"))) or any(map(_is_a_person, forms)):
        return {}  # gone, or a private person, or it does not say which
    name = next((_text(it.get("value")) for it in _rows(one.get("fullNames")) if not it.get("validTo")), "")
    seat = next((it for it in _rows(one.get("addresses")) if not it.get("validTo")), {})
    town, codes = _text(_part(seat.get("municipality")).get("value")), seat.get("postalCodes")
    street = f"{_text(seat.get('street'))} {seat.get('buildingNumber') or seat.get('regNumber') or ''}".strip()
    place = f"{codes[0] if isinstance(codes, list) and codes else ''} {town}".strip()
    return _facts(
        f"https://rpo.statistics.sk/rpo/#search?identifier={number}",
        legal_name=name,
        address=f"{street}, {place}" if street and town else "",
        town=town,
        country="SK",
        founded=_year(one.get("establishment")),
        register=f"IČO {number}",
    )


def _is_a_person(form: dict[str, Any]) -> bool:
    """The codes 100 to 110 of the Slovak list of legal forms are those of private persons."""
    code = str(_part(form.get("value")).get("code") or "")
    return not code.isdigit() or 100 <= int(code) <= 110


def _britain(number: str, get: Get) -> dict[str, Fact]:
    number = number.zfill(8)
    one = _part(get(f"{registers._CH}/company/{number}"))
    if not _text(one.get("company_name")) or one.get("company_status") != "active":
        return {}
    seat = _part(one.get("registered_office_address"))
    place = f"{_text(seat.get('locality'))} {_text(seat.get('postal_code'))}".strip()
    return _facts(
        f"https://find-and-update.company-information.service.gov.uk/company/{number}",
        legal_name=_text(one["company_name"]),
        address=", ".join(filter(None, (_text(seat.get("address_line_1")), _text(seat.get("address_line_2")), place))),
        town=_text(seat.get("locality")),
        country="GB",
        founded=_year(one.get("date_of_creation")),
        register=f"Company No. {number}",
    )


_ASK: dict[str, Callable[[str, Get], dict[str, Fact]]] = {
    "fr": _france,
    "no": _norway,
    "cz": _czechia,
    "sk": _slovakia,
    "gb": _britain,
}
