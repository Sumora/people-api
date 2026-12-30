"""Pages that several questions share for two minutes."""

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from whorunsit import web
from whorunsit.web import Page, Reader

from people_finder import server, site


@pytest.fixture
def read(monkeypatch):
    """Which pages were really read. `read.says[url]` is the page, or what makes it."""
    monkeypatch.setattr(site, "SHARED_SECONDS", 120.0)
    monkeypatch.setattr(site, "_SHARED", shared := site._Shared())
    monkeypatch.setattr(site, "forget", shared.forget)
    asked: list[str] = []

    def get(_, url):
        asked.append(url)
        time.sleep(0.02)
        return says[url]() if url in says else Page(url, 200, f"the page {url}")

    says: dict = {}
    monkeypatch.setattr(Reader, "get", get)
    get.asked, get.says = asked, says
    return get


def test_questions_at_the_same_moment_read_a_page_once(read):
    with ThreadPoolExecutor(12) as pool:
        found = list(pool.map(lambda _: site.Memory().get("https://a.com/").text, range(12)))
    assert found == ["the page https://a.com/"] * 12 and read.asked == ["https://a.com/"]


def test_only_the_server_shares(read, monkeypatch):
    monkeypatch.setattr(site, "SHARED_SECONDS", 0.0)
    for _ in range(3):
        site.Memory().get("https://a.com/")
    assert len(read.asked) == 3


def test_what_could_not_be_read_is_tried_again_by_the_next_one(read):
    read.says["https://a.com/"] = lambda: Page("https://a.com/", 0, "", "too slow")
    one = site.Memory()
    assert one.get("https://a.com/").reason == one.get("https://a.com/").reason == "too slow" and len(read.asked) == 1
    del read.says["https://a.com/"]
    assert site.Memory().get("https://a.com/").text and len(read.asked) == 2


def test_nobody_waits_long_for_a_page_that_is_stuck_with_another_question(read, monkeypatch):
    monkeypatch.setattr(site, "SHARED_WAIT", 0.05)
    stuck, began = threading.Event(), threading.Event()

    def slow():
        began.set()
        stuck.wait(10)
        return Page("https://a.com/", 0, "", "too slow")

    read.says["https://a.com/"] = slow
    with ThreadPoolExecutor(1) as pool:
        first = pool.submit(site.Memory().get, "https://a.com/")
        assert began.wait(5)
        del read.says["https://a.com/"]
        assert site.Memory().get("https://a.com/").text and not first.done()
        stuck.set()
        assert first.result().reason == "too slow"
    assert site.Memory().get("https://a.com/").text and len(read.asked) == 3


def test_a_page_is_shared_for_its_time_only_and_not_with_who_wants_to_look_again(read, monkeypatch):
    site.Memory().get("https://a.com/")
    server._question("/company", json.dumps({"website": "a.com"}).encode())
    site.Memory().get("https://a.com/")
    assert len(read.asked) == 1
    server._question("/company", json.dumps({"website": "a.com", "fresh": True}).encode())
    site.Memory().get("https://a.com/")
    assert len(read.asked) == 2
    now = time.monotonic()
    monkeypatch.setattr(site.time, "monotonic", lambda: now + 121)
    site.Memory().get("https://a.com/")
    assert len(read.asked) == 3


def test_all_of_them_together_have_an_end(read, monkeypatch):
    monkeypatch.setattr(site, "SHARED_BYTES", 10_000)
    shared = site._SHARED
    for n in range(100):
        url = f"https://a.com/{n}"
        read.says[url] = lambda url=url: Page(url, 200, "x" * 850)
        site.Memory().get(url)
        assert shared._bytes == sum(one[3] for one in shared._kept.values()) <= 10_000
    assert list(shared._kept) == [f"https://a.com/{n}" for n in range(89, 100)]
    read.says["https://a.com/big"] = lambda: Page(
        "https://a.com/big", 200, "x" * 1_001
    )  # one alone may not push out ten
    assert len(site.Memory().get("https://a.com/big").text) == 1_001 and shared._kept["https://a.com/big"][1] is None


def test_many_at_once_with_little_room_and_people_who_look_again(read, monkeypatch):
    monkeypatch.setattr(site, "SHARED_BYTES", 1_000)
    shared, wrong = site._SHARED, []

    def one(n):
        url = f"https://a.com/{n * 7 % 23}"
        if n % 31 == 0:
            site.forget()
        if site.Memory().get(url).text != f"the page {url}":
            wrong.append(url)

    with ThreadPoolExecutor(24) as pool:
        list(pool.map(one, range(600)))
    assert not wrong and shared._bytes == sum(kept[3] for kept in shared._kept.values()) <= 1_000


def test_the_list_of_certificates_is_read_once():
    assert web._trusted() is web._trusted()
    with ThreadPoolExecutor(4) as pool:
        assert len({id(one) for one in pool.map(lambda _: web._trusted(), range(8))}) == 1
