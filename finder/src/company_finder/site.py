"""What a company's own website says about the company: which of its pages are read, and which of their lines are worth asking about.

    own = read("acme.com", Memory(), pool)
    own.passages            # the lines, numbered from 1 in a question; each knows its page
    own.why                 # why there are none

Its front page first, then beside each other its legal page, contact, "about us" and, where there is no legal page, the small print. Nothing is decided here."""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Iterable, Iterator, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from concurrent.futures import TimeoutError as TooSlow
from dataclasses import dataclass, field
from typing import Any, NamedTuple
from urllib.parse import unquote, urlsplit

from whorunsit import pages, reading
from whorunsit.find import Site, _start
from whorunsit.lines import Sheet
from whorunsit.lines import read as lines_of
from whorunsit.names import listed_first
from whorunsit.removed import registrable
from whorunsit.web import REASONS, Page, one_website
from whorunsit.words import TWO_LETTERS, fold
from whorunsit.words import find as hits

from people_finder.question import host
from people_finder.site import SHUT, Memory

from . import words
from .stands import quoted

_log = logging.getLogger("company_finder")

FRONT_SECONDS, OTHERS_SECONDS = 14.0, 8.0  # how long we wait for the front page, and then for the others together
WANTED = {"law": 2, "contact": 1, "about": 2, "order": 1}  # so many pages of each kind
MOST_PAGES = 5  # beside the front page
#: Of one page: lines, letters of one line, and letters in all that are looked at. An ordinary page has 30,000; a hostile one must not keep us busy.
MOST_LINES, LONGEST, MOST_LETTERS = 3_000, 2_000, 120_000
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
#: The titles of the gambling pages that are put on hacked websites and on addresses given up.
_GAMBLING = re.compile(
    r"\b(?:slots?|gacor|maxwin|scatter|togel|judi|rtp|situs|bandar|taruhan|sbobet|casinos?|jackpot|poker|mahjong|baccarat|free spins|betting|[a-z]{3,}(?:88|77|69|138|303|777|365))\b",
    re.I,
)
#: What stands on an address that its company has given up, and on one where nothing stands yet.
_FOR_SALE = re.compile(
    r"\b(?:this|the|your) domain (?:name )?(?:is |may be |might be )?(?:for sale|parked)|\bdomain (?:name )?(?:is |may be )?for sale|buy this domain|domain parking|hugedomains|sedo domain|(?<![\w.@-])dan\.com|afternic|"
    r"diese domain steht|domena (?:jest )?na sprzedaz|\b(?:ce (?:nom de )?domaine|nom de domaine) (?:est )?a vendre|(?:este|questo) dominio (?:esta |e )?(?:en|in) vend",
    re.I,
)
_EMPTY = re.compile(
    r"domain (?:name )?(?:is )?(?:available|has expired)|(?:this|the) (?:web)?site is (?:for sale|not published|currently unavailable)|account (?:has been )?suspended|"
    r"(?:website|site|page) is (?:coming soon|under (?:construction|maintenance))|under maintenance|(?:web)?site (?:has )?expired|default (?:web )?page|welcome to nginx|"
    r"apache2? (?:ubuntu|debian|http server)|index of /|this site can.t be reached|diese domain ist|domena jest|strona w budowie",
    re.I,
)
FOR_SALE, GAMBLING = "the address is for sale", "a gambling page stands on this address now"
_FILLER = re.compile(
    r"(?i)\b123 (?:main|any|your|fake|demo|street)\b[^|]{0,12}|\b\d{3}\W{1,3}555\W{1,2}\d{4}\b|\blorem ipsum\b|\b(?:a great company name|your company name|sample page|anytown|company name here)\b|\byour\W?(?:name|email)@"
)
_NOT_THE_COMPANY = re.compile(
    r"Person|Product|WebSite|WebPage|Article|Posting|Event$|Image|Breadcrumb|ListItem|Offer|Review|Rating|Video|Question|Answer|Action|Place$|Recipe|Course|(?<!Professional)(?<!Legal)(?<!Financial)(?<!Emergency)Service$|"
    r"Brand|FAQ|CollectionPage"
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


#: Under these addresses many live side by side, and none of them is the house itself.
_SHARED = re.compile(
    r"(?:^|\.)(?:wordpress\.com|blogspot\.[a-z.]{2,6}|wixsite\.com|weebly\.com|squarespace\.com|github\.io|gitlab\.io|netlify\.app|vercel\.app|pages\.dev|web\.app|firebaseapp\.com|herokuapp\.com|webflow\.io|"
    r"business\.site|godaddysites\.com|jimdo(?:free|site)?\.com|webnode\.[a-z.]{2,6}|site123\.me|strikingly\.com|carrd\.co|tumblr\.com|medium\.com|substack\.com|notion\.site|ueniweb\.com|vetstreet\.com|"
    r"ucoz\.[a-z.]{2,6}|narod\.ru|tilda\.ws|over-blog\.com|canalblog\.com|free\.fr|altervista\.org|webador\.[a-z.]{2,6}|bandcamp\.com|etsy\.com|ecwid\.com|square\.site|mozello\.[a-z.]{2,6}|e-monsite\.com|"
    r"framer\.(?:website|ai|app)|lovable\.app|linktr\.ee|behance\.net|gumroad\.com)$"
)
_ANY_PART = frozenset(
    [
        "shop",
        "store",
        "app",
        "online",
        "web",
        "en",
        "de",
        "fr",
        "es",
        "it",
        "nl",
        "pl",
        "my",
        "portal",
        "m",
        "blog",
        "new",
        "home",
        "site",
        "go",
        "get",
    ]
)


def home_of(website: str) -> str:
    """`en.acme.co.uk` -> `acme.co.uk`; but `acme.wordpress.com` and a part of a bigger house, `clinic.town.pl`, stay what they are."""
    name = website.lower().removeprefix("www.")
    whole = registrable(name)
    first = name.partition(".")[0]
    return name if _SHARED.search(name) or (name != whole and first not in _ANY_PART and len(first) > 2) else whole


def same_house(address: str, website: str) -> bool:
    """Is this address (a page, or the end of a mailbox) one of the website's own?"""
    name, home = (host(address) if "//" in address else address.lower()).removeprefix("www."), home_of(website)
    return name == home or name.endswith(f".{home}")


def label_of(website: str) -> str:
    """The word by which a website is called: `www.acme.co.uk` -> `acme`, `müller-bau.de` -> `müller-bau`."""
    label = home_of(website).partition(".")[0]
    try:
        return label.encode("ascii").decode("idna") if label.startswith("xn--") else label
    except UnicodeError:
        return label


def _alike_houses(one: str, other: str) -> int:
    """2 for one name under two endings or in two spellings (`müller-bau.de`, `mueller-bau.com`), 1 when one name holds the other (`acme-group.com`, `acme.com`): that may be a daughter."""
    first, second = (
        {words.flat(label), words.flat(label.translate(TWO_LETTERS))} for label in (label_of(one), label_of(other))
    )
    if first & second:
        return 2
    return int(any(len(a) > 2 and len(b) > 2 and (a in b or b in a) for a in first for b in second))


class Passage(NamedTuple):
    """Some lines of one page. `kind` is home, law, about, contact, order, terms, data (what the page says for programs), register or search."""

    url: str
    kind: str
    text: str
    theirs: bool = True  # of the company's own website or an official register, or a page that names the website

    @property
    def first_hand(self) -> bool:
        """The company's own page, and opened by us today. What a search has kept of it may be years old."""
        return self.theirs and self.kind not in ("search", "branch")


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
    gone: bool = (
        False  # something else stands there now: what others tell of this address is told of whoever had it before
    )
    unclear: bool = (
        False  # it looks empty, and does not say whose it is: of what a search finds only its own pages count
    )
    useless: bool = False  # its pages are a template: a search must not bring them back

    @property
    def called(self) -> str:
        about = self.reads[0].sheet.about if self.reads else {}
        return about.get("og:site_name", "") or about.get("title", "")[:90]


def read(website: str, reader: Memory, pool: ThreadPoolExecutor) -> Own:
    """The front page and the few others that say most about the company."""
    own, began = Own(website), time.monotonic()
    if SHUT.search(website):
        own.why = "the website could not be read: it is one of those whose terms forbid programs, so we do not open it"
        return own
    front = _wait(pool.submit(_front, website, reader), FRONT_SECONDS)
    if front is None or not front.text or SHUT.search(host(front.url)):
        reason = "too slow" if front is None else front.reason or "closed source"
        note = (
            front.note if front and front.note and reason != "not a public address" else ""
        )  # its inner addresses are nobody's business
        own.why = f"the website could not be read: {REASONS.get(reason, reason)}" + (f" ({note})" if note else "")
        return own
    sheet = lines_of(front.text)
    own.landed = host(front.url)
    if why := _nobody_there(website, front, sheet):
        named = words.flat(label_of(website)) in words.flat(" ".join(_first(sheet)))
        own.why, own.gone = why, why == FOR_SALE or (why == GAMBLING and not named)
        return own
    own.reads.append(Read("home", front.url, sheet))
    home = home_of(website) if same_house(front.url, website) else home_of(own.landed)
    going = [(kind, pool.submit(_another, url, reader, home)) for kind, url in _choose(front.url, sheet, home)]
    ends, seen = (
        min(began + FRONT_SECONDS + OTHERS_SECONDS, time.monotonic() + OTHERS_SECONDS),
        {hash(tuple(sheet.lines))},
    )
    for kind, future in going:
        page = _wait(future, ends - time.monotonic())
        if page and page.text:
            its = lines_of(page.text)
            same = hash(tuple(its.lines))
            if same not in seen and not reading.never_filled_in(its):
                seen.add(same)
                own.reads.append(Read(kind, page.url, its))
    own.passages = passages(own.reads)
    alike = 2 if same_house(front.url, website) else _alike_houses(website, own.landed)
    if alike < 2:
        moved, named = _is_somebody_else(label_of(website), own)
        own.moved = moved and not alike
        own.gone = own.moved and len(label_of(website)) > 3  # vw.de leads to volkswagen.de
        own.passages = [one._replace(theirs=named) for one in own.passages]
    if len({hit[0] for one in own.passages for hit in _FILLER.finditer(one.text)}) >= 2:
        own.why, own.passages, own.useless = "its website is a template that nobody has filled in", [], True
        return own
    own.links = links(own.reads, website)
    return own


def _is_somebody_else(label: str, own: Own) -> tuple[bool, bool]:
    """An address that leads on to another website: is that somebody else, and if not, does it carry the old name as its own? One that only mentions it may be a buyer."""
    about = own.reads[0].sheet.about
    signed = [line for one in own.reads for line in _first(one.sheet) if "©" in line or one.kind == "law"]
    if any(
        quoted(label, text)
        for text in (about.get("title", "")[:300], about.get("og:site_name", "")[:300], *signed[:200])
    ):
        return False, True
    return not (len(label) > 3 and any(quoted(label, "\n".join(_first(one.sheet))) for one in own.reads)), False


def _front(website: str, reader: Memory) -> Page:
    with one_website():
        page = Site(_start(website), reader).front
        short = page.text and len(lines_of(page.text).lines) < 25
        onward = (
            pages.join(page.url, found[1]) if short and (found := reading._REFRESH.search(page.text[:20_000])) else ""
        )
        if onward and not SHUT.search(host(onward)):
            there = reader.get(onward)
            page = there if there.text else page
        return page


def _another(url: str, reader: Memory, home: str) -> Page | None:
    with one_website():
        page = reader.get(url)
    return page if page.text and same_house(page.url, home) and not pages.asks_for_a_human(page.text) else None


def _nobody_there(website: str, front: Page, sheet: Sheet) -> str:
    """Why the front page is that of no company, or "" when it may be one."""
    text = " ".join(_first(sheet))
    if pages.asks_for_a_human(front.text):
        return "the website wants to know whether we are a machine, and we are"
    if len(text) < 1_500 and _FOR_SALE.search(fold(f"{sheet.about.get('title', '')} {text}")):
        return FOR_SALE
    if len(text) < 1_500 and _EMPTY.search(fold(f"{sheet.about.get('title', '')} {text}")):
        return "nothing stands on its front page yet"
    if reading.never_filled_in(sheet):
        return "its front page is a template that nobody has filled in"
    label = words.flat(label_of(website))
    small, title = fold(text), fold(f"{sheet.about.get('title', '')} {sheet.about.get('description', '')}")
    if len({hit.lower() for hit in _GAMBLING.findall(title)}) >= 2 and label not in words.flat(title):
        return GAMBLING
    if len({small[hit.start : hit.end] for hit in hits(small, "gambling")}) >= 4 and label not in words.flat(
        sheet.about.get("title", "")
    ):
        return GAMBLING
    if only_a_script(text):
        return "only a script builds its pages, and we run no scripts"
    return "" if len(text) >= 60 or sheet.about.get("description") else "its front page says nothing"


def only_a_script(text: str) -> bool:
    """`You need to enable JavaScript to run this app.`"""
    return (
        len(text) < 400
        and re.search(
            r"(?:enable|activate|requires?|turn on|without) (?:\w+ )?javascript|javascript (?:is )?(?:required|disabled|to be enabled)",
            text,
            re.I,
        )
        is not None
    )


def _choose(front: str, sheet: Sheet, home: str) -> list[tuple[str, str]]:
    """The pages to read beside the front page: kind and address."""
    tour, left, chosen = pages.Tour(front, sheet), dict(WANTED), []
    while len(chosen) < MOST_PAGES and (onward := tour.next(least=1)):
        kind, url, _ = onward
        if left.get(kind, 0) > 0 and same_house(url, home):
            left[kind] -= 1
            chosen.append((kind, url))
    if left["law"] == WANTED["law"]:
        small = []
        for said, href, _ in sheet.links:
            url = pages.join(front, href).split("#")[0]
            if same_house(url, home) and _SMALL_PRINT.search(fold(f"{said[:60]} {unquote(urlsplit(url).path)}")):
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
    """The beginning of a page, and from further down the lines that say when, how many, where and under which number. Lines that stand together stay together."""
    sheet, (begin, below) = one.sheet, _ROOM[one.kind]
    lines, heads = _first(sheet), {row for row, _ in sheet.heads}
    menu = {at for text, _, at in sheet.links if at < len(lines) and lines[at] == text and len(text.split()) <= 5}
    chosen: dict[int, str] = {}
    says: dict[int, list[str]] = {}
    left, menu_left, more = begin, 250 if one.kind == "home" else 0, 500 if one.kind in ("contact", "law") else 0
    room = {"founded": below // 3, "people": below // 4, "who": below // 2, "where": below // 2}
    for at, line in enumerate(lines):
        if fold(line) in seen or (at and line == lines[at - 1]):
            continue
        what = says[at] = _what(line)
        if not what and words.NOT_OURS.search(line):
            continue
        if at in menu and not what:
            if menu_left > 0:
                menu_left -= len(line)
                chosen[at] = line
        elif some := next((kind for kind in what if room[kind] > 0), ""):
            chosen[at] = _around(line, some)
            room[some] -= len(chosen[at])
        elif left > 0 and (len(line.split()) > 2 or at in heads):
            left -= len(line)
            chosen[at] = line[:400]
        elif at - 1 in chosen and at - 1 not in menu and len(line) < 90 and more > 0:
            more -= len(line)
            chosen[at] = line
    above = (
        3 if one.kind in ("contact", "law") else 2
    )  # an address is often written over several lines, its postal code in the last
    for at in [row for row in chosen if "where" in says[row] or (above > 2 and says[row])][:12]:
        for near in range(max(0, at - above), at):
            if near not in chosen and near not in menu and len(lines[near]) < 90:
                chosen[near] = lines[near]
    seen.update(fold(lines[at]) for at in chosen if len(lines[at]) > 12)
    text, before = "", -1
    for at in sorted(chosen):
        text += (" | " if at == before + 1 else "\n") + chosen[at] if text else chosen[at]
        before = at
    return "\n".join(filter(None, [text, *_direct(sheet, seen)]))


def _first(sheet: Sheet) -> list[str]:
    """The lines of a page, as far as we look at them."""
    lines, letters = [], 0
    for line in sheet.lines[:MOST_LINES]:
        lines.append(line[:LONGEST])
        letters += len(lines[-1])
        if letters > MOST_LETTERS:
            break
    return lines


def _what(line: str) -> list[str]:
    """What a line may prove."""
    if len(line) < 5:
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


def said(value: Any, deep: int = 0) -> str:
    """A value of JSON-LD in one line: a text, a number, an address, a range."""
    if deep > 4:
        return ""
    if isinstance(value, list):
        return "; ".join(dict.fromkeys(filter(None, (said(one, deep + 1) for one in value[:4]))))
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
        return ", ".join(filter(None, (said(value.get(one), deep + 1) for one in some)))
    return (
        " ".join(str(value)[:2_000].split())
        if isinstance(value, str | int | float) and not isinstance(value, bool)
        else ""
    )


# Its accounts elsewhere.


def links(reads: Iterable[Read], website: str) -> dict[str, str]:
    """Its pages at LinkedIn, X and GitHub, where its own website links them. Of several the one that sounds like the company, else none."""
    reads = list(reads)
    about = reads[0].sheet.about if reads else {}
    names = [
        one
        for one in (
            words.flat(text[:200])
            for text in (label_of(website), about.get("og:site_name", ""), about.get("title", ""))
        )
        if one
    ]
    seen = _accounts(
        ((one.kind, pages.join(one.url, link[1])) for one in reads for link in one.sheet.links if "." in link[1]), names
    )
    told = (
        (one.kind, said(it))
        for one in reads
        for thing in organisations(one.sheet)
        for it in _list(thing.get("sameAs"))[:20]
    )
    hidden = _accounts(told, names)
    ours = {
        name: {who for who in seen[name] if any(_alike(words.flat(who), text) for text in names)} for name in _NETWORKS
    }
    if not any(ours[name] and hidden[name].keys() - ours[name] for name in _NETWORKS):  # else it is out of date
        seen = {name: {**hidden[name], **seen[name]} for name in _NETWORKS}
    chosen = {}
    for name, accounts in seen.items():
        alike = [who for who in accounts if any(_alike(words.flat(who), text) for text in names)]
        if alike or (
            len(accounts) == 1 and name == "linkedin"
        ):  # the X and GitHub may be those of a person or a partner
            chosen[name] = accounts[alike[0] if alike else next(iter(accounts))]
    return chosen


def _accounts(links: Iterable[tuple[str, str]], names: Sequence[str]) -> dict[str, dict[str, str]]:
    """The accounts among these links. What does not sound like the company may be that of a person, a partner or the maker of the template."""
    there: dict[str, dict[str, str]] = {name: {} for name in _NETWORKS}
    for kind, href in links:
        for name, address in _NETWORKS.items():
            found = address.match(href.strip()[:300])
            who = unquote(found[1]).strip("/") if found else ""
            if not found or who.lower() in _NOBODYS:
                continue
            if any(_alike(words.flat(who), text) for text in names) or (
                kind == "home" and name != "github" and not _a_person(who)
            ):
                there[name].setdefault(who.lower(), found[0].split("?")[0].rstrip("/"))
    return there


def _alike(account: str, name: str) -> bool:
    """`acme-robotics-inc` and `acmerobotics.com`"""
    return len(account) > 2 and len(name) > 2 and (account in name or name in account or account[:8] == name[:8])


def _a_person(account: str) -> bool:
    """`AnnLee`, `ann-lee`"""
    parts = re.findall(r"[A-Z]?[a-z]+|[A-Z]+", account)
    return len(parts) > 1 and listed_first(parts[0])


def _wait(future: Future[Any], seconds: float) -> Any:
    """What came in time. A page that breaks the reader costs a fact, never the question."""
    try:
        return future.result(timeout=max(0.05, seconds))
    except TooSlow:
        return None
    except Exception:
        _log.exception("a page broke the reader")
        return None
