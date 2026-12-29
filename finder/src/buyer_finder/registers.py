"""Events out of official registers that anybody may ask, without an account.

    approvals(since, until)      new medicines that the FDA has approved in these days (openFDA, Drugs@FDA)
    cleared(since, until)        medical devices that it has cleared (openFDA, 510(k))
    approved(since, until)       medical devices that it has approved (openFDA, PMA)

Free, and the day is the one of the authority. They run some days behind, the one for devices up to two weeks. Yours is missing, say of tenders or of another
country? Write one function that gives `Found`s and add it to `news` below: a good first pull request."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any
from urllib.parse import quote

from people_finder import post
from signal_finder.days import given
from signal_finder.web import Found

_FDA = "https://api.fda.gov"
SECONDS = 3.5


def news(medicine: str, lands: tuple[str, ...], since: date, until: date) -> list[Found]:
    """What the registers know for a seller of this kind. They are of the United States."""
    if lands and "US" not in lands:
        return []
    asked = [approvals] * (medicine in ("drugs", "both")) + [cleared, approved] * (medicine in ("devices", "both"))
    if not asked:
        return []
    with ThreadPoolExecutor(len(asked)) as beside:
        return [one for some in beside.map(lambda ask: ask(since, until), asked) for one in some]


def _ask(path: str, search: str, most: int = 100) -> list[dict[str, Any]]:
    """The rows, or nothing: a register that does not answer costs an event and never the question."""
    url = f"{_FDA}/{path}.json?search={quote(search, safe='()[]:+')}&limit={most}"
    try:
        said = post.ask("the FDA register", url, {}, None, seconds=SECONDS, turns=1)
    except post.Trouble:
        return []
    rows = said.get("results")
    return [one for one in rows if isinstance(one, dict)] if isinstance(rows, list) else []


def _days(since: date, until: date) -> str:
    return f"[{since:%Y%m%d}+TO+{until - timedelta(days=1):%Y%m%d}]"


def approvals(since: date, until: date) -> list[Found]:
    """First approvals of new medicines. Copies of old ones (ANDA) and new labels are left out."""
    rows = _ask(
        "drug/drugsfda",
        f"submissions.submission_status_date:{_days(since, until)}+AND+submissions.submission_type:ORIG+AND+submissions.submission_status:AP",
    )
    found = []
    for row in rows:
        number = str(row.get("application_number") or "")
        its = next(
            (
                one
                for one in row.get("submissions") or []
                if isinstance(one, dict)
                and one.get("submission_type") == "ORIG"
                and one.get("submission_status") == "AP"
            ),
            {},
        )
        said = str(its.get("submission_status_date") or "")
        day = given(f"{said[:4]}-{said[4:6]}-{said[6:]}") if len(said) == 8 else None
        if not day or not since <= day < until or not number.startswith(("NDA", "BLA")):
            continue
        products = [one for one in row.get("products") or [] if isinstance(one, dict)]
        name = str((products or [{}])[0].get("brand_name") or "a new medicine").title()
        sponsor = str(row.get("sponsor_name") or "").title()
        what = str(its.get("submission_class_code_description") or "biologic").lower()
        if not sponsor or "efficacy" in what:
            continue
        found.append(
            Found(
                f"https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo={number[3:]}",
                f"FDA approves {name} of {sponsor}",
                f"FDA approves {name} of {sponsor}. The FDA approved {name} by {sponsor} on {day.isoformat()}. Kind of application: {what}.",
                day,
            )
        )
    return found


def cleared(since: date, until: date) -> list[Found]:
    """Devices of companies in the United States that the FDA has cleared: 510(k)."""
    rows = _ask("device/510k", f"decision_date:{_span(since, until)}+AND+country_code:US")
    return _devices(rows, "cfpmn/pmn", "k_number", "device_name", "cleared", since, until)


def approved(since: date, until: date) -> list[Found]:
    """Devices that it has approved: PMA. A change of an old one (a supplement) is left out."""
    rows = _ask("device/pma", f"decision_date:{_span(since, until)}+AND+NOT+_exists_:supplement_number")
    rows = [one for one in rows if not one.get("supplement_number")]
    return _devices(rows, "cfpma/pma", "pma_number", "trade_name", "approved", since, until)


def _span(since: date, until: date) -> str:
    return f"[{since}+TO+{until - timedelta(days=1)}]"


def _devices(
    rows: list[dict[str, Any]], page: str, number: str, name: str, done: str, since: date, until: date
) -> list[Found]:
    found = []
    for row in rows:
        day, company = given(row.get("decision_date")), str(row.get("applicant") or "").title()
        if not day or not company or not since <= day < until:
            continue
        what, town = str(row.get(name) or "its device"), str(row.get("city") or "").title()
        found.append(
            Found(
                f"https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/{page}.cfm?ID={row.get(number)}",
                f"FDA {done} {what} of {company}",
                f"FDA {done} {what} of {company}. The FDA {done} {what} by {company}{f' in {town}, US,' if town else ''} on {day.isoformat()}.",
                day,
            )
        )
    return found
