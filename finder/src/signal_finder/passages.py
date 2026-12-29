"""What a page or a feed tells, cut into passages with a day each. The day always comes from the page or the feed itself, never from a model.

of_feed(...)        the entries of an RSS or Atom feed
of_list(...)        the entries of a page that lists news, each beside its date
of_article(...)     one page that tells one thing"""

from __future__ import annotations

import html
import json
import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from urllib.parse import urljoin, urlsplit

from whorunsit.lines import Sheet, read
from whorunsit.web import registrable

from people_finder.question import host

from .days import flat, given, named, recalled

LETTERS = 700  # of one passage go into the question
MOST_ENTRIES = 100  # of one feed or list: the older ones show what is no news any more
OWN, WEB, HN = "own", "web", "hn"


@dataclass(frozen=True)
class Passage:
    """A dated piece of a page we have."""

    url: str
    title: str
    text: str
    day: date
    where: str = OWN
    page: str = ""  # the page or feed it was read from, when that is another one
    whole: bool = False  # the article itself was read, not only its entry in a list
    before: str = ""  # what the page says of earlier days
    firm: bool = True  # the day belongs to this entry for certain; if not, only the article itself can prove it

    @property
    def words(self) -> str:
        return f"{self.title} {self.text} {self.before}"


def land(url: str) -> str:
    """The country a website's address names, or nothing."""
    ending = host(url).rpartition(".")[2]
    return (
        ending
        if len(ending) == 2 and ending not in ("io", "ai", "co", "eu", "tv", "me", "so", "gg", "to", "fm", "ly", "sh")
        else ""
    )


# Feeds.

_ENTRY = re.compile(r"<(item|entry)\b[^<>]{0,300}>", re.I)
_CDATA = re.compile(r"<!\[CDATA\[|\]\]>")
_HREF = re.compile(r"<link\b([^<>]{0,1500})>", re.I)


def blocks(text: str, name: str, most: int = 20_000) -> list[str]:
    """What stands between <name> and </name>, only where it is closed. No pattern: a page of nothing but open tags would hold up everybody."""
    found = []
    for part in re.split(f"<{name}>", text[:3_000_000], maxsplit=most, flags=re.I)[1:]:
        if (end := part.lower().find(f"</{name}>")) >= 0:
            found.append(part[:end])
    return found


def _inside(block: str, *tags: str) -> str:
    """What stands in the first of these tags that is there."""
    low = block.replace(
        "\u0130", "I"
    ).lower()  # the Turkish letter becomes two when it is made small, and every place behind it would be wrong
    for tag in tags:
        begins = low.find(f"<{tag}")
        while begins >= 0 and low[begins + len(tag) + 1 : begins + len(tag) + 2] not in (">", " ", "\n", "\t", "\r"):
            begins = low.find(f"<{tag}", begins + 1)
        opened = low.find(">", begins) if begins >= 0 else -1
        ends = low.find(f"</{tag}>", opened) if opened >= 0 else -1
        if ends > 0:
            return _CDATA.sub("", block[opened + 1 : ends]).strip()
    return ""


def plain(text: str) -> str:
    """The words of a piece of HTML, also of HTML that was wrapped up twice."""
    if "&lt;" in text and "<" not in text:
        text = html.unescape(text)
    lines = read(text).lines if "<" in text else [html.unescape(text)]
    return " ".join(" ".join(lines).split())


def is_feed(text: str) -> bool:
    return bool(re.search(r"<(?:rss|feed|rdf:RDF)\b", text[:3000]))


def of_feed(text: str, url: str) -> list[Passage]:
    """The entries with a day of their own. One that only says when it was last changed gives none: it has to be looked at."""
    found: list[Passage] = []
    marks = list(_ENTRY.finditer(text[:3_000_000]))[: MOST_ENTRIES * 2]
    for at, mark in enumerate(marks):
        ends = marks[at + 1].start() if at + 1 < len(marks) else min(len(text), mark.end() + 200_000)
        block = text[mark.end() : ends]
        day = given(_inside(block, "pubdate", "published", "dc:date", "date", "issued"))
        link = (
            _inside(block, "link")
            or next(
                (
                    href
                    for tag in _HREF.findall(block)
                    if (href := _value(tag, "href")) and _value(tag, "rel") in ("", "alternate")
                ),
                "",
            )
            or _inside(block, "guid")
        )
        link = urljoin(url, html.unescape(link))
        title = plain(_inside(block, "title"))
        if not day or not title or not link.startswith("http"):
            continue
        body = plain(_inside(block, "content:encoded", "content", "description", "summary")[:60_000])
        found.append(Passage(clean(link), title[:200], body[:3_000], day, page=url))
    return found[:MOST_ENTRIES]


def clean(link: str) -> str:
    """An address without the marks that count from where somebody came."""
    page, _, asked = link.split("#")[0].partition("?")
    kept = [one for one in asked.split("&") if one and not re.match(r"(?:utm_|mc_|fbclid|gclid|ref=|source=rss)", one)]
    return page + ("?" + "&".join(kept) if kept else "")


def words_only(text: str) -> str:
    """What a reader sees of the words of a link: some pages keep their style sheets in there."""
    return (
        " ".join(re.sub(r"[^\s{}]*\{[^{}]*(?:\}|$)|<[^<>]*(?:>|$)", " ", text).split())
        if "{" in text or "<" in text
        else text
    )


def _value(tag: str, name: str) -> str:
    found = re.search(rf"\b{name}\s{{0,3}}=\s{{0,3}}(\"[^\"]*\"|'[^']*'|[^\s\"'>]+)", tag, re.I)
    return html.unescape(found[1].strip("\"'")).strip() if found else ""


# Structured data.

_ARTICLE = re.compile(r"Article|BlogPosting|Report|SocialMediaPosting|LiveBlog", re.I)


def things(sheet: Sheet) -> Iterator[dict[str, Any]]:
    """Every thing its JSON-LD speaks of."""
    for text in sheet.data:
        try:
            waiting = [json.loads(text, strict=False)]
        except (ValueError, RecursionError):
            continue
        seen = 0
        while waiting and seen < 3_000:
            one, seen = waiting.pop(), seen + 1
            if isinstance(one, dict):
                yield one
                waiting.extend(value for value in one.values() if isinstance(value, dict | list))
            elif isinstance(one, list):
                waiting.extend(one)


def kind(thing: dict[str, Any]) -> str:
    said = thing.get("@type", "")
    return " ".join(map(str, said)) if isinstance(said, list) else str(said)


def is_guide(sheet: Sheet) -> bool:
    """A page that explains, compares, sells or keeps a list of changes, by what it says of itself: its day is the one of its last look, not of an event."""
    kinds = " ".join({kind(thing) for thing in things(sheet)})
    return not re.search(r"NewsArticle", kinds) and bool(
        re.search(
            r"FAQPage|Product\b|Offer|SoftwareApplication|ItemPage|Review|HowTo|TechArticle|JobPosting|Dataset", kinds
        )
    )


_SEASON = r"(?:january|february|march|april|may|june|july|august|september|october|november|december|weekly|monthly|quarterly|winter|spring|summer|autumn|fall)"
_RECAP = re.compile(
    rf"\bweekly\b|\b(?:this|the|last|past) (?:week|month|quarter|year) in\b|\bweek of\b|\bround-?up\b|\brecap\b|\bdigest\b|\bnewsletter\b|\bin review\b|\b{_SEASON} (?:20\d\d )?(?:edition|updates?|news|releases?)\b|"
    rf"\bedition,? (?:{_SEASON} )?20\d\d\b|\byear[- ]end\b|\bwhat'?s new (?:in|for|this) (?:{_SEASON}|20\d\d)\b|\bbiggest releases\b|\bhighlights\b|\blook(?:ing|s)? back\b|\bwrapped\b|"
    rf"\b(?:what|everything|all) we(?:'ve| have)? (?:shipped|built|launched|released|did|learned) (?:in|this)\b|\b(?:top|best) \d+ (?:moments|stories|posts|articles|releases|features)\b|\b(?:best|top|year) of 20\d\d\b|"
    rf"\b20\d\d in (?:numbers|pictures|photos|figures|retrospect)\b|\ba year of\b|rückblick\b|\brétrospective\b|\bretrospectiv[ae]\b|\bbilan (?:de l'année|20\d\d)|\bresumen (?:del año|anual|20\d\d)",
    re.I,
)


#: The second page of a list or a thread: its day is the one of whoever wrote there last.
LATER_PAGE = re.compile(r"[?&](?:page|p|start|offset)=\d+|/page[/-]\d+(?:/|$)", re.I)


_LESSON = re.compile(
    r"^(?:why|how)\b|\bhow to\b|\btutorial\b|\b(?:guide|guides) (?:to|for)\b|\b(?:complete|ultimate|beginner'?s|buyer'?s|step-by-step) guide\b|\bwhat (?:is|are)\b|\bbest practices\b|\bchecklist\b|\bexplained\b|\btakeaways\b|\blessons (?:from|learned)\b|\bvs\.? |"
    r"\b\d+ (?:tips|ways|steps|reasons|things|ideas|examples)\b|\bwebinar\b",
    re.I,
)


_SMALL_WORDS = frozenset(
    [
        "the",
        "and",
        "of",
        "to",
        "for",
        "with",
        "is",
        "are",
        "on",
        "that",
        "this",
        "from",
        "by",
        "our",
        "we",
        "you",
        "your",
        "as",
        "at",
        "it",
        "has",
        "have",
    ]
)


def is_english(text: str) -> bool:
    """By its small words: a quarter of any English text, and hardly any of another."""
    words = re.findall(r"[^\W\d_]+", text.lower())[:400]
    return sum(word in _SMALL_WORDS for word in words) > 0.12 * len(words)


def is_lesson(title: str) -> bool:
    """It teaches something, and that is seldom news: "How to build a shed"."""
    return bool(_LESSON.search(title))


def is_recap(title: str) -> bool:
    """A look back on a week, a month or a year: what it tells has been told, on days that it does not name."""
    return bool(_RECAP.search(title))


# One article.

_META = ("article:published_time", "og:published_time", "og:article:published_time", "datepublished", "article.published", "publish-date", "publish_date", "publishdate", "published_time",
         "parsely-pub-date", "sailthru.date", "dc.date.issued", "dcterms.created", "dc.date", "date", "pubdate", "cxenseparse:recs:publishtime")  # fmt: skip
_ALREADY = re.compile(
    r"\b(?:originally|first|initially|previously) (?:published|appeared|posted|issued|released)\b|\bursprünglich (?:veröffentlicht|erschienen)|\binitialement publié",
    re.I,
)


def published(sheet: Sheet, url: str, loose: bool = True) -> date | None:
    """The day an article came out, as its page says. Where the page says two, the older one: a new day on an old story is no news. Any other time that stands
    on the page counts only when we are `loose`: on a page of others it may belong to something else."""
    said = [given(thing.get("datePublished")) for thing in things(sheet) if _ARTICLE.search(kind(thing))]
    said += [given(sheet.about[name]) for name in _META if sheet.about.get(name)]
    known = [day for day in said if day]
    seen = _beside_the_heading(sheet, url)
    if known:
        first = known[0]
        return min(first, seen) if seen and abs((first - seen).days) > 1 else first
    if seen:
        return seen
    if found := re.search(r"/(20\d\d)/(\d{1,2})/(\d{1,2})(?:/|$)", urlsplit(url).path):
        return given(f"{found[1]}-{int(found[2]):02}-{int(found[3]):02}")
    return given(sheet.about.get("time")) if loose else None


def day_of_article(text: str, url: str) -> date | None:
    """The day that stands beside the main heading of a page or in its address, where a reader takes it for the day of the article."""
    path = re.search(r"/(20\d\d)/(\d{1,2})/(\d{1,2})(?:/|$)", urlsplit(url).path)
    return _beside_the_heading(read(text), url) or (
        given(f"{path[1]}-{int(path[2]):02}-{int(path[3]):02}") if path else None
    )


_PAID = re.compile(
    r">\s*(?:sponsored(?: content| post)?|advertorial|advertisement feature|advertising feature|paid (?:content|post|partnership)|partner content|brand(?:ed)? content)\s*<",
    re.I,
)


def is_paid_for(text: str) -> bool:
    """An advertisement in the dress of an article? The label stands near its main heading; further away it belongs to the advertisements beside it."""
    at = max(0, text.lower().find("<h1"))
    return bool(_PAID.search(text[max(0, at - 2_000) : at + 2_000]))


#: Here the article ends, and the page shows what else it has.
_MORE = re.compile(
    r"^\W*(?:more(?: news| stories| articles| from| on| about|:)|related|read (?:also|more|next)|also read|see also|you (?:may|might) (?:also|like)|recommended|latest (?:news|articles|posts|stories)|popular|"
    r"trending|most read|thematically|share this|about the author|leave a (?:reply|comment)|comments?$|weitere |mehr (?:zum|news|von|artikel)|das könnte|auch interessant|ähnliche|lire aussi|à lire|"
    r"sur le même|articles? (?:similaires|liés)|articoli correlati|leggi anche|te puede interesar|noticias relacionadas|leia também|lees ook|læs også|läs också|les også|zobacz (?:też|także)|czytaj)",
    re.I,
)


def body(sheet: Sheet) -> list[str]:
    """The lines of the article itself, without what the page shows around it."""
    told = next(
        (
            str(thing["articleBody"])
            for thing in things(sheet)
            if _ARTICLE.search(kind(thing)) and thing.get("articleBody")
        ),
        "",
    )
    if len(told) > 300:
        return re.split(r"(?<=[.!?])\s+(?=[^\W\d_a-z])", plain(told))
    title, heads = headline(sheet), [(line, words) for line, words in sheet.heads if len(words) > 12]
    alike = (line for line, words in heads if flat(words)[:30] in flat(title) or flat(title)[:30] in flat(words))
    first = next(alike, heads[0][0] if heads else 0)
    lines = sheet.lines[first:]
    text = 0
    for at, line in enumerate(lines[1:], 1):
        if text > 1 and len(line) < 90 and _MORE.search(line):  # above the text "share this" is only a button
            lines = lines[:at]
            break
        text += len(line) > 40
    return [line for line in lines if len(line) > 40] or lines


def headline(sheet: Sheet) -> str:
    """The title of an article, without the name of the website behind it."""
    told = next(
        (
            plain(str(thing["headline"]))
            for thing in things(sheet)
            if _ARTICLE.search(kind(thing)) and thing.get("headline")
        ),
        "",
    )
    title = told or sheet.about.get("og:title", "")
    if len(title) < 12:
        title = next((words for _, words in sheet.heads if len(words) > 12), "") or sheet.about.get("title", "")
    return re.split(r"\s[|–—]\s(?=[^|–—]{2,40}$)", title)[0].strip()


def _beside_the_heading(sheet: Sheet, url: str) -> date | None:
    """The first date near the main heading: above it or a few lines below."""
    title = flat(sheet.about.get("title", ""))
    at = next((line for line, words in sheet.heads if len(words) > 12 and flat(words)[:40] in title), None)
    at = at if at is not None else next((line for line, words in sheet.heads if len(words) > 12), None)
    if at is None:
        return None
    near = [*sheet.lines[at : at + 9], *reversed(sheet.lines[max(0, at - 6) : at])]
    return next(
        (day for line in near if len(line) < 56 for day in named(line, land(url))), None
    )  # a byline, no sentence


def of_article(text: str, url: str, where: str = OWN, names: tuple[str, ...] = (), far: bool = False) -> Passage | None:
    """The article on this page, or None when its page does not say when it came out. Of another website's article only what stands around the company's name,
    and none of a guide. The name has to stand at its beginning, or with `far` anywhere in it."""
    sheet = read(text)
    day = published(sheet, url, loose=where == OWN)
    if not day or (where == WEB and is_guide(sheet)):
        return None
    title, lines = headline(sheet), body(sheet)
    if found := next(
        (_ALREADY.search(line) for line in lines[:60] if _ALREADY.search(line) and named(line, land(url))), None
    ):
        earlier = [one for line in lines[:60] if found[0] in line for one in named(line, land(url))]
        day = min([day, *earlier])
    before: list[str] = []
    if names:
        beginning = flat(f"{title} {sheet.about.get('title', '')} {' '.join(lines)[: None if far else 500]}")
        if not any(flat(name) in beginning for name in names):
            return None  # its name comes up somewhere below: the article is about something else
        before = earlier_days(lines, day)
        lines = around(lines, names)
    return Passage(url, title[:200], " ".join(lines)[:3_000], day, where, whole=True, before=" ".join(before))


_ANNOUNCED = re.compile(
    r"announc|launch|unveil|reveal|introduc|publish|releas|report|sign(?:ed|s)|clos(?:ed|es)|agree|acqui|open(?:ed|s)|start|since|on sale|angekünd|vorgestell|eröffn|gestartet|annonc|lanc|présent|"
    r"anunci|present|lanz|abiert|annunci|inaugur|aangekond|gelanceer|ogłosi|ogłoszon|uruchomi|oznám|bejelent|anunț|objavi|najavi|paskelb|meddel|lanser|julkist|duyur",
    re.I,
)


def earlier_days(lines: list[str], day: date) -> list[str]:
    """What the page says of the days before its own: "announced on 8 December". Then it is no news on the 15th."""
    found = []
    for line in lines[:120]:
        for sentence in re.split(r"(?<=[.!?])\s+(?=[^\W\d_a-z])", line):
            if (
                len(sentence) < 500
                and _ANNOUNCED.search(sentence)
                and any(timedelta(1) < day - one < timedelta(400) for one in recalled(sentence, day))
            ):
                found.append(sentence[:260])
    return found[:3]


def around(lines: list[str], names: tuple[str, ...]) -> list[str]:
    """The first lines, and those that name the company with one more behind each."""
    good = {0, 1}
    wanted = [flat(name) for name in names]
    for at, line in enumerate(lines):
        if any(name in flat(line) for name in wanted):
            good.update((at, at + 1))
    return [lines[at] for at in sorted(good) if at < len(lines)]


# A page that lists news.


def of_list(text: str, url: str, homes: set[str]) -> list[Passage]:
    """Each date on the page, with what stands in the same box or below it."""
    sheet, found = read(text), list[Passage]()
    for thing in things(sheet):
        if (
            _ARTICLE.search(kind(thing))
            and (day := given(thing.get("datePublished")))
            and (title := str(thing.get("headline") or thing.get("name") or ""))
        ):
            link = thing.get("url") or thing.get("mainEntityOfPage") or ""
            link = link.get("@id", "") if isinstance(link, dict) else link
            found.append(
                Passage(
                    urljoin(url, str(link)) if link else url,
                    plain(title)[:200],
                    plain(str(thing.get("description") or ""))[:1_000],
                    day,
                    page=url,
                )
            )
    dated = [
        (at, days[0])
        for at, line in enumerate(sheet.lines)
        if len(line) < 400 and len(days := named(line, land(url))) == 1
    ]
    for number, (at, day) in enumerate(dated[:MOST_ENTRIES]):
        begins, ends, firm = _entry(sheet, at, dated, number)
        heads = [
            line
            for line, words in sheet.heads
            if begins <= line < ends and len(words) > 8 and not named(words, land(url))
        ]
        parts = [(begins, ends)] if len(heads) < 2 else list(zip([begins, *heads[1:]], [*heads[1:], ends], strict=True))
        found += [one for part in parts if (one := _part(sheet, *part, day, url, homes, firm))]
    return list({(one.url, one.day, one.title): one for one in found if one.title}.values())


def _part(sheet: Sheet, begins: int, ends: int, day: date, url: str, homes: set[str], firm: bool) -> Passage | None:
    """One entry: its heading, its own link, and its words. A link without words often lies over the whole card and stands behind its last line."""
    links = [
        (words_only(words), urljoin(url, href))
        for words, href, line in sheet.links[:3_000]
        if (begins <= line < ends or (line == ends and not words.strip()))
        and not href.startswith(("#", "mailto:", "tel:", "javascript:"))
    ]
    links = [
        (words, link.split("#")[0])
        for words, link in links
        if registrable(link) in homes and len(urlsplit(link).path) > 2
    ][:40]
    lines = [line for line in sheet.lines[begins:ends] if len(line) > 2]
    title = next(
        (
            words
            for line, words in sheet.heads
            if begins <= line < ends and len(words) > 8 and not named(words, land(url))
        ),
        "",
    )
    title = title or _by_address(lines, [link for _, link in links])
    title = title or max(
        (words for words, _ in links if len(words) > 12 and not named(words, land(url))), key=len, default=""
    )
    title = title or next((line for line in lines if len(line) > 12 and not named(line, land(url))), "")
    if not title:
        return None
    fits = {one: _fits(words, one, title, url) for words, one in links}
    worth = max(fits.values(), default=0)
    best = [one for one in fits if fits[one] == worth]
    link = best[0] if len(best) == 1 else url
    return Passage(link if worth else url, title[:200], " ".join(lines)[:1_500], day, page=url, firm=firm)


#: Addresses under which news is told.
TELLS = re.compile(
    r"news|press|blog|post|article|aktuell|actualit|notic|novost|vijest|stiri|naujien|nyhe|changelog|release|announce|updates|media|stories",
    re.I,
)


def _long(text: str) -> set[str]:
    return set(re.findall(r"[^\W_]{4,}", flat(text)))


def _slug(link: str) -> set[str]:
    """The words of an address: /news/acme-opens-a-plant-in-leeds."""
    return _long(urlsplit(link).path.rstrip("/").rsplit("/", 1)[-1])


def _by_address(lines: list[str], links: list[str]) -> str:
    """The line that the address of a link repeats. That is the headline, where no mark of the page says which line it is."""
    shared, _, line = max(
        ((len(_slug(link) & _long(line)), -at, line) for link in links for at, line in enumerate(lines)),
        default=(0, 0, ""),
    )
    return line if shared > 2 else ""


def same_headline(one: str, other: str) -> bool:
    """Do two headlines say the same, perhaps one of them shorter?"""
    words, others = _long(one), _long(other)
    return not words or not others or len(words & others) >= 0.5 * min(len(words), len(others))


def _fits(words: str, link: str, title: str, page: str) -> float:
    """How well a link sounds like the entry's own article: its words are the title, its address repeats the title, or it lies below the page that lists it.
    One without words whose address speaks of something else belongs to the card before or behind this one."""
    if host(link) != host(page) and not TELLS.search(host(link).partition(".")[0]):
        return 0
    same_words = flat(title)[:30] in flat(words) or (len(words) > 12 and flat(words)[:30] in flat(title))
    slug, shared = _slug(link), len(_slug(link) & _long(title))
    if not words and len(slug) > 2 and not shared:
        return 0
    below = link.startswith(page.rstrip("/") + "/")
    return 4 * same_words + (2 * shared / len(slug) if shared > 1 else 0) + 0.5 * below


def _entry(sheet: Sheet, at: int, dated: list[tuple[int, date]], number: int) -> tuple[int, int, bool]:
    """The lines that belong to the date in line `at`, and whether that is certain: the largest box that holds no other date. Without one, what follows
    until the next date, and that is certain only where a heading comes right behind the date and none right before it."""
    others = [line for line, _ in dated if line != at]
    boxes = [
        (first, end)
        for first, end in sheet.boxes
        if first <= at < end and not any(first <= line < end for line in others)
    ]
    if boxes:
        first, end = max(boxes, key=lambda box: box[1] - box[0])
        if sum(len(line) for line in sheet.lines[first:end]) > 40:
            return first, end, True
    after = min(dated[number + 1][0] if number + 1 < len(dated) else len(sheet.lines), at + 14)
    heads = [line for line, _ in sheet.heads]
    behind = any(at <= line <= at + 4 and line < after for line in heads)
    return at, after, behind and not any(at - 4 <= line < at for line in heads)
