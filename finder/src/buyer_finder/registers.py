"""Events out of official registers that anybody may ask, without an account and without a search.

    medicines    new medicines that the FDA has approved (openFDA, Drugs@FDA)
    devices      medical devices that it has cleared or approved (openFDA, 510(k) and PMA)
    trials       trials of companies that were entered in these days and have no patients yet, phase 1 to 3 (ClinicalTrials.gov)
    grants       research grants to small companies (NIH RePORTER)
    us           contracts of the government of the United States to small businesses (USAspending.gov)
    eu           public contracts in Europe to companies that are not large (TED, Tenders Electronic Daily)
    uk           public contracts in the United Kingdom (Find a Tender, Open Government Licence)
    sec          money raised in private, Form D (SEC EDGAR), only with SEC_CONTACT: it wants to know whom to write to

The day is the one of the authority. Some run behind, the one for devices up to two weeks. Yours is missing? Write one function that gives `Story`s for the days
since, until, and add it to REGISTERS: a good first pull request."""

from __future__ import annotations

import os
import re
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any
from urllib.parse import quote
from xml.etree import ElementTree

from people_finder import post
from signal_finder.days import given

from .events import Story
from .names import short

SECONDS = 20.0
MOST_CONTRACTS = 14  # of each register and each time: their number would push out all others


def ask(name: str, since: date, until: date) -> list[Story]:
    """What one register knows of these days. Raises `post.Trouble` when it does not answer."""
    return REGISTERS[name](since, until)


def names() -> list[str]:
    """Those that can be asked here."""
    return [name for name in REGISTERS if name != "sec" or os.environ.get("SEC_CONTACT")]


def _rows(said: dict[str, Any], where: str) -> list[dict[str, Any]]:
    rows = said.get(where)
    return [one for one in rows if isinstance(one, dict)] if isinstance(rows, list) else []


def _name(name: str) -> str:
    """BOLT WORKS, INC. is Bolt Works."""
    name = short(" ".join(name.split()).strip(" ."))
    small = {"Of", "And", "The", "For", "In"}
    if not name.isupper():
        return name
    words = [word if len(word) < 4 and not word.isalpha() else word.title() for word in name.split()]
    return " ".join(word.lower() if at and word in small else word for at, word in enumerate(words))


def _money(amount: Any, sign: str) -> str:
    """ "2.4 million USD": short, for it is read by people."""
    try:
        number = float(amount)
    except (TypeError, ValueError):
        return ""
    return f"{number / 1e6:.1f} million {sign}" if number >= 1e6 else f"{number:,.0f} {sign}"


# The FDA of the United States.

_FDA = "https://api.fda.gov"


def _fda(path: str, search: str, most: int = 100) -> dict[str, Any]:
    url = f"{_FDA}/{path}.json?search={quote(search, safe='()[]:+')}&limit={most}"
    try:
        return post.ask("the FDA register", url, {}, None, seconds=SECONDS, turns=2)
    except post.Trouble as trouble:
        if trouble.status == 404:  # so it says "nothing"
            return {}
        raise


def _before(path: str, search: str) -> str:
    """How many it has had before: a first product changes a company, the tenth does not."""
    try:
        number = int(_fda(path, search, 1).get("meta", {}).get("results", {}).get("total", 0))
    except (post.Trouble, TypeError, ValueError, AttributeError):
        return ""
    return (
        " It is the first of this company in the register."
        if number < 2
        else f" The register has {number - 1} older ones of this company, so it is not its first."
    )


def medicines(since: date, until: date) -> list[Story]:
    """First approvals of new medicines. Copies of old ones (ANDA) and new labels are left out."""
    days = f"[{since:%Y%m%d}+TO+{until - timedelta(days=1):%Y%m%d}]"
    said = _fda(
        "drug/drugsfda",
        f"submissions.submission_status_date:{days}+AND+submissions.submission_type:ORIG+AND+submissions.submission_status:AP",
    )
    found = []
    for row in _rows(said, "results"):
        number, sponsor = str(row.get("application_number") or ""), str(row.get("sponsor_name") or "")
        its = next(
            (
                one
                for one in _rows(row, "submissions")
                if one.get("submission_type") == "ORIG" and one.get("submission_status") == "AP"
            ),
            {},
        )
        day = str(its.get("submission_status_date") or "")
        when = given(f"{day[:4]}-{day[4:6]}-{day[6:]}") if len(day) == 8 else None
        what = str(its.get("submission_class_code_description") or "biologic").lower()
        if not when or not since <= when < until or not number.startswith(("NDA", "BLA")) or not sponsor:
            continue
        if "efficacy" in what or "bioequiv" in what:
            continue
        product = str((_rows(row, "products") or [{}])[0].get("brand_name") or "a new medicine").title()
        company = _name(sponsor)
        told = f"The FDA approved {product} by {company} on {when}. Kind of application: {what}."
        found.append(
            Story(
                company,
                f"{company} received the FDA's approval for its medicine {product}.",
                "approval",
                f"https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo={number[3:]}",
                f"FDA approves {product} of {company}",
                told + _before("drug/drugsfda", f'sponsor_name:"{sponsor}"'),
                when.isoformat(),
                "",
                "",
                "Drugs@FDA",
            )
        )
    return found


def devices(since: date, until: date) -> list[Story]:
    """Devices that it has cleared, or approved for the first time: a change of an old approval (a supplement) is left out."""
    span = f"[{since}+TO+{until - timedelta(days=1)}]"
    cleared = _rows(_fda("device/510k", f"decision_date:{span}+AND+country_code:US"), "results")
    approved = _rows(_fda("device/pma", f"decision_date:{span}+AND+NOT+_exists_:supplement_number"), "results")
    return [
        *_devices(cleared, "device/510k", "cfpmn/pmn", "k_number", "device_name", "cleared", since, until),
        *_devices(
            [one for one in approved if not one.get("supplement_number")],
            "device/pma",
            "cfpma/pma",
            "pma_number",
            "trade_name",
            "approved",
            since,
            until,
        ),
    ]


def _devices(
    rows: list[dict[str, Any]],
    path: str,
    page: str,
    number: str,
    name: str,
    done: str,
    since: date,
    until: date,
) -> list[Story]:
    def told(row: dict[str, Any]) -> Story | None:
        day, applicant = given(row.get("decision_date")), str(row.get("applicant") or "")
        if not day or not applicant or not since <= day < until:
            return None
        company, what = _name(applicant), str(row.get(name) or "its device")
        town = str(row.get("city") or "").title()
        return Story(
            company,
            f"{company} had its device {what} {done} by the FDA.",
            "approval",
            f"https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/{page}.cfm?ID={row.get(number)}",
            f"FDA {done} {what} of {company}",
            f"The FDA {done} {what} by {company}{f' in {town}' if town else ''} on {day}."
            + _before(path, f'applicant:"{applicant}"'),
            day.isoformat(),
            str(row.get("country_code") or "US"),
            "",
            "FDA",
        )

    with ThreadPoolExecutor(6) as beside:
        return [one for one in beside.map(told, rows) if one]


# Trials and grants.


def trials(since: date, until: date) -> list[Story]:
    """https://clinicaltrials.gov/data-api/api ; what companies have entered, not universities. One that has patients already has its clinics and its helpers too."""
    asked = (
        f"AREA[StudyFirstPostDate]RANGE[{since},{until - timedelta(days=1)}] AND AREA[LeadSponsorClass]INDUSTRY AND "
        "AREA[OverallStatus]NOT_YET_RECRUITING AND (AREA[Phase]PHASE1 OR AREA[Phase]PHASE2 OR AREA[Phase]PHASE3) AND AREA[StudyType]INTERVENTIONAL"
    )
    fields = "NCTId,BriefTitle,LeadSponsorName,StudyFirstPostDate,Phase,Condition,LocationCountry,EnrollmentCount,InterventionName"
    url = f"https://clinicaltrials.gov/api/v2/studies?format=json&pageSize=200&filter.advanced={quote(asked)}&fields={fields}"
    found = []
    for study in _rows(post.ask("ClinicalTrials.gov", url, {}, None, seconds=SECONDS, turns=2), "studies"):
        its = study.get("protocolSection") or {}
        try:
            number = its["identificationModule"]["nctId"]
            sponsor = _name(its["sponsorCollaboratorsModule"]["leadSponsor"]["name"])
            day = given(its["statusModule"]["studyFirstPostDateStruct"]["date"])
            phases = [one.removeprefix("PHASE") for one in its["designModule"]["phases"] if one != "NA"]
            what = its["conditionsModule"]["conditions"][0]
        except (KeyError, IndexError, TypeError):
            continue
        if not day or not phases or not since <= day < until:
            continue
        drugs = [str(one.get("name")) for one in (its.get("armsInterventionsModule") or {}).get("interventions") or []]
        drug = next((one for one in drugs if "placebo" not in one.lower()), "its product")
        lands = sorted(
            {
                str(one.get("country"))
                for one in (its.get("contactsLocationsModule") or {}).get("locations") or []
                if one.get("country")
            }
        )
        people = (its["designModule"].get("enrollmentInfo") or {}).get("count")
        phase = "/".join(phases)
        found.append(
            Story(
                sponsor,
                f"{sponsor} registered a new Phase {phase} trial of {drug} in {what}.",
                "other",
                f"https://clinicaltrials.gov/study/{number}",
                str(its["identificationModule"].get("briefTitle") or "")[:180],
                f"{sponsor} registered the Phase {phase} trial of {drug} in {what} on {day}, planned with {people} patients"
                + (f" in {', '.join(lands[:8])}." if lands else ", clinics not named yet."),
                day.isoformat(),
                "",
                "",
                "ClinicalTrials.gov",
            )
        )
    return found


def grants(since: date, until: date) -> list[Story]:
    """https://api.reporter.nih.gov ; the programmes for small companies (SBIR, STTR), new ones and not the next year of an old one."""
    body = {
        "criteria": {
            "award_notice_date": {"from_date": since.isoformat(), "to_date": (until - timedelta(days=1)).isoformat()},
            "activity_codes": ["R41", "R42", "R43", "R44", "SB1", "U43", "U44"],
            "award_types": ["1", "2"],
        },
        "include_fields": ["ProjectTitle", "Organization", "AwardAmount", "AwardNoticeDate", "ProjectDetailUrl"],
        "limit": 100,
    }
    found = []
    for row in _rows(post.ask("NIH RePORTER", "https://api.reporter.nih.gov/v2/projects/search", {}, body, seconds=SECONDS, turns=2), "results"):  # fmt: skip
        its = row.get("organization") or {}
        day, company = given(str(row.get("award_notice_date") or "")[:10]), _name(str(its.get("org_name") or ""))
        amount = _money(row.get("award_amount"), "USD")
        if not day or not company or not amount or not since <= day < until or not row.get("project_detail_url"):
            continue
        title = str(row.get("project_title") or "").strip()
        found.append(
            Story(
                company,
                f"{company} won a research grant of {amount} from the US National Institutes of Health.",
                "funding",
                str(row["project_detail_url"]),
                title[:180],
                f"The NIH granted {amount} to {company} in {str(its.get('org_city') or '').title()} on {day}, by its programme for small companies, for: {title}.",
                day.isoformat(),
                "US",
                "",
                "NIH RePORTER",
            )
        )
    return found


# Public contracts.


def us_contracts(since: date, until: date) -> list[Story]:
    """https://api.usaspending.gov ; the largest new ones to small businesses, without those of the military, that come 90 days late."""
    body = {
        "filters": {
            "time_period": [
                {
                    "start_date": since.isoformat(),
                    "end_date": (until - timedelta(days=1)).isoformat(),
                    "date_type": "new_awards_only",
                }
            ],
            "award_type_codes": ["A", "B", "C", "D"],
            "award_amounts": [{"lower_bound": 1_000_000, "upper_bound": 60_000_000}],
            "recipient_type_names": ["small_business"],
        },
        "fields": ["Award ID", "Recipient Name", "Award Amount", "Base Obligation Date", "Awarding Agency", "Description", "NAICS", "Recipient Location"],
        "sort": "Award Amount",
        "order": "desc",
        "limit": 60,
        "page": 1,
    }  # fmt: skip
    url = "https://api.usaspending.gov/api/v2/search/spending_by_award/"
    found: dict[str, Story] = {}
    for row in _rows(post.ask("USAspending", url, {}, body, seconds=SECONDS, turns=2), "results"):
        day, company = given(row.get("Base Obligation Date")), _name(str(row.get("Recipient Name") or ""))
        amount, page = _money(row.get("Award Amount"), "USD"), str(row.get("generated_internal_id") or "")
        if not day or not company or not amount or not page or not since <= day < until or re.search("redacted|misc", company, re.I):  # fmt: skip
            continue
        office, trade = str(row.get("Awarding Agency") or ""), str((row.get("NAICS") or {}).get("description") or "")
        town = str((row.get("Recipient Location") or {}).get("city_name") or "").title()
        found.setdefault(
            company,
            Story(
                company,
                f"{company} won a contract of {amount} from the {office}.",
                "customer",
                f"https://www.usaspending.gov/award/{quote(page)}",
                f"Contract of {amount} to {company}",
                f"The {office} of the United States gave {company}, a small business in {town}, a contract of {amount} on {day}. Trade: {trade.lower()}. {str(row.get('Description') or '').capitalize()[:300]}",
                day.isoformat(),
                "US",
                "",
                "USAspending",
            ),
        )
    return list(found.values())[:MOST_CONTRACTS]


_THREE = {"AUT": "AT", "BEL": "BE", "BGR": "BG", "HRV": "HR", "CYP": "CY", "CZE": "CZ", "DNK": "DK", "EST": "EE", "FIN": "FI", "FRA": "FR", "DEU": "DE", "GRC": "GR", "HUN": "HU",
          "IRL": "IE", "ITA": "IT", "LVA": "LV", "LTU": "LT", "LUX": "LU", "MLT": "MT", "NLD": "NL", "NOR": "NO", "POL": "PL", "PRT": "PT", "ROU": "RO", "SVK": "SK", "SVN": "SI",
          "ESP": "ES", "SWE": "SE", "CHE": "CH", "GBR": "GB", "ISL": "IS"}  # fmt: skip


def eu_contracts(since: date, until: date) -> list[Story]:
    """https://docs.ted.europa.eu/api ; one winner that is not large, with a website, and a contract worth a million or more."""
    body = {
        "query": f"notice-type=can-standard AND publication-date>={since:%Y%m%d} AND winner-size IN (small medium) AND tender-value>=1500000 AND tender-value<=60000000 AND tender-value-cur=EUR",
        "fields": ["publication-number", "publication-date", "winner-name", "winner-internet-address", "winner-country", "winner-size", "notice-title", "buyer-name", "tender-value"],
        "limit": 100,
        "page": 1,
    }  # fmt: skip
    found: dict[str, Story] = {}
    for row in _rows(post.ask("TED", "https://api.ted.europa.eu/v3/notices/search", {}, body, seconds=SECONDS, turns=2), "notices"):  # fmt: skip
        day = given(str(row.get("publication-date") or "")[:10])
        winners = next(iter((row.get("winner-name") or {}).values()), [])
        sites, values = row.get("winner-internet-address") or [], row.get("tender-value") or []
        if not day or len(winners) != 1 or not sites or len(set(values)) != 1 or not since <= day < until:
            continue
        company, amount = _name(str(winners[0])), _money(values[0], "EUR")
        title = str((row.get("notice-title") or {}).get("eng") or "")
        office = str(next(iter((row.get("buyer-name") or {}).values()), [""])[0])[:90]
        land = _THREE.get(str((row.get("winner-country") or [""])[0]), "")
        number, size = str(row.get("publication-number")), str((row.get("winner-size") or [""])[0])
        found.setdefault(
            company,
            Story(
                company,
                f"{company} won a public contract of {amount} from {office}.",
                "customer",
                f"https://ted.europa.eu/en/notice/-/detail/{number}",
                title[:180],
                f"{office} gave {company}, by the notice a {size} company, a contract of {amount}, published on {day}. {title[:260]}",
                day.isoformat(),
                land,
                re.sub(r"^(?:https?://)?(?:www\.)?|/.*$", "", str(sites[0]).lower()),
                "TED",
            ),
        )
    return list(found.values())[:MOST_CONTRACTS]


def uk_contracts(since: date, until: date) -> list[Story]:
    """https://www.find-tender.service.gov.uk/apidocumentation ; contains public sector information licensed under the Open Government Licence v3.0."""
    since = max(since, until - timedelta(days=9))
    url = (
        "https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?stages=award&limit=100"
        f"&updatedFrom={since}T00:00:00&updatedTo={until - timedelta(days=1)}T00:00:00"
    )
    found: dict[str, Story] = {}
    for row in _rows(post.ask("Find a Tender", url, {}, None, seconds=SECONDS, turns=2), "releases"):
        day, tender = given(str(row.get("date") or "")[:10]), row.get("tender") or {}
        awards = [one for one in _rows(row, "awards") if one.get("suppliers")]
        if not day or len(awards) != 1 or len(awards[0]["suppliers"]) != 1 or not since <= day < until:
            continue
        supplier = awards[0]["suppliers"][0]
        its = next((one for one in _rows(row, "parties") if one.get("id") == supplier.get("id")), {})
        value = awards[0].get("value") or next((one.get("value") for one in _rows(row, "contracts") if one.get("value")), None) or tender.get("value") or {}  # fmt: skip
        amount = _money(value.get("amount") or value.get("amountGross"), str(value.get("currency") or "GBP"))
        size = str((its.get("details") or {}).get("scale") or "")
        if size == "large" or not amount or float(value.get("amount") or value.get("amountGross") or 0) < 500_000:
            continue
        company, title = _name(str(supplier.get("name") or "")), str(tender.get("title") or "")
        office = str((row.get("buyer") or {}).get("name") or "a public office")
        site = str((its.get("details") or {}).get("url") or "")
        found.setdefault(
            company,
            Story(
                company,
                f"{company} won a public contract of {amount} from {office}.",
                "customer",
                f"https://www.find-tender.service.gov.uk/Notice/{row.get('id')}",
                title[:180],
                f"{office} gave {company}{f', a {size} company,' if size else ''} a contract of {amount}, published on {day}: {title}. {str(tender.get('description') or '')[:260]}",
                day.isoformat(),
                "GB",
                re.sub(r"^(?:https?://)?(?:www\.)?|/.*$", "", site.lower()),
                "Find a Tender",
            ),
        )
    return list(found.values())[:MOST_CONTRACTS]


# Money raised in private.


def form_d(since: date, until: date) -> list[Story]:
    """https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data ; the newest notices of money raised, without funds and buildings. The
    SEC wants a name and an address of whoever asks: SEC_CONTACT, such as "Acme admin@acme.com". Without it this register is left out."""
    contact = os.environ.get("SEC_CONTACT", "")
    if not contact:
        return []
    who = {"User-Agent": contact, "Accept": "application/xml"}
    atom = "{http://www.w3.org/2005/Atom}"
    listed = post.text("SEC EDGAR", "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=D&owner=include&count=100&output=atom", who, SECONDS)  # fmt: skip
    found: dict[str, Story] = {}
    for entry in ElementTree.fromstring(listed).iter(f"{atom}entry"):
        link = entry.find(f"{atom}link")
        page, day = link.get("href", "") if link is not None else "", given((entry.findtext(f"{atom}updated") or "")[:10])  # fmt: skip
        if not (entry.findtext(f"{atom}title") or "").startswith("D - ") or not day or not since <= day < until:
            continue
        if not re.match(r"https://www\.sec\.gov/Archives/edgar/data/[\w/.-]+$", page) or len(found) >= 30:
            continue
        try:
            its = ElementTree.fromstring(post.text("SEC EDGAR", f"{page.rsplit('/', 1)[0]}/primary_doc.xml", who, SECONDS))  # fmt: skip
        except (post.Trouble, ElementTree.ParseError):
            continue
        company, trade = _name(its.findtext(".//primaryIssuer/entityName") or ""), its.findtext(".//industryGroupType") or ""  # fmt: skip
        sold, first = its.findtext(".//totalAmountSold") or "", its.findtext(".//dateOfFirstSale/value") or ""
        amount = _money(sold, "USD")
        if not company or not amount or float(sold) < 500_000 or re.search("fund|estate|reit|bank|oil", trade, re.I):
            continue
        # The first sale is the event; the notice may come long after it.
        if (its.findtext(".//isAmendment") or "").lower() == "true" or not (sold_on := given(first)) or sold_on < since:
            continue
        town = (its.findtext(".//issuerAddress/city") or "").title()
        state = its.findtext(".//issuerAddress/stateOrCountryDescription") or ""
        found.setdefault(
            company,
            Story(
                company,
                f"{company} raised {amount} by a sale of shares or notes.",
                "funding",
                page,
                f"Form D of {company}",
                f"{company} in {town}, {state.title()}, told the SEC that it has raised {amount}; first sale on {sold_on}. Trade: {trade}.",
                sold_on.isoformat(),
                "US",
                "",
                "SEC EDGAR",
            ),
        )
    return list(found.values())


REGISTERS: dict[str, Callable[[date, date], list[Story]]] = {
    "medicines": medicines,
    "devices": devices,
    "trials": trials,
    "grants": grants,
    "us": us_contracts,
    "eu": eu_contracts,
    "uk": uk_contracts,
    "sec": form_d,
}
