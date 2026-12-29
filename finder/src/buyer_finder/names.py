"""Names of companies, compared as people would; and texts without the names of persons, for this answer names nobody."""

from __future__ import annotations

import re

from people_finder.question import fold
from signal_finder.days import flat
from signal_finder.web import has


def names_person(text: str, people: str, company: str = "") -> bool:
    """Does one of these persons stand there, with the whole name or the last one? Companies may be called like their founders."""
    low, its = flat(text), flat(company)
    for one in re.split(r",|;|&| and ", flat(people)):
        words = one.split()
        if (
            len(words) > 1
            and one.strip() not in its
            and (has(low, one.strip()) or (len(words[-1]) > 3 and words[-1] not in its and has(low, words[-1])))
        ):
            return True
    return False


def nameless(what: str, people: str) -> str:
    """ "named Jane Roe as its finance chief" and "named Jane Roe finance chief" become "named a new finance chief"."""
    for one in re.split(r",|;| and ", people):
        name = re.sub(r"^(?:dr|mr|mrs|ms|prof)\.? ", "", one.strip(), flags=re.I)
        if " " not in name:
            continue
        who = rf"(?:(?:Dr|Mr|Mrs|Ms|Prof)\.? )?{re.escape(name)}"
        link = r"(?:as|to be|to the (?:role|position|post) of|to) "
        what = re.sub(rf"{who},? {link}(?:(?:its|the|their|an?) )?(?:new )?", "a new ", what, flags=re.I)
        what = re.sub(
            rf"\b(named|names|appointed|appoints|hired|hires|promoted|promotes|elevated) {who},? (?:(?:its|the|their|an?) )?(?:new )?",
            r"\1 a new ",
            what,
            flags=re.I,
        )
    return what


#: What companies add to their names, and newspapers leave out.
_LAWS = re.compile(
    r"(?:[,.]\s*|\s+)(?:a/s|s\.a|s\.l|s\.p\.a|s\.r\.[lo]|d\.o\.o|a\. ?s|sp\. ?z ?o\. ?o|k/s|ltda|inc|incorporated|llc|llp|lp|ltd|limited|plc|corp|corporation|co|company|gmbh|ag|se|sa|sas|srl|spa|bv|nv|ab|oy|as|aps|pvt|pte|pty|private|holdings?|group)(?!\w)\.?",
    re.I,
)


def short(company: str) -> str:
    """Its name without what the law adds to it."""
    before = re.sub(r"\s*\([^()]*\)", "", company).strip()
    name = before
    while (cut := _LAWS.sub("", name).strip(" ,.")) and cut != name:
        name = cut
    name = re.sub(r"\s+(?:and|&|und|et|y)$", "", name)  # "Eli Lilly and Company"
    return name or before


def key(company: str) -> str:
    """Two spellings of one company are the same here."""
    return re.sub(r"^the(?=....)", "", re.sub(r"[^\w]|_", "", flat(short(company))))


def same_company(one: str, other: str) -> bool:
    """ "Campfire" and "Campfire Software" are one, "Campfire" and "Camp" are not."""
    first, second = sorted((fold(short(one)).split(), fold(short(other)).split()), key=len)
    return key(one) == key(other) or (bool(first) and len("".join(first)) > 3 and second[: len(first)] == first)


def names_company(text: str, company: str) -> bool:
    low = flat(text)
    return has(low, short(company)) or (len(key(company)) > 5 and key(company) in re.sub(r"[\W_]", "", low))


def plain_marks(text: str) -> str:
    """A text without the marks and links of Markdown that a search leaves in it."""
    text = re.sub(r"!?\[([^\[\]]{0,200})\]\([^()\s]{0,500}\)", r"\1", text)
    return " ".join(re.sub(r"[*#_`\\]+", " ", text).split())
