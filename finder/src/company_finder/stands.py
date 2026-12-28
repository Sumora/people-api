"""Does it stand there? Whatever the model says is compared with the page by these few functions, and always by whole words: "Acme AB" does not stand in "Acme | About us"."""

from __future__ import annotations

import re
from functools import lru_cache
from itertools import accumulate
from typing import NamedTuple

from whorunsit.words import fold, fold_with_places

from .words import plain

EASTERN = "฀-໿぀-ヿ㐀-鿿가-힯"
#: A word, a number, or one sign of a writing that has no spaces. "Campanile35010" is two pieces.
_PIECE = re.compile(rf"\d+|[{EASTERN}]|[^\W\d_{EASTERN}]+")
_ENGLISH = re.compile(r"\b(?:the|and|with|our|your|for|from)\b")  # none of them is a word of another language
#: They say how something is done, and are no part of what it is.
ANY_SENTENCE = frozenset(["makes", "sells", "suppli", "provid", "offers", "offer", "servic", "produc", "compan", "busine", "includ", "variou", "differ", "genera", "specia", "profes", "custom", "client", "people", "indivi", "privat", "public", "local", "intern", "nation", "region", "world", "through", "within", "across", "suppor", "soluti", "organi", "manage", "operat"])  # fmt: skip


@lru_cache(maxsize=256)
def _joined(text: str) -> tuple[str, frozenset[int]]:
    """The pieces of a text without anything between them, and where they begin and end."""
    pieces = _PIECE.findall(fold(text))
    return "".join(pieces), frozenset((0, *accumulate(map(len, pieces))))


def _holds(quote: str, text: str) -> bool:
    mine, (there, borders) = _joined(quote)[0], _joined(text)
    at = there.find(mine) if len(mine) > 1 else -1
    while at >= 0:
        if at in borders and at + len(mine) in borders:
            return True
        at = there.find(mine, at + 1)
    return False


def quoted(quote: str, text: str) -> bool:
    """Do these words stand there, whatever signs are between them? Of a quote in pieces ("... | ...") every piece has to."""
    pieces = [piece for piece in re.split(r"[|\n…]|\.\.\.", quote[:800]) if _joined(piece)[0]]
    return _holds(quote[:800], text) or (len(pieces) > 1 and all(_holds(piece, text) for piece in pieces))


def roughly(quote: str, text: str) -> bool:
    """Is most of a longer quote there? A model copies a sentence with a word changed or left out: four words at a time, or its long words close together."""
    if quoted(quote, text):
        return True
    mine, there = plain(quote).split()[:40], plain(text).split()
    whole = f" {' '.join(there)} "
    held = {
        at + step for at in range(len(mine) - 3) if f" {' '.join(mine[at : at + 4])} " in whole for step in range(4)
    }
    if len(mine) >= 5 and len(held) >= 0.6 * len(mine):
        return True
    long = {word for word in mine if len(word) > 4}
    where = {one: [at for at, word in enumerate(there) if one in word] for one in long} if len(long) > 2 else {}
    starts = sorted(at for places in where.values() for at in places)
    return any(
        sum(any(start <= at < start + 40 for at in places) for places in where.values()) >= 0.8 * len(long)
        for start in starts[:200]
    )


class Span(NamedTuple):
    """Where the pieces of an address stand beside each other: which of them are missing, and the page's own words for that place."""

    missing: list[str]
    text: str


def beside(value: str, text: str, room: int = 14, strict: bool = True) -> Span | None:
    """The place where the numbers of an address and most of its words stand together. With `strict`, another number between them means two places mixed up."""
    folded, places = fold_with_places(text)
    there = [(hit[0], hit.start(), hit.end()) for hit in _PIECE.finditer(folded)]
    mine = list(dict.fromkeys(_PIECE.findall(fold(value))))
    numbers = {one for one in mine if one.isdigit()}
    best: tuple[int, int, int, set[str]] | None = None
    for at, (word, _, _) in enumerate(there):
        if word not in mine:
            continue
        seen: set[str] = set()
        for on in range(at, min(len(there), at + len(mine) + room)):
            piece = there[on][0]
            if piece in mine:
                seen.add(piece)
                if numbers <= seen and (
                    best is None
                    or len(seen) > len(best[3])
                    or (len(seen) == len(best[3]) and on - at < best[1] - best[0])
                ):
                    best = at, on, len(seen), set(seen)
                if len(seen) == len(mine):
                    break
            elif strict and piece.isdigit():
                break
    if not best or len(mine) < 2:
        return None
    first, last = places[there[best[0]][1]], places[there[best[1]][2] - 1] + 1
    return Span([one for one in mine if one not in best[3]], text[first:last])


def is_english(text: str) -> bool:
    small = plain(text)
    return len(_ENGLISH.findall(small)) >= 0.02 * len(small.split())


def telling(text: str) -> set[str]:
    """The beginnings of the longer words, but for those that stand in any sentence about a company."""
    return {word[:6] for word in plain(text).split() if len(word) > 4} - ANY_SENTENCE


def covered(sentence: str, text: str) -> float:
    """How many of the telling words of an English sentence stand in an English text, as a share; 1.0 where that cannot be said."""
    mine = telling(sentence)
    if len(mine) < 2 or not is_english(text):
        return 1.0
    there = {word[:6] for word in plain(text).split()}
    return sum(one in there or any(word.startswith(one[:5]) for word in there) for one in mine) / len(mine)
