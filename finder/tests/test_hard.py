"""What strangers can do to a finder that everybody may ask: endless pages, keys that are none, pages that lie."""

from __future__ import annotations

import time
from datetime import date

import pytest
from test_finder import FRONT, FakeModel, call, company, finder, pages, said, server, web  # noqa: F401

from company_finder.check import mailbox
from company_finder.site import Passage
from people_finder import finder as f
from people_finder import post, question
from people_finder.question import names_website, stands
from people_finder.search import KeyRefused, Result, Search
from people_finder.server import _question
from signal_finder import jobs, own
from signal_finder.passages import blocks
from signal_finder.web import fresh as web_of


@pytest.mark.parametrize("tag", ["url", "sitemap", "item", "position", "URL"])
def test_three_megabytes_of_open_tags_hold_up_nobody(tag):
    text, began = f"<{tag}>" * (3_000_000 // (len(tag) + 2)), time.monotonic()
    assert own.of_map(text) == [] and blocks(text, tag.lower()) == []
    for service in ("teamtailor", "personio"):
        assert jobs.open_jobs(jobs.Board(service, "acme"), text) == []
    assert time.monotonic() - began < 3


def test_a_site_map_is_still_read():
    text = (
        "<urlset><url>\n<loc>https://a.com/news/x</loc><lastmod>2026-12-20</lastmod></url><url><loc>https://a.com/open"
    )
    assert own.of_map(text) == [("https://a.com/news/x", date(2026, 12, 20))]


def refuse(status):
    def ask(service, *_, **__):
        raise post.Trouble(service, status)

    return ask


@pytest.mark.parametrize("status", [401, 402, 403])
def test_a_refused_key_ends_the_question_only_for_whom_it_belongs_to(pages, monkeypatch, status):  # noqa: F811
    monkeypatch.setattr(post, "ask", refuse(status))
    one = finder(lambda *_: said())
    with pytest.raises(KeyRefused) as refused:
        one.find("acme.com", search=Search("linkup", "nonsense", strict=True))
    assert refused.value.model_usd == 0 and "nonsense" not in str(refused.value)
    assert one.find("acme.com").searches == 0  # our own key: goes on without


def test_the_server_says_that_a_key_was_refused(server, monkeypatch):  # noqa: F811
    monkeypatch.undo()
    monkeypatch.setattr(post, "ask", refuse(401))
    monkeypatch.setattr(f.site, "quick", lambda *_: [])
    status, body = call(server, {"website": "acme.com", "search": {"provider": "linkup", "key": "nonsense"}})
    assert status == 400 and body["error"] == "search_key_refused" and body["cost_usd"] == 0


def test_a_no_costs_nothing_and_an_answer_says_what_the_model_cost(server):  # noqa: F811
    assert call(server, {"website": "acme.com"}, secret="wrong")[1]["cost_usd"] == 0
    assert call(server, {"website": "acme.com"}, path="/nothing")[1]["cost_usd"] == 0
    body = call(server, {"website": "acme.com"})[1]
    assert 0 < body["model_usd"] < body["cost_usd"]


def test_a_search_without_an_answer_stays_on_the_bill(monkeypatch):
    monkeypatch.setattr(post, "ask", refuse(0))
    mine = Search("linkup", "k", strict=True)
    assert mine.find("x") == [] and mine.count == 1 and mine.usd > 0


def test_nobody_is_asked_after_the_end():
    began = time.monotonic()
    with pytest.raises(post.Trouble):
        post.ask("x", "https://a.invalid", {}, None, until=began + 0.1)
    assert time.monotonic() - began < 0.2


def test_words_and_not_letters():
    assert not stands("Ann Lee", "We are planning to sleep")
    assert stands("Ann Lee", "Ann Lee's sheds") and stands("Ann Lee", "TeamAnn LeeCEO") and stands("ANN LEE", "Ann Lee")
    assert stands("Ann McDonald", "ANN MCDONALD, owner") and stands("Jan Kowalski", "firma Jana i Jan Kowalskiego")
    assert stands("山田太郎", "代表取締役山田太郎")


def test_the_very_address():
    assert names_website("acme.com", "see www.Acme.com/team") and names_website("acme.com", "mail: a@acme.com.")
    for other in ("notacme.com", "acme.community", "acme.com.au", "my-acme.com", "acme.com-x.org"):
        assert not names_website("acme.com", f"see {other}")


def test_one_stranger_s_page_is_not_sure(pages, web):  # noqa: F811
    web[0][0] = Result("https://liar.example/x", "Mallory", "Mallory Lee, CEO of acme.com")
    answer = finder(lambda *_: said("Mallory Lee")).find("acme.com")
    assert answer.level == "likely" and question.ONE_PAGE in answer.doubt
    web[0].append(Result("https://second.example/y", "", "acme.com is run by Mallory Lee"))
    assert finder(lambda *_: said("Mallory Lee")).find("acme.com").level == "sure"


@pytest.mark.parametrize(
    ("website", "box", "good"),
    [
        ("acme.com", "info@acme.com", True),
        ("acme.com", "acme@acme.com", True),
        ("acme.com", "sales.uk@acme.com", True),
        ("acme.com", "ann.lee@acme.com", False),
        ("acme.com", "office.okafor@acme.com", False),
        ("smith.com", "jsmith@smith.com", False),
        ("patel.co.uk", "hetal.patel@patel.co.uk", False),
        ("annlee.com", "ann.lee@annlee.com", False),
        ("annlee.com", "annlee@gmail.com", False),
    ],
)
def test_the_mailbox_of_a_house_and_never_of_a_person(website, box, good):
    found = mailbox([Passage(f"https://{website}/", "home", f"Write to {box} today", True)], website)
    assert bool(found) is good


def test_the_spare_search_takes_over_for_whoever_has_paid(monkeypatch):
    asked = []

    def ask(service, *_, **__):
        asked.append(service)
        if service == "linkup":
            raise post.Trouble(service, 402)
        return {"results": [{"url": "https://acme.com/x", "title": "T", "text": "body"}]}

    monkeypatch.setattr(post, "ask", ask)
    keys = {"LINKUP_API_KEY": "a", "EXA_API_KEY": "b", "TAVILY_API_KEY": "c"}
    ours = Search.from_env({**keys, "PEOPLE_FINDER_SEARCH": "linkup", "PEOPLE_FINDER_SPARE": "exa"})
    assert ours.copy().find("x") == [] and asked == ["linkup"]
    mine = ours.copy(paid=True)
    assert [one.text for one in mine.find("x")] == ["body"] and (mine.count, mine.usd, mine.trouble) == (1, 0.007, "")
    assert _question("/find", b'{"website": "a.com", "paid": true}', ours)[1]["search"].after.name == "exa"
    assert _question("/find", b'{"website": "a.com"}', ours)[1]["search"] is None
    assert web_of(ours.copy(paid=True), "news", date(2026, 12, 20), date(2026, 12, 28))[0].url == "https://acme.com/x"
    more = {
        "PEOPLE_FINDER_SEARCH": "linkup,tavily",
        "PEOPLE_FINDER_SPARE": "exa",
        "PEOPLE_FINDER_PRICES": "tavily=0.001",
    }
    several = Search.from_env({**keys, **more})
    assert several.copy(paid=True).after.after.name == "exa" and several.copy().after.after is None
    free = several.copy()
    assert free.find("x") and (free.name, free.usd) == ("tavily", 0.001)
