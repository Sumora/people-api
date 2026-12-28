"""Official registers that anybody may read, asked for the company instead of the people: its name in law, number, address, year and, in France and Norway, its size.

The registers, their terms, how a website prints their numbers and how a company is found there are those of `whorunsit.registers`; the pauses between two questions too."""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from typing import Any
from urllib.parse import urlencode

from whorunsit import registers
from whorunsit.registers import Get
from whorunsit.titles import slug

from .check import LIKELY, SURE, Fact, band
from .site import Read
from .words import flat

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
        if land not in _ASK:
            continue
        its = registers.REGISTERS[land]
        printed = [re.sub(r"\D", "", found[1]) for found in its.numbers.finditer(text)]
        numbers = list(dict.fromkeys(number[:9] if land == "fr" else number for number in printed if its.valid(number)))
        if not numbers and called and land == registers._ENDINGS.get(ending):
            numbers = [its.find(website, called, {registers.fold(line) for line in lines if len(line) <= 200}, get)]
        if len(numbers) <= 3:  # more is a group that lists its companies
            return [found for number in numbers if number and (found := _ASK[land](number, get))]
    return []


def theirs(some: Sequence[dict[str, Fact]], website: str, names: Sequence[str]) -> dict[str, Fact]:
    """The one that has the company's own name, by what its website calls it or by the address of the website; nothing when none has, or two."""
    mine = {one for one in (*(slug(name) for name in names), flat(website.partition(".")[0])) if len(one) > 2}
    fits = [
        found
        for found in some
        if (its := slug(str(found["legal_name"].value)))
        and any(its == one or (min(len(its), len(one)) > 3 and (one in its or its in one)) for one in mine)
    ]
    return fits[0] if len(fits) == 1 else {}


def _facts(url: str, **values: Any) -> dict[str, Fact]:
    """The year is that of today's form of the company, and an old one may have begun long before: Michelin stands there with 1955."""
    return {field: Fact(value, url, LIKELY if field == "founded" else SURE) for field, value in values.items() if value}


def _france(number: str, get: Get) -> dict[str, Fact]:
    for one in (
        get(f"{registers._SIRENE}?{urlencode({'q': number[:9], 'minimal': 'true', 'include': 'siege', 'per_page': 1})}")
        or {}
    ).get("results", []):
        if (
            one.get("siren") != number[:9]
            or one.get("etat_administratif") != "A"
            or one.get("statut_diffusion", "O") != "O"
        ):
            return {}
        if str(one.get("nature_juridique", "")).startswith("1"):
            return {}  # a sole trader is a private person
        seat, url = one.get("siege") or {}, f"https://annuaire-entreprises.data.gouv.fr/entreprise/{number[:9]}"
        found = _facts(
            url,
            legal_name=one.get("nom_raison_sociale") or one.get("nom_complet") or "",
            address=" ".join((seat.get("adresse") or "").split()),
            town=(seat.get("libelle_commune") or "").title(),
            country="FR",
            founded=int((one.get("date_creation") or "0")[:4]),
            register=f"SIREN {number[:3]} {number[3:6]} {number[6:9]}",
        )
        if step := _FRENCH_STEPS.get(str(one.get("tranche_effectif_salarie") or "")):
            when = one.get("annee_tranche_effectif_salarie")
            found["size"] = Fact(band(step[0]), url, SURE, f"{step[1]} salariés" + (f" ({when})" if when else ""))
        return found if "legal_name" in found else {}
    return {}


def _norway(number: str, get: Get) -> dict[str, Fact]:
    one = get(f"{registers._BRREG}/{number}") or {}
    if (
        not one.get("navn")
        or one.get("slettedato")
        or one.get("konkurs")
        or (one.get("organisasjonsform") or {}).get("kode") == "ENK"
    ):
        return {}
    seat, url = one.get("forretningsadresse") or {}, f"https://virksomhet.brreg.no/nb/oppslag/enheter/{number}"
    street = ", ".join(line for line in seat.get("adresse") or [] if line)
    found = _facts(
        url,
        legal_name=one["navn"],
        address=f"{street}, {seat.get('postnummer', '')} {seat.get('poststed', '')}".strip(", ") if street else "",
        town=(seat.get("poststed") or "").title(),
        country=seat.get("landkode") or "NO",
        founded=int((one.get("stiftelsesdato") or "0")[:4]),
        register=f"Org.nr. {number[:3]} {number[3:6]} {number[6:9]}",
    )
    if (many := one.get("antallAnsatte")) and isinstance(many, int):
        found["size"] = Fact(band(many), url, SURE, f"{many} ansatte")
    return found


def _czechia(number: str, get: Get) -> dict[str, Fact]:
    one = get(f"{registers._ARES}/ekonomicke-subjekty/{number}") or {}
    if not one.get("obchodniJmeno") or one.get("datumZaniku") or str(one.get("pravniForma", "")).startswith("10"):
        return {}
    seat = one.get("sidlo") or {}
    return _facts(
        f"https://ares.gov.cz/ekonomicke-subjekty?ico={number}",
        legal_name=one["obchodniJmeno"],
        address=seat.get("textovaAdresa") or "",
        town=seat.get("nazevObce") or "",
        country="CZ",
        founded=int((one.get("datumVzniku") or "0")[:4]),
        register=f"IČO {number}",
    )


def _slovakia(number: str, get: Get) -> dict[str, Fact]:
    there = (get(f"{registers._RPO}/search?identifier={number}") or {}).get("results", [])
    if len(there) != 1 or there[0].get("termination"):
        return {}
    one = there[0]
    name = next((it["value"] for it in one.get("fullNames", []) if not it.get("validTo")), "")
    seat = next((it for it in one.get("addresses", []) if not it.get("validTo")), {})
    town = (seat.get("municipality") or {}).get("value") or ""
    street = " ".join(
        filter(None, (seat.get("street"), seat.get("buildingNumber") or str(seat.get("regNumber") or "")))
    )
    return _facts(
        f"https://rpo.statistics.sk/rpo/#search?identifier={number}",
        legal_name=name,
        address=f"{street}, {' '.join(seat.get('postalCodes') or [])} {town}" if street and town else "",
        town=town,
        country="SK",
        founded=int((one.get("establishment") or "0")[:4]),
        register=f"IČO {number}",
    )


def _britain(number: str, get: Get) -> dict[str, Fact]:
    number = number.zfill(8)
    one = get(f"{registers._CH}/company/{number}") or {}
    if not one.get("company_name") or one.get("company_status") != "active":
        return {}
    seat = one.get("registered_office_address") or {}
    street = ", ".join(
        filter(
            None,
            (
                seat.get("address_line_1"),
                seat.get("address_line_2"),
                f"{seat.get('locality', '')} {seat.get('postal_code', '')}".strip(),
            ),
        )
    )
    return _facts(
        f"https://find-and-update.company-information.service.gov.uk/company/{number}",
        legal_name=one["company_name"],
        address=street,
        town=seat.get("locality") or "",
        country="GB",
        founded=int((one.get("date_of_creation") or "0")[:4]),
        register=f"Company No. {number}",
    )


_ASK: dict[str, Callable[[str, Get], dict[str, Fact]]] = {
    "fr": _france,
    "no": _norway,
    "cz": _czechia,
    "sk": _slovakia,
    "gb": _britain,
}
