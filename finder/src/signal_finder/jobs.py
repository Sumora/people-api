"""Open jobs, from the public job boards that companies use, and only from the one its own website links.

One signal for all of them: how many, for what work, and how many are new. The day is the one on which the board says a job was published."""

from __future__ import annotations

import json
import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Any
from urllib.parse import quote, unquote

from people_finder.question import fold, host

from .days import given, said
from .passages import _inside, blocks, plain


@dataclass(frozen=True)
class Job:
    title: str
    url: str
    day: date
    place: str = ""
    team: str = ""


@dataclass(frozen=True)
class Board:
    """One company's page at one of the services below."""

    service: str
    name: str

    @property
    def data(self) -> str:
        return (
            f"https://{self.name}/jobs.rss"
            if "." in self.name and self.service == "teamtailor"
            else SERVICES[self.service][1].format(quote(self.name, safe=""))
        )

    @property
    def page(self) -> str:
        return (
            f"https://{self.name}/jobs"
            if "." in self.name and self.service == "teamtailor"
            else SERVICES[self.service][2].format(quote(self.name, safe=""))
        )


_NAME = r"([A-Za-z0-9][A-Za-z0-9_.%-]{1,63})"
_UNDER = r"https?://([a-z0-9][a-z0-9-]{1,62})"
#: How a link to the board looks, where its open jobs stand as data, and the page for people. A service is missing? Send a pull request.
SERVICES: dict[str, tuple[re.Pattern[str], str, str]] = {
    "greenhouse": (
        re.compile(rf"(?:boards|job-boards|boards-api)(?:\.eu)?\.greenhouse\.io/(?:embed/job_board(?:/js)?\?for=|v1/boards/)?(?!embed|v1){_NAME}", re.I),
        "https://boards-api.greenhouse.io/v1/boards/{}/jobs",
        "https://job-boards.greenhouse.io/{}",
    ),
    "lever": (re.compile(rf"(?:jobs|api)\.lever\.co/(?:v0/postings/)?(?!v0){_NAME}", re.I), "https://api.lever.co/v0/postings/{}?mode=json", "https://jobs.lever.co/{}"),
    "lever.eu": (re.compile(rf"(?:jobs|api)\.eu\.lever\.co/(?:v0/postings/)?(?!v0){_NAME}", re.I), "https://api.eu.lever.co/v0/postings/{}?mode=json", "https://jobs.eu.lever.co/{}"),
    "ashby": (re.compile(rf"(?:jobs\.ashbyhq\.com|api\.ashbyhq\.com/posting-api/job-board)/{_NAME}", re.I), "https://api.ashbyhq.com/posting-api/job-board/{}", "https://jobs.ashbyhq.com/{}"),
    "workable": (re.compile(rf"apply\.workable\.com/(?!api|j/){_NAME}", re.I), "https://apply.workable.com/api/v1/widget/accounts/{}", "https://apply.workable.com/{}/"),
    "recruitee": (re.compile(rf"{_UNDER}\.recruitee\.com", re.I), "https://{}.recruitee.com/api/offers/", "https://{}.recruitee.com/"),
    "personio": (re.compile(rf"{_UNDER}\.jobs\.personio\.de", re.I), "https://{}.jobs.personio.de/xml", "https://{}.jobs.personio.de/"),
    "personio.com": (re.compile(rf"{_UNDER}\.jobs\.personio\.com", re.I), "https://{}.jobs.personio.com/xml", "https://{}.jobs.personio.com/"),
    "teamtailor": (re.compile(rf"{_UNDER}\.teamtailor\.com", re.I), "https://{}.teamtailor.com/jobs.rss", "https://{}.teamtailor.com/jobs"),
    "smartrecruiters": (re.compile(rf"(?:careers|jobs|api)\.smartrecruiters\.com/(?:v1/companies/)?(?!v1|oneclick|my-applications){_NAME}", re.I),
                        "https://api.smartrecruiters.com/v1/companies/{}/postings?limit=100", "https://careers.smartrecruiters.com/{}"),
}  # fmt: skip
_NO_NAME = frozenset(
    [
        "www",
        "app",
        "help",
        "support",
        "api",
        "careers",
        "jobs",
        "embed",
        "blog",
        "js",
        "assets",
        "static",
        "cdn",
        "developers",
        "status",
        "about",
        "privacy",
        "terms",
    ]
)

#: What a title is about; the first that fits. "Sales Engineer" sells.
KINDS = (
    ("recruiting and HR", r"recruit\w*|talent|human resources|\bhr\b|people (?:ops|operations|partner|and culture|business)|personal(?:referent|leiter)\w*"),
    ("legal and compliance", r"legal|counsel|lawyer|attorney|\w*complian\w*|paralegal|\baml\b|\bafc\b|\bkyc\w*|regulatory|jurist\w*"),
    ("sales", r"\bcro\b|revenue officer|\bsales|account executive|business develop\w*|\b[bs]dr\b|account manager|partnerships?|vertrieb\w*|verkauf\w*|commercial\w*|ventas|vendas|commerciale?\b|key account"),
    ("customer service", r"customer (?:success|support|service|care|experience|operations)|support (?:agent|engineer|specialist)|help ?desk|kundenservice|kundenbetreu\w*"),
    ("marketing", r"\bcmo\b|market(?:ing|er)|\bseo\b|content|\bbrand|social media|demand gen\w*|communications?\b|copywriter|\bgrowth\b|public relations|\bpr\b"),
    ("finance", r"\bcfo\b|financ\w*|account(?:ant|ing|s payable|s receivable)|controll(?:er|ing)|bookkeep\w*|payroll|\btax\b|audit\w*|\bfp&a\b|treasury|actuar\w*|buchhalt\w*|comptab\w*"),
    ("product", r"product (?:manager|owner|lead|director|management)|head of product|\bpm\b"),
    ("design", r"design(?:er)?\b|\bux\b|\bui\b"),
    ("data and AI", r"\bdata\b|analytics|machine learning|\bml\b|\bai\b|scientist|research(?:er)?\b"),
    ("engineering", r"\bcto\b|engineer\w*|developer|devops|\bsre\b|software|back-?end|front-?end|full[- ]?stack|programmer|architect|\bqa\b|security|entwickler\w*|informatik\w*|infrastructure|\bit\b"),
    ("care and health", r"nurse|doctor|physician|therapist|caregiver|\bcarer|pharmac\w*|dentist|clinic\w*|pflege\w*|infirmi\w*|m[ée]decin|[äa]rzt\w*|medical"),
    ("operations", r"\bcoo\b|operations|operator|logisti\w*|warehouse|supply chain|procurement|buyer|facilit\w*|office manager|admin\w*|assistant|store|driver|technician|mechanic|production|manufactur\w*|project manager|program manager|planning|lager\w*"),
    ("legal and compliance", r"\brisk\b|fraud"),
)  # fmt: skip
_KINDS = tuple((name, re.compile(rf"(?<!\w)(?:{words})", re.I)) for name, words in KINDS)
#: Why that matters to somebody who sells to them.
WHY = {
    "recruiting and HR": "A company that hires recruiters plans to hire many others, and has to choose the tools and partners for that now.",
    "sales": "More people in sales need contacts, tools and training, and somebody there has a budget for growth.",
    "customer service": "More people in customer service means more customers, and a need for tools and training that keep up.",
    "marketing": "A growing marketing team has a budget to spend and is about to choose tools, agencies and channels.",
    "finance": "New people in finance often review tools, suppliers and contracts in their first months.",
    "legal and compliance": "New work in legal and compliance shows new markets or rules to deal with, often with outside help.",
    "product": "New people in product mean new projects are being planned, and what they need is decided early.",
    "design": "A growing design team shows that a product or brand is being rebuilt.",
    "data and AI": "Hiring for data and AI shows where the money goes next, and such teams choose their tools early.",
    "engineering": "More engineers mean more projects, and a need for tools, equipment and help until the jobs are filled.",
    "care and health": "Open jobs in care are hard to fill, so help with staff, planning and relief is welcome.",
    "operations": "More people in operations shows more work to be done, and a need for equipment, software and helping hands.",
    "": "A company that adds people has work and money for it, and needs equipment, tools and services for them.",
}
_NO_JOB = re.compile(
    r"general application|open application|speculative|spontaneous|initiativ|candidatura (?:espont|abierta|libre)|candidature (?:spontan|libre)|talent (?:pool|community|network)|"
    r"future (?:opportunit|opening)|don'?t see|can'?t find|autocandidatura|open sollicitatie|expression of interest|join our",
    re.I,
)


def boards(text: str, url: str = "") -> list[Board]:
    """Every board a page links to, each once. A page of jobs that Teamtailor makes stands at an address of the company's own."""
    found: dict[tuple[str, str], Board] = {}
    if "teamtailor-cdn.com" in text and re.search(r"/(?:jobs|departments)\b", text):
        found["teamtailor", ""] = Board("teamtailor", host(url))
    text = text.replace("\\/", "/").replace("\\u002F", "/")[:4_000_000]
    for service, (link, _, _) in SERVICES.items():
        for one in link.finditer(text):
            name = unquote(one[1]).rstrip(".")
            if name.lower() not in _NO_NAME and not name.lower().endswith((".js", ".css", ".png")):
                found.setdefault((service, name.lower()), Board(service, name))
    return list(found.values())


def its_board(found: list[Board], names: Iterable[str], alone: bool) -> Board | None:
    """The one that carries the company's name. Another one counts only when it is the only one, on the company's own page for jobs: an investor's page
    links the boards of others."""
    own = [bare for name in names if len(bare := re.sub(r"[^a-z0-9]", "", fold(name))) > 2]
    alike = [one for one in found if any(_alike(re.sub(r"[^a-z0-9]", "", fold(one.name)), name) for name in own)]
    if alike:
        return alike[0]
    return found[0] if alone and len({one.name.lower() for one in found}) == 1 else None


def _alike(board: str, name: str) -> bool:
    return board.startswith(name) or (len(board) > 3 and name.startswith(board))


def open_jobs(board: Board, text: str) -> list[Job]:
    """What the board's data says, without the "write to us anyway" of many companies."""
    try:
        rows = list(_rows(board, text))
    except (ValueError, KeyError, TypeError, AttributeError):
        return []
    found = []
    for title, url, day, place, team in rows:
        title, day = " ".join(str(title or "").split()), given(day)
        if title and day and not _NO_JOB.search(title):
            found.append(Job(title[:120], str(url or board.page), day, str(place or "")[:60], str(team or "")[:60]))
    return found


def _rows(board: Board, text: str) -> Iterable[tuple[Any, Any, Any, Any, Any]]:
    service = board.service.partition(".")[0]
    if service == "ashby":
        for one in json.loads(text)["jobs"]:
            if one.get("isListed", True):
                yield (
                    one["title"],
                    one.get("jobUrl"),
                    one.get("publishedAt"),
                    one.get("location"),
                    one.get("department"),
                )
    elif service == "greenhouse":
        for one in json.loads(text)["jobs"]:
            yield (
                one["title"],
                one.get("absolute_url"),
                one.get("first_published"),
                (one.get("location") or {}).get("name"),
                "",
            )
    elif service == "lever":
        for one in json.loads(text):
            about = one.get("categories") or {}
            yield one["text"], one.get("hostedUrl"), one.get("createdAt"), about.get("location"), about.get("team")
    elif service == "workable":
        for one in json.loads(text)["jobs"]:
            yield (
                one["title"],
                one.get("url"),
                one.get("published_on") or one.get("created_at"),
                one.get("city"),
                one.get("department"),
            )
    elif service == "recruitee":
        for one in json.loads(text)["offers"]:
            yield (
                one["title"],
                one.get("careers_url"),
                str(one.get("published_at") or one.get("created_at") or "")[:10],
                one.get("city"),
                one.get("department"),
            )
    elif service == "smartrecruiters":
        for one in json.loads(text)["content"]:
            yield (
                one["name"],
                f"https://jobs.smartrecruiters.com/{board.name}/{one['id']}",
                one.get("releasedDate"),
                (one.get("location") or {}).get("city"),
                (one.get("department") or {}).get("label"),
            )
    elif service == "personio":
        for block in blocks(text, "position"):
            yield (
                plain(_inside(block, "name")),
                f"{board.page}job/{_inside(block, 'id')}",
                _inside(block, "createdat")[:10],
                plain(_inside(block, "office")),
                plain(_inside(block, "department")),
            )
    elif service == "teamtailor":
        for block in blocks(text, "item"):
            yield (
                plain(_inside(block, "title")),
                _inside(block, "link"),
                _inside(block, "pubdate"),
                plain(_inside(block, "tt:city")),
                plain(_inside(block, "tt:department")),
            )


def kind_of(job: Job) -> str:
    return next((name for name, words in _KINDS if words.search(job.title)), "") or next(
        (name for name, words in _KINDS if words.search(job.team)), ""
    )


def hiring(jobs: list[Job], since: date, until: date) -> tuple[str, str, date, Job] | None:
    """What to say of them, why it matters, the day of the newest job, and that job. None when nothing is new."""
    days = Counter(one.day for one in jobs)
    again = {
        day for day, number in days.items() if number >= 10 and number > len(jobs) / 5
    }  # the board was put out again
    new = [one for one in jobs if since <= one.day <= until and one.day not in again]
    new.sort(key=lambda one: one.day, reverse=True)
    if not new:
        return None
    kinds = Counter(kind_of(one) for one in new)
    first = kinds.most_common(1)[0][0]
    named = [(name, number) for name, number in kinds.most_common() if name][:3]
    whole = Counter(kind_of(one) for one in jobs)
    oldest = said(min(one.day for one in new))
    others = len(new) - sum(number for _, number in named)
    if len(jobs) == 1:
        what = f"is looking for {_a(new[0].title)}, published on {said(new[0].day)}"
    elif len(new) == 1:
        what = f"has {len(jobs)} open jobs and published a new one on {said(new[0].day)}: {new[0].title}"
    elif len(whole) == 1 and first:
        what = f"is hiring {len(jobs)} people in {first}, {_all_of(len(new), len(jobs))} published since {oldest}"
    else:
        what = f"has {len(jobs)} open jobs, {_all_of(len(new), len(jobs))} published since {oldest}"
        if named:
            what += ": " + _list(
                [f"{number} in {name}" for name, number in named] + [f"{others} in other work"] * bool(others)
            )
    return what, WHY[first], new[0].day, new[0]


def _all_of(some: int, everything: int) -> str:
    return "all" if some == everything else str(some)


def _a(title: str) -> str:
    return f"{'an' if title[:1].lower() in 'aeio' else 'a'} {title}"


def _list(some: list[str]) -> str:
    return some[0] if len(some) == 1 else f"{', '.join(some[:-1])} and {some[-1]}"
