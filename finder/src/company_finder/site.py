"""What a company's own website says about the company: which of its pages are read, and which of their lines are worth asking about.

    own = read("acme.com", Memory(), pool)
    own.passages            # the lines, numbered from 1 in a question; each knows its page
    own.why                 # why there are none

Its front page first, then beside each other its legal page, contact, "about us" and, where there is no legal page, the small print. Nothing is decided here."""

from __future__ import annotations

import json
import re
import time
from collections.abc import Iterable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as TooSlow
from dataclasses import dataclass, field
from typing import Any, NamedTuple
from urllib.parse import unquote, urljoin, urlsplit

from whorunsit import pages, reading
from whorunsit.find import Site, _start
from whorunsit.lines import Sheet
from whorunsit.lines import read as lines_of
from whorunsit.removed import registrable
from whorunsit.web import REASONS, Page, one_website
from whorunsit.words import find as hits
from whorunsit.words import fold

from people_finder.site import Memory

from . import words

FRONT_SECONDS, OTHERS_SECONDS = 14.0, 8.0  # how long we wait for the front page, and then for the others together
WANTED = {"law": 2, "contact": 1, "about": 2, "order": 1}  # so many pages of each kind
MOST_PAGES = 5  # beside the front page
#: Letters of the beginning of a page, and of the lines further down that say something of the company.
_ROOM = {
    "home": (1_100, 1_100),
    "about": (1_100, 800),
    "contact": (200, 1_000),
    "law": (300, 1_200),
    "order": (600, 700),
    "terms": (0, 600),
}
_SMALL_PRINT = re.compile(
    r"terms|conditions|privacy|legal|datenschutz|\bagb\b|\bcg[vu]\b|confidentialit|condizioni|condiciones|privacidad|privacidade|termos|voorwaarden|personvern|persondata|integritet|"
    r"prywatno|regulamin|soukrom|podminky|adatvedel|aszf|termeni|uvjeti|privatnost|privatumo|taisykles|политика|условия|конфиденциал",
    re.I,
)
#: What stands on an address that nobody uses.
_EMPTY = re.compile(
    r"domain (?:name )?(?:is |may be |might be )?(?:for sale|available|parked|has expired)|buy this domain|(?:this|the) (?:web)?site is (?:for sale|not published|currently unavailable)|"
    r"domain parking|hugedomains|sedo domain|dan\.com|afternic|account (?:has been )?suspended|(?:website|site|page) is (?:coming soon|under (?:construction|maintenance))|"
    r"under maintenance|default (?:web )?page|welcome to nginx|apache2? (?:ubuntu|debian|http server)|index of /|this site can.t be reached|website expired|"
    r"diese domain (?:steht|ist)|domena (?:jest|na) |domaine (?:est )?a vendre|dominio (?:en|in) vend|strona w budowie",
    re.I,
)
_FILLER = re.compile(
    r"(?i)\b123 (?:main|any|your|fake|demo|street)\b[^|]{0,12}|\b\d{3}\W{1,3}555\W{1,2}\d{4}\b|\blorem ipsum\b|\b(?:a great company name|your company name|sample page|anytown|company name here)\b|\byour\W?(?:name|email)@"
)
_NOT_THE_COMPANY = re.compile(
    r"Person|Product|WebSite|WebPage|Article|Posting|Event|Image|Breadcrumb|ListItem|Offer|Review|Rating|Video|Question|Answer|Action|Place$|Recipe|Course|Service$|Brand|FAQ|CollectionPage"
)
_ITS_PARTS = ("publisher", "about", "mainEntity", "provider", "@graph", "worksFor", "")
_NETWORKS = {
    "linkedin": re.compile(r"https?://(?:[a-z]{2,3}\.)?linkedin\.com/(?:company|school|showcase)/([\w%.&'’-]+)", re.I),
    "x": re.compile(r"https?://(?:www\.|mobile\.)?(?:twitter|x)\.com/(?:#!/)?@?(\w{1,15})/?(?:[?#].*)?$", re.I),
    "github": re.compile(r"https?://(?:www\.)?github\.com/([\w-]{1,39})/?(?:[?#].*)?$", re.I),
}
#: Accounts that come with a template, and addresses of these networks that are no account.
_NOBODYS = frozenset(
    [
        "share",
        "intent",
        "home",
        "search",
        "hashtag",
        "login",
        "signup",
        "i",
        "wix",
        "squarespace",
        "wordpress",
        "wordpressdotcom",
        "shopify",
        "godaddy",
        "weebly",
        "webflow",
        "elegantthemes",
        "envato",
        "themeforest",
        "elementor",
        "duda",
        "yourcompany",
        "company",
        "your-company",
        "yourpage",
        "username",
        "example",
        "twitter",
        "x",
        "linkedin",
        "github",
        "features",
        "pricing",
        "about",
        "topics",
        "sponsors",
        "apps",
        "marketplace",
        "orgs",
    ]
)


class Passage(NamedTuple):
    """Some lines of one page. `kind` is home, law, about, contact, order, terms, data (what the page says for programs), register or search."""

    url: str
    kind: str
    text: str
    theirs: bool = True  # of the company's own website or an official register, or a page that names the website


class Read(NamedTuple):
    kind: str
    url: str
    sheet: Sheet


@dataclass
class Own:
    """A company's own website, as far as it could be read."""

    website: str
    landed: str = ""  # where its address leads
    reads: list[Read] = field(default_factory=list)
    passages: list[Passage] = field(default_factory=list)
    links: dict[str, str] = field(default_factory=dict)
    why: str = ""
    moved: bool = False  # the address leads to a website that does not name it
    useless: bool = False  # its pages are a template, or somebody else's: a search must not bring them back

    @property
    def called(self) -> str:
        about = self.reads[0].sheet.about if self.reads else {}
        return about.get("og:site_name", "") or about.get("title", "")[:90]


def read(website: str, reader: Memory, pool: ThreadPoolExecutor) -> Own:
    """The front page and the few others that say most about the company."""
    own, began = Own(website), time.monotonic()
    front = _wait(pool.submit(_front, website, reader), FRONT_SECONDS)
    if front is None or not front.text:
        reason = front.reason if front else "too slow"
        own.why = f"the website could not be read: {REASONS[reason]}" + (
            f" ({front.note})" if front and front.note else ""
        )
        return own
    sheet = lines_of(front.text)
    own.landed = registrable(front.url)
    if why := _nobody_there(website, own.landed, front, sheet):
        own.why = why
        return own
    own.reads.append(Read("home", front.url, sheet))
    chosen = _choose(front.url, sheet)
    going = [(kind, pool.submit(_another, url, reader, own.landed)) for kind, url in chosen]
    ends, seen = began + FRONT_SECONDS + OTHERS_SECONDS, {hash(tuple(sheet.lines))}
    ends = min(ends, time.monotonic() + OTHERS_SECONDS)
    for kind, future in going:
        page = _wait(future, ends - time.monotonic())
        if page and page.text:
            its = lines_of(page.text)
            same = hash(tuple(its.lines))
            if same not in seen and not reading.never_filled_in(its):
                seen.add(same)
                own.reads.append(Read(kind, page.url, its))
    label = words.flat(registrable(website).partition(".")[0])
    if own.landed != registrable(website) and label not in words.flat(own.landed):
        own.moved = not any(label in words.flat(" ".join(one.sheet.lines)) for one in own.reads)
    own.passages = passages(own.reads)
    if len({hit[0] for one in own.passages for hit in _FILLER.finditer(one.text)}) >= 2:
        own.why, own.passages, own.useless = "its website is a template that nobody has filled in", [], True
        return own
    own.links = links(own.reads, registrable(website))
    return own


def _front(website: str, reader: Memory) -> Page:
    with one_website():
        page = Site(_start(website), reader).front
        onward = (
            reading._REFRESH.search(page.text[:20_000]) if page.text and len(lines_of(page.text).lines) < 25 else None
        )
        if onward:
            there = reader.get(pages.join(page.url, onward[1]))
            page = there if there.text else page
        return page


def _another(url: str, reader: Memory, home: str) -> Page | None:
    with one_website():
        page = reader.get(url)
    return page if page.text and registrable(page.url) == home and not pages.asks_for_a_human(page.text) else None


def _nobody_there(website: str, landed: str, front: Page, sheet: Sheet) -> str:
    """Why the front page is that of no company, or "" when it may be one."""
    text = " ".join(sheet.lines)
    if pages.asks_for_a_human(front.text):
        return "the website wants to know whether we are a machine, and we are"
    if len(text) < 1_500 and _EMPTY.search(fold(f"{sheet.about.get('title', '')} {text}")):
        return "nothing stands on its front page yet, or the address is for sale"
    if reading.never_filled_in(sheet):
        return "its front page is a template that nobody has filled in"
    label = words.flat(registrable(website).partition(".")[0])
    small = fold(text)
    if len({small[hit.start : hit.end] for hit in hits(small, "gambling")}) >= 4 and label not in words.flat(
        sheet.about.get("title", "")
    ):
        return "a gambling page stands on this address now"
    return "" if len(text) >= 60 or sheet.about.get("description") else "its front page says nothing"


def _choose(front: str, sheet: Sheet) -> list[tuple[str, str]]:
    """The pages to read beside the front page: kind and address."""
    tour, left, chosen = pages.Tour(front, sheet), dict(WANTED), []
    while len(chosen) < MOST_PAGES and (onward := tour.next(least=1)):
        kind, url, _ = onward
        if left.get(kind, 0) > 0:
            left[kind] -= 1
            chosen.append((kind, url))
    if left["law"] == WANTED["law"]:
        home, small = registrable(front), []
        for said, href, _ in sheet.links:
            url = pages.join(front, href).split("#")[0]
            if registrable(url) == home and _SMALL_PRINT.search(fold(f"{said[:60]} {unquote(urlsplit(url).path)}")):
                small.append(
                    (
                        not re.search(r"legal|terms|agb|cg[vu]|condi|regulamin|voorwaarden", fold(f"{said} {url}")),
                        len(url),
                        url,
                    )
                )
        for _, _, url in sorted(set(small))[:1]:
            chosen = [*chosen[: MOST_PAGES - 1], ("terms", url)]
    first = ("contact", "about", "law", "terms", "order")
    return sorted(dict.fromkeys(chosen), key=lambda one: first.index(one[0]))


# Lines.


def passages(reads: Iterable[Read]) -> list[Passage]:
    """The pages without their menus and cookie banners; what stands on every page counts once, for the first."""
    found, seen = [], set[str]()
    for one in reads:
        if one.kind == "home" and (head := _head(one.sheet)):
            found.append(Passage(one.url, "home", head))
        if data := _for_programs(one.sheet, seen):
            found.append(Passage(one.url, "data", data))
        if text := _lines(one, seen):
            found.append(Passage(one.url, one.kind, text))
    return found


def _head(sheet: Sheet) -> str:
    about = sheet.about
    said = [
        about.get("title", "")[:200],
        about.get("og:site_name", "")[:100],
        (about.get("description") or about.get("og:description") or "")[:400],
    ]
    return " | ".join(dict.fromkeys(one for one in said if one))


def _lines(one: Read, seen: set[str]) -> str:
    """The beginning of a page, and from further down the lines that say when, how many, where and under which number."""
    sheet, (begin, below) = one.sheet, _ROOM[one.kind]
    menu = {
        at
        for text, _, at in sheet.links
        if at < len(sheet.lines) and sheet.lines[at] == text and len(text.split()) <= 5
    }
    chosen: dict[int, str] = {}
    left, menu_left = begin, 250 if one.kind == "home" else 0
    room = {"founded": below // 3, "people": below // 4, "who": below // 2, "where": below // 2}
    for at, line in enumerate(sheet.lines[:4_000]):
        what = _what(line)
        same = fold(line)
        if same in seen or (words.NOT_OURS.search(line) and not what):
            continue
        if at in menu and not what:
            if menu_left > 0:
                menu_left -= len(line)
                chosen[at] = line
            continue
        if what and (some := next((kind for kind in what if room[kind] > 0), "")):
            text = _around(line, some)
            room[some] -= len(text)
            chosen[at] = text
        elif left > 0 and (len(line.split()) > 2 or at in {row for row, _ in sheet.heads}):
            left -= len(line)
            chosen[at] = line[:400]
        elif at - 1 in chosen and at - 1 not in menu and one.kind in ("contact", "law") and len(line) < 90:
            chosen[at] = line  # an address is often written over several lines
    if one.kind in ("contact", "law"):
        for at in [row for row in chosen if _what(sheet.lines[row])]:
            for near in range(max(0, at - 3), at):
                if near not in chosen and len(sheet.lines[near]) < 90 and near not in menu:
                    chosen[near] = sheet.lines[near]
    seen.update(fold(sheet.lines[at]) for at in chosen if len(sheet.lines[at]) > 12)
    texts, before = [], -1
    for at in sorted(chosen):
        texts.append(("... " if before >= 0 and at > before + 1 else "") + chosen[at])
        before = at
    return " | ".join([*texts, *_direct(sheet, seen)])


def _what(line: str) -> list[str]:
    """What a line may prove."""
    if len(line) < 5 or len(line) > 6_000:
        return []
    return [
        kind
        for kind, says in (
            ("founded", words.founded),
            ("people", words.counts_people),
            ("who", words.says_who),
            ("where", lambda text: words.CONTACT.search(text) or words.PLACE.search(text)),
        )
        if says(line)
    ]


def _around(line: str, kind: str) -> str:
    """Of a long paragraph only the sentence or two that matter."""
    if len(line) <= 330:
        return line
    marks = {
        "founded": lambda: re.search(rf"\b{words.YEAR}\b", line),
        "people": lambda: next(
            (
                hit
                for hit in re.finditer(r"\d+", line)
                if words.counts_people(line[max(0, hit.start() - 40) : hit.end() + 40])
            ),
            None,
        ),
        "who": lambda: re.search(r"©|\d{5,}", line),
        "where": lambda: words.CONTACT.search(line) or words.PLACE.search(line),
    }
    mark = marks[kind]()
    if not mark:
        return line[:330]
    first, last = max(0, mark.start() - 170), min(len(line), mark.end() + 160)
    first = line.find(" ", first) + 1 if first else 0
    return line[first : line.rfind(" ", 0, last) if last < len(line) else last]


def _direct(sheet: Sheet, seen: set[str]) -> list[str]:
    """Numbers and mailboxes that stand only behind a link: "Call us"."""
    found = []
    for _, href, _ in sheet.links:
        kind, _, rest = href.partition(":")
        rest = unquote(rest).split("?")[0].strip()
        if kind.lower() in ("tel", "mailto") and rest and rest.lower() not in seen and len(found) < 6:
            seen.add(rest.lower())
            found.append(f"{'telephone' if kind.lower() == 'tel' else 'e-mail'} link: {rest}")
    return found


# What a page says for programs.


def _for_programs(sheet: Sheet, seen: set[str]) -> str:
    """schema.org: the company, its address and numbers, in the words of the page."""
    found: list[str] = []
    for thing in organisations(sheet):
        for what in (
            "name",
            "legalName",
            "alternateName",
            "description",
            "foundingDate",
            "numberOfEmployees",
            "telephone",
            "email",
            "vatID",
            "taxID",
            "leiCode",
            "address",
            "areaServed",
        ):
            if text := said(thing.get(what))[:300]:
                line = f"{what}: {text}"
                if line.lower() not in seen:
                    seen.add(line.lower())
                    found.append(line)
    return " | ".join(found)[:1_500]


def organisations(sheet: Sheet) -> list[dict[str, Any]]:
    """The company itself in a page's JSON-LD: neither its products nor its customers."""
    found = []
    for script in sheet.data:
        try:
            data = json.loads(re.sub(r"[\x00-\x1f]", " ", script))
        except (ValueError, RecursionError):
            continue
        found += [
            one
            for one in _things(data)
            if one.get("name") and not any(_NOT_THE_COMPANY.search(str(kind)) for kind in _list(one.get("@type")))
        ]
    return found[:6]


def _things(data: Any, deep: int = 0) -> Iterator[dict[str, Any]]:
    if deep > 5:
        return
    if isinstance(data, list):
        for one in data[:60]:
            yield from _things(one, deep + 1)
    elif isinstance(data, dict):
        if data.get("@type"):
            yield data
        for what in _ITS_PARTS:
            if isinstance(data.get(what), dict | list):
                yield from _things(data[what], deep + 1)


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else [value]


def said(value: Any) -> str:
    """A value of JSON-LD in one line: a text, a number, an address, a range."""
    if isinstance(value, list):
        return "; ".join(dict.fromkeys(filter(None, map(said, value[:4]))))
    if isinstance(value, dict):
        some = (
            "streetAddress",
            "postalCode",
            "addressLocality",
            "addressRegion",
            "addressCountry",
            "name",
            "value",
            "minValue",
            "maxValue",
        )
        return ", ".join(filter(None, (said(value.get(one)) for one in some)))
    return " ".join(str(value).split()) if isinstance(value, str | int | float) and not isinstance(value, bool) else ""


# Its accounts elsewhere.


def links(reads: Iterable[Read], home: str) -> dict[str, str]:
    """Its pages at LinkedIn, X and GitHub, where its own website links them. Of several the one that sounds like the company, else none."""
    there: dict[str, dict[str, str]] = {name: {} for name in _NETWORKS}
    reads = list(reads)
    texts = [words.flat(home.partition(".")[0])]
    if reads:
        texts += [
            words.flat(one)
            for one in (reads[0].sheet.about.get("og:site_name", ""), reads[0].sheet.about.get("title", ""))
            if one
        ]
    for one in reads:
        same = [said(it) for thing in organisations(one.sheet) for it in _list(thing.get("sameAs"))]
        for href in [*(urljoin(one.url, link[1]) for link in one.sheet.links if "." in link[1]), *same]:
            for name, address in _NETWORKS.items():
                if (found := address.match(href.strip())) and found[1].lower() not in _NOBODYS:
                    there[name].setdefault(unquote(found[1]).lower().strip("/"), found[0].split("?")[0].rstrip("/"))
    chosen = {}
    for name, accounts in there.items():
        alike = [who for who in accounts if any(_alike(words.flat(who), text) for text in texts)]
        if alike or (
            len(accounts) == 1 and name == "linkedin"
        ):  # a page also links the X and GitHub of the people who work there
            chosen[name] = accounts[alike[0] if alike else next(iter(accounts))]
    return chosen


def _alike(account: str, name: str) -> bool:
    """`acme-robotics-inc` and `acmerobotics.com`"""
    return len(account) > 2 and len(name) > 2 and (account in name or name in account or account[:5] == name[:5])


def _wait(future: Future[Any], seconds: float) -> Any:
    try:
        return future.result(timeout=max(0.05, seconds))
    except TooSlow:
        return None
