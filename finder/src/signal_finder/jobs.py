"""Open jobs, from the public job boards that companies use, and only from the one its own website links.

One signal for all of them: how many, how many are new, and in which teams, by the names that the board itself gives them. The day is the one on which the board
says a job was published."""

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
    team: str = ""  # as the board calls it


@dataclass(frozen=True)
class Board:
    """One company's page at one of the services below."""

    service: str
    name: str

    @property
    def data(self) -> str:
        return (
            f"https://{self.name}/jobs.rss?per_page=500"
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
        "https://boards-api.greenhouse.io/v1/boards/{}/departments",
        "https://job-boards.greenhouse.io/{}",
    ),
    "lever": (re.compile(rf"(?:jobs|api)\.lever\.co/(?:v0/postings/)?(?!v0){_NAME}", re.I), "https://api.lever.co/v0/postings/{}?mode=json", "https://jobs.lever.co/{}"),
    "lever.eu": (re.compile(rf"(?:jobs|api)\.eu\.lever\.co/(?:v0/postings/)?(?!v0){_NAME}", re.I), "https://api.eu.lever.co/v0/postings/{}?mode=json", "https://jobs.eu.lever.co/{}"),
    "ashby": (re.compile(rf"(?:jobs\.ashbyhq\.com|api\.ashbyhq\.com/posting-api/job-board)/{_NAME}", re.I), "https://api.ashbyhq.com/posting-api/job-board/{}", "https://jobs.ashbyhq.com/{}"),
    "workable": (re.compile(rf"apply\.workable\.com/(?!api|j/){_NAME}", re.I), "https://apply.workable.com/api/v1/widget/accounts/{}", "https://apply.workable.com/{}/"),
    "recruitee": (re.compile(rf"{_UNDER}\.recruitee\.com", re.I), "https://{}.recruitee.com/api/offers/", "https://{}.recruitee.com/"),
    "personio": (re.compile(rf"{_UNDER}\.jobs\.personio\.de", re.I), "https://{}.jobs.personio.de/xml", "https://{}.jobs.personio.de/"),
    "personio.com": (re.compile(rf"{_UNDER}\.jobs\.personio\.com", re.I), "https://{}.jobs.personio.com/xml", "https://{}.jobs.personio.com/"),
    "teamtailor": (re.compile(rf"{_UNDER}\.teamtailor\.com", re.I), "https://{}.teamtailor.com/jobs.rss?per_page=500", "https://{}.teamtailor.com/jobs"),
    "smartrecruiters": (re.compile(rf"(?:careers|jobs|api)\.smartrecruiters\.com/(?:v1/companies/)?(?!v1|oneclick|my-applications){_NAME}", re.I),
                        "https://api.smartrecruiters.com/v1/companies/{}/postings?limit=100", "https://careers.smartrecruiters.com/{}"),
}  # fmt: skip
#: What stands in every link to a board of this service. Most pages have none of them, and to look for a word in a page of some megabytes takes a
#: hundredth of the time that a pattern takes.
_IN_ITS_LINKS = {
    "greenhouse": ".greenhouse.io/",
    "lever": ".lever.co/",
    "lever.eu": ".eu.lever.co/",
    "ashby": ".ashbyhq.com/",
    "workable": "apply.workable.com/",
    "recruitee": ".recruitee.com",
    "personio": ".jobs.personio.de",
    "personio.com": ".jobs.personio.com",
    "teamtailor": ".teamtailor.com",
    "smartrecruiters": ".smartrecruiters.com/",
}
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
    ("recruiting", r"recruit\w*|talent (?:acquisition|partner|scout|sourc)\w*|sourcer\b"),
    ("legal and compliance", r"legal|counsel|lawyer|attorney|\w*complian\w*|paralegal|\baml\b|\bafc\b|\bkyc\w*|regulatory|jurist\w*"),
    ("sales", r"solutions? (?:engineer|architect|consultant)\w*|pre-?sales|sales engineer|revenue|\bcro\b|revenue officer|\bsales|account executive|business develop\w*|\b[bs]dr\b|account manager|partnerships?|vertrieb\w*|verkauf\w*|commercial\w*|ventas|vendas|commerciale?\b|key account"),
    ("customer service", r"customer (?:success|support|service|care|experience|operations)|support (?:agent|engineer|specialist)|help ?desk|kundenservice|kundenbetreu\w*"),
    ("marketing", r"\bcmo\b|market(?:ing|er)|\bseo\b|content|\bbrand|social media|demand gen\w*|communications?\b|copywriter|\bgrowth\b|public relations|\bpr\b"),
    ("finance", r"\bcfo\b|financ\w*|account(?:ant|ing|s payable|s receivable)|controll(?:er|ing)|bookkeep\w*|payroll|\btax\b|audit\w*|\bfp&a\b|treasury|actuar\w*|buchhalt\w*|comptab\w*"),
    ("product", r"product (?:manager|owner|lead|director|management)|head of product|\bpm\b"),
    ("design", r"design(?:er)?\b|\bux\b|\bui\b"),
    ("data and AI", r"\bdata\b|analytics|machine learning|\bml\b|\bai\b|scientist|research(?:er)?\b"),
    ("engineering", r"\bcto\b|engineer\w*|developer|devops|\bsre\b|software|back-?end|front-?end|full[- ]?stack|programmer|architect|\bqa\b|security|entwickler\w*|informatik\w*|infrastructure|\bit\b"),
    ("care and health", r"nurse|doctor|physician|therapist|caregiver|\bcarer|pharmac\w*|dentist|clinic\w*|\w*pfleg\w*|infirmi\w*|m[ée]decin|[äa]rzt\w*|medical"),
    ("operations", r"\bcoo\b|operations|operator|logisti\w*|warehouse|supply chain|procurement|buyer|facilit\w*|office manager|admin\w*|assistant|store|driver|technician|mechanic|production|manufactur\w*|project manager|program manager|planning|lager\w*"),
    ("legal and compliance", r"\brisk\b|fraud"),
)  # fmt: skip
_KINDS = tuple((name, re.compile(rf"(?<!\w)(?:{words})", re.I)) for name, words in KINDS)
#: Why that matters to somebody who sells to them.
WHY = {
    "recruiting": "A company that hires recruiters plans to hire many others, and has to choose the tools and partners for that now.",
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
    low = text.lower()
    for service, (link, _, _) in SERVICES.items():
        if _IN_ITS_LINKS[service] not in low:
            continue
        for one in link.finditer(text):
            name = unquote(one[1]).rstrip(".")
            if name.lower() not in _NO_NAME and not name.lower().endswith((".js", ".css", ".png")):
                found.setdefault((service, name.lower()), Board(service, name))
    return list(found.values())


MOST_BOARDS = 6


def its_boards(found: list[Board], names: Iterable[str], alone: bool) -> list[Board]:
    """Those that carry the company's name: some have one for each country or trade, and only together they are its open jobs. Another one counts only when it is
    the only one, on the company's own page for jobs: an investor's page links the boards of others."""
    own = [bare for name in names if len(bare := re.sub(r"[^a-z0-9]", "", fold(name))) > 2]
    alike = [one for one in found if any(_alike(re.sub(r"[^a-z0-9]", "", fold(one.name)), name) for name in own)]
    if exact := [one for one in alike if re.sub(r"[^a-z0-9]", "", fold(one.name)) in own and len(one.name) < 4]:
        alike = exact  # "ada" is not "adaptavist"
    if alike:
        return [one for one in alike if one.service == alike[0].service][:MOST_BOARDS]
    return found[:1] if alone and len({one.name.lower() for one in found}) == 1 else []


def together(lists: Iterable[list[Job]]) -> list[Job]:
    """The jobs of all its boards. What stands on two of them is one job; the same title twice on one board is two."""
    seen, found = set[tuple[str, str]](), list[Job]()
    for some in lists:
        new = [one for one in some if (one.title, one.place) not in seen]
        found += new
        seen |= {(one.title, one.place) for one in new}
    return found


def _alike(board: str, name: str) -> bool:
    return board.startswith(name) or (len(board) > 3 and name.startswith(board))


def open_jobs(board: Board, text: str) -> list[Job] | None:
    """What the board's data says, without the "write to us anyway" of many companies. None when that is no list of jobs."""
    try:
        rows = [(*row, "")[:6] for row in _rows(board, text)]
    except (ValueError, KeyError, TypeError, AttributeError):
        return None
    found = []
    for (title, url, day, place, *_), team in zip(rows, _one_level(rows), strict=True):
        title, day = " ".join(str(title or "").split()), given(day)
        if title and day and not _NO_JOB.search(title):
            found.append(Job(title[:120], str(url or board.page), day, str(place or "")[:60], team[:60]))
    return found


def _rows(board: Board, text: str) -> Iterable[tuple[Any, ...]]:
    """Title, address, day, place, team and department of each job, in the shape of each service."""
    service = board.service.partition(".")[0]
    if service == "ashby":
        for one in json.loads(text)["jobs"]:
            if one.get("isListed", True):
                yield (
                    one["title"],
                    one.get("jobUrl"),
                    one.get("publishedAt"),
                    one.get("location"),
                    one.get("team"),
                    one.get("department"),
                )
    elif service == "greenhouse":
        seen = set()
        for department in json.loads(text)["departments"]:
            team = department.get("name") if department.get("id") else ""  # number 0 is "No Department"
            for one in department.get("jobs") or []:
                if one.get("id") not in seen:
                    seen.add(one.get("id"))
                    yield (
                        one["title"],
                        one.get("absolute_url"),
                        one.get("first_published"),
                        (one.get("location") or {}).get("name"),
                        team,
                    )
    elif service == "lever":
        for one in json.loads(text):
            about = one.get("categories") or {}
            yield (
                one["text"],
                one.get("hostedUrl"),
                one.get("createdAt"),
                about.get("location"),
                about.get("team"),
                about.get("department"),
            )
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
            day = str(one.get("published_at") or one.get("created_at") or "")[:10]
            yield one["title"], one.get("careers_url"), day, one.get("city"), one.get("department")
    elif service == "smartrecruiters":
        if json.loads(text).get("totalFound", 0) > len(json.loads(text)["content"]):
            raise ValueError("only the first page of them")
        for one in json.loads(text)["content"]:
            url, place = (
                f"https://jobs.smartrecruiters.com/{board.name}/{one['id']}",
                (one.get("location") or {}).get("city"),
            )
            yield one["name"], url, one.get("releasedDate"), place, (one.get("department") or {}).get("label")
    elif service == "personio":
        for block in blocks(text, "position"):
            url, day = f"{board.page}job/{_inside(block, 'id')}", _inside(block, "createdat")[:10]
            yield (
                plain(_inside(block, "name")),
                url,
                day,
                plain(_inside(block, "office")),
                plain(_inside(block, "department")),
            )
    elif service == "teamtailor":
        for block in blocks(text, "item"):
            place, team = plain(_inside(block, "tt:city")), plain(_inside(block, "tt:department"))
            yield plain(_inside(block, "title")), _inside(block, "link"), _inside(block, "pubdate"), place, team


#: Names of teams that everybody understands.
_PLAIN = re.compile(
    r"(?:(?:inside |field |enterprise )?sales|revenue|marketing|brand|growth|partnerships?|customer (?:success|support|service|experience|care)|support|(?:software |hardware )?engineering|technology|tech|product(?: management| design)?|"
    r"design|data(?: science)?|research|security|\bit\b|finance|accounting|legal|compliance|risk|people|hr|human resources|talent(?: acquisition)?|recruiting|operations|logistics|supply chain|manufacturing|production|medical|clinical)",
    re.I,
)


def _one_level(rows: list[tuple[Any, ...]]) -> list[str]:
    """The teams of a board where most of them say what they do ("Marketing" and not "Pod 7"), else its departments: never a mixture."""
    teams, departments = ([_no_flags(str(row[at] or "")) for row in rows] for at in (4, 5))
    plain_ones = sum(bool(_PLAIN.fullmatch(one)) for one in teams)
    return teams if plain_ones >= 0.6 * len(rows) or not any(departments) else departments


def _no_flags(name: str) -> str:
    """ "Sales \U0001f1eb\U0001f1f7" is the sales team, "13014 - Infrastructure" and "INFRASTRUCTURE" are Infrastructure."""
    text = " ".join(re.sub(r"[^\w\s&/,.+()'-]", " ", name).split())
    text = re.sub(r"^[\d. ]+[-: ]+(?=\D)", "", text).strip(" -/&,")
    return text.capitalize() if len(text) > 4 and text.isupper() else text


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
    first, number = Counter(kind_of(one) for one in new).most_common(1)[0]
    first = first if number >= max(2, 0.5 * len(new)) else ""
    days_of = f"since {said(new[-1].day)}"
    if any(since <= day <= until for day in again):
        begins, ends = new[-1].day, new[0].day
        same_month = (begins.year, begins.month) == (ends.year, ends.month)
        days_of = f"between {begins.day if same_month else said(begins)} and {said(ends)}"
    if len(jobs) == 1:
        what = f"is looking for {_a(new[0].title)}, published on {said(new[0].day)}"
    elif len(new) == 1:
        what = f"has {len(jobs)} open jobs and published a new one on {said(new[0].day)}: {new[0].title}"
    elif len({one.team for one in jobs}) == 1 and jobs[0].team:
        what = f"is hiring {len(jobs)} people in {jobs[0].team}, {_all_of(len(new), len(jobs))} published {days_of}"
    else:
        what = f"has {len(jobs)} open jobs, {_all_of(len(new), len(jobs))} published {days_of}{_which(new)}"
    return what, WHY[first], new[0].day, new[0]


def _which(new: list[Job]) -> str:
    """Where they are, in the board's own words. Where it names no teams, two of the titles say more than a guess."""
    teams = Counter(one.team for one in new)
    if teams[""]:
        return f", such as {_list(list(dict.fromkeys(one.title for one in new))[:2])}"
    if len(teams) == 1:
        return f", all in {new[0].team}"
    named = teams.most_common(3)
    others = len(new) - sum(number for _, number in named)
    return ": " + _list([f"{number} in {name}" for name, number in named] + [f"{others} elsewhere"] * bool(others))


def _all_of(some: int, everything: int) -> str:
    return "all" if some == everything else str(some)


def _a(title: str) -> str:
    return f"{'an' if title[:1].lower() in 'aeio' else 'a'} {title}"


def _list(some: list[str]) -> str:
    return some[0] if len(some) == 1 else f"{', '.join(some[:-1])} and {some[-1]}"
