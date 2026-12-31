"""Websites that say nothing about whose they are, and a company of the same name in the search results. All companies and people are invented."""

from __future__ import annotations

import pytest
from whorunsit.lines import read
from whorunsit.web import Page

from buyer_finder import finder as buyers
from company_finder.finder import Finder as Companies
from people_finder import finder as f
from people_finder import parked, question, site
from people_finder.finder import Finder
from people_finder.model import Model
from people_finder.search import Result, Search
from signal_finder import own
from signal_finder.finder import Finder as Signals

LANDER = (
    '<!DOCTYPE html><html><head><script>window.onload=function(){window.location.href="/lander"}</script></head></html>'
)
FOR_SALE = "<html><title>acmesheds.com</title><body><h1>acmesheds.com</h1><p>This domain is for sale. Buy this domain now!</p></body></html>"
ADVERTS = '<html data-adblockkey="MFwwDQYJKoZI"><title>acmesheds.com</title><body><div id="target"></div><script src="/x.js"></script></body></html>'
EMPTY = "<html><head><title>acmesheds.com</title></head><body></body></html>"
NGINX = "<html><title>Welcome to nginx!</title><body><h1>Welcome to nginx!</h1><p>If you see this page, the web server is working.</p></body></html>"
APP = '<html><head><title>Acme Sheds</title></head><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div><script src="/app.js"></script></body></html>'
BARE_APP = '<html><head></head><body><div id="root"></div><script src="/app.js"></script></body></html>'
CHECK = "<html><title>Just a moment...</title><body>Checking your browser</body></html>"
NOT_THERE = Page("", 404, "", "not found")
REFUSED = Page("", 403, "", "refused", "the site answers with 403")

NAMESAKE = Result("https://journal.example/x", "Acme Sheds, Paris", "Ann Lee, president of Acme Sheds, Paris")
OTHER = Result("https://prizes.example/y", "Prizes", "Acme Sheds of Paris: Ann Lee, president, takes the prize")
DIRECTORY = Result("https://directory.example/acme", "Acme Sheds", "Acme Sheds, Paris. www.acmesheds.com. President: Ann Lee")  # fmt: skip


class FakeModel(Model):
    def __init__(self):
        super().__init__("", dict)
        self.asked = []

    def copy(self):
        return self

    def ask(self, system, user, shape, most=2500, think="MINIMAL"):
        self.asked.append(user)
        if system == question.WHO:
            return {"name": "Acme Sheds", "town": "Paris", "country": "FR", "words": ["CEO"]}
        one = {"name": "Ann Lee", "job": "president", "result": 1}
        sure = "sure" if "\nCompany: " in user else "likely"  # the second time it knows the town too
        return {"candidates": [{**one, "same_company": "yes", "today": "yes"}], **one, "sure": sure, "doubt": ""}


@pytest.fixture
def ask(monkeypatch):
    """ask(front page, results): what the finder says of acmesheds.com. `more` are other pages; whatever is not there is a 404."""

    def asking(front, results, finder=Finder, **more):
        there = {"https://acmesheds.com/": front, **{url.replace("__", "://"): page for url, page in more.items()}}

        class Reader:
            def get(self, url):
                page = there.get(url, NOT_THERE)
                return Page(url, 200, page) if isinstance(page, str) else Page(url, page.status, "", page.reason, page.note)  # fmt: skip

        def find(self, words, site="", most=10):
            self.count += 1
            return [] if site else list(results)

        monkeypatch.setattr(site, "Reader", Reader)
        monkeypatch.setattr(site.registers, "officers", lambda *a, **k: [])
        monkeypatch.setattr(Search, "find", find)
        return finder(FakeModel(), Search("linkup", "k")).find("acmesheds.com")

    return asking


NOTHING = {
    "sent on by a script": LANDER,
    "for sale": FOR_SALE,
    "adverts by a script": ADVERTS,
    "empty": EMPTY,
    "no body at all": Page("", 200, "", "not a page", "it is empty"),
    "a new server": NGINX,
    "404 everywhere": NOT_THERE,
    "no such name": Page("", 0, "", "no such site"),
}
SOMEBODY = {
    "blocked": REFUSED,
    "too slow": Page("", 0, "", "too slow"),
    "robots": Page("", 0, "", "robots"),
    "a fault for now": Page("", 503, "", "cannot connect", "the site has a fault of its own (503)"),
    "an app": APP,
    "a bare app": BARE_APP,
    "a check for humans": CHECK,
}


@pytest.mark.parametrize("front", NOTHING.values(), ids=NOTHING)
def test_the_name_alone_proves_nothing(ask, front):
    answer = ask(front, [NAMESAKE, OTHER])
    assert not answer and answer.level == "nobody" and not answer.source and not answer.trouble
    assert answer.why.startswith((parked.PARKED, parked.BROKEN)) and "Ann" not in answer.why


@pytest.mark.parametrize("front", NOTHING.values(), ids=NOTHING)
def test_a_page_that_names_the_address_does(ask, front):
    answer = ask(front, [NAMESAKE, DIRECTORY])
    assert (answer.name, answer.level) == ("Ann Lee", "sure") and answer.source == DIRECTORY.url
    assert "the website is empty" in answer.doubt or "no page" in answer.doubt


def test_one_page_alone_is_only_likely(ask):
    assert ask(LANDER, [DIRECTORY]).level == "likely"


def test_the_same_company_in_the_same_place_as_in_the_directory(ask):
    listed = DIRECTORY._replace(text="Acme Sheds, Paris. www.acmesheds.com")
    assert ask(LANDER, [NAMESAKE, OTHER, listed]).name == "Ann Lee"
    elsewhere = DIRECTORY._replace(text="Acme Sheds, Leeds. www.acmesheds.com")
    assert not ask(LANDER, [NAMESAKE, OTHER, elsewhere])


def test_an_old_page_of_its_own_makes_nobody_sure(ask):
    old = Result("https://acmesheds.com/team", "Team", "Ann Lee, president of Acme Sheds, Paris")
    answer = ask(NOT_THERE, [old, NAMESAKE, OTHER])
    assert (answer.name, answer.level) == ("Ann Lee", "likely")


def test_a_page_behind_the_search_that_links_the_address(ask):
    page = '<html><body><h1>Acme Sheds</h1><p>President: Ann Lee</p><a href="https://acmesheds.com">Website</a></body></html>'
    answer = ask(LANDER, [NAMESAKE], **{"https__journal.example/x": page})
    assert (answer.name, answer.level, answer.step) == ("Ann Lee", "likely", "3")


@pytest.mark.parametrize("front", SOMEBODY.values(), ids=SOMEBODY)
def test_a_website_we_cannot_see_is_not_empty(ask, front):
    answer = ask(front, [NAMESAKE, OTHER])
    assert (answer.name, answer.level) == ("Ann Lee", "sure") and parked.PARKED not in answer.doubt


@pytest.mark.parametrize("more", [{"https__www.acmesheds.com/": APP}, {"https__www.acmesheds.com/": REFUSED}])
def test_a_404_that_is_not_everywhere(ask, more):
    assert ask(NOT_THERE, [NAMESAKE, OTHER], **more).level == "sure"


def test_a_404_beside_a_server_that_fails(ask):
    fails = Page("", 500, "", "cannot connect", "the site has a fault of its own (500)")
    assert not ask(NOT_THERE, [NAMESAKE, OTHER], **{"https__www.acmesheds.com/": fails})


def test_a_404_of_the_front_page_alone(ask):
    shop = Result("https://acmesheds.com/en/shop", "Shop", "Garden sheds")
    there = {shop.url.replace("://", "__"): "<html><body><h1>Shop</h1></body></html>"}
    assert ask(NOT_THERE, [NAMESAKE, OTHER, shop], **there).level == "sure"
    assert not ask(NOT_THERE, [NAMESAKE, OTHER, shop])


def test_without_a_search_a_parked_page_costs_nothing(ask, monkeypatch):
    ask(FOR_SALE, [])
    model = FakeModel()
    answer = Finder(model).find("acmesheds.com")
    assert not answer and answer.why.startswith(parked.PARKED) and not model.asked


@pytest.mark.parametrize(
    "page, empty",
    [
        ("<title>Acme Sheds</title><body></body>", False),
        ('<body><img src="/sheds.jpg"></body>', False),
        ('<frameset><frame src="/home.htm"></frameset>', False),
        ('<script>window.location.href="/en/home"</script>', False),
        ("<script>document.cookie='a=1';location.reload()</script>", False),
        ("<body><p>Acme Sheds. Our website is under maintenance.</p></body>", False),
        ("<body><p>Our website is under construction. Acme Sheds, office@acmesheds.com</p></body>", False),
        ("<body><p>This website is under construction.</p></body>", True),
        ("<body><p>This account has been suspended.</p></body>", True),
        ('<body><script src="https://img1.wsimg.com/parking-lander/static/js/main.js"></script></body>', True),
        ("<title>www.acmesheds.com</title><body></body>", True),
        ('<meta http-equiv="refresh" content="0;url=/cgi-sys/defaultwebpage.cgi">', True),
        ('<meta http-equiv="refresh" content="0;url=/en/">', False),
        ("<body><p>Sheds for sale in Leeds, and we buy old ones.</p></body>", False),
    ],
)
def test_empty_or_not(page, empty):
    said = parked.nothing_there("acmesheds.com", Page("https://acmesheds.com/", 200, page), read(page))
    assert said == (parked.PARKED if empty else "")


def test_an_address_that_leads_on_to_a_seller_of_addresses():
    shut = Page("https://forsale.godaddy.com/forsale/acmesheds.com", 403, "", "refused")
    assert parked.nothing_there("acmesheds.com", shut, read("")) == parked.PARKED
    assert not parked.nothing_there("sedo.com", Page("https://sedo.com/", 403, "", "refused"), read(""))


# The other three questions.


def test_news_of_a_namesake_is_no_news(ask):
    answer = ask(LANDER, [NAMESAKE], Signals)
    assert not answer and answer.why.startswith(parked.PARKED) and answer.searches == 0


def test_a_parked_website_sells_nothing(monkeypatch):
    reader = type("Reader", (), {"get": lambda self, url: Page(url, 200, FOR_SALE)})()
    its = own.front("acmesheds.com", reader)
    assert its.page.reason == parked.PARKED and not its.page.text
    monkeypatch.setattr(buyers.Desk, "front_of", lambda self, website: its)
    assert buyers._Run("acmesheds.com", 7, FakeModel(), None).know(None) == parked.PARKED


def test_facts_come_only_from_pages_that_name_the_address(ask):
    answer = ask(LANDER, [NAMESAKE, OTHER], Companies)
    assert not answer and answer.model_usd == 0


def test_whoever_asked_not_to_be_named_is_not(ask, monkeypatch):
    monkeypatch.setattr(f, "is_removed", lambda name, website: True)
    answer = ask(LANDER, [NAMESAKE, DIRECTORY])
    assert not answer and answer.why == "whoever runs it asked not to be named here"
