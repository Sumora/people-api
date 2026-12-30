"""A server that is told to stop: what has begun is finished, and nobody else is begun with."""

import http.client
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer

import pytest

from people_finder import server
from people_finder.server import handler


class Slow:
    trouble = ""

    def __init__(self):
        self.begun, self.go, self.count = threading.Semaphore(0), threading.Event(), 0

    def find(self, website, **more):
        self.count += 1
        self.begun.release()
        assert self.go.wait(10)
        return self

    work = find

    def as_dict(self):
        return {"level": "sure"}


@pytest.fixture
def slow():
    return Slow()


@pytest.fixture
def made(slow):
    one = ThreadingHTTPServer(("127.0.0.1", 0), handler({"/find": slow, "/collect": slow}, "", 2))
    one.daemon_threads = True
    running = threading.Thread(target=one.serve_forever, daemon=True)
    running.start()
    yield one, running
    slow.go.set()
    one.shutdown()
    one.server_close()


def ask(one, path="/find"):
    line = http.client.HTTPConnection("127.0.0.1", one.server_port, timeout=10)
    line.request("POST", path, json.dumps({"website": "a.com"}))
    answer = line.getresponse()
    return answer.status, json.loads(answer.read())


def wait_for(this):
    ends = time.monotonic() + 5
    while not this() and time.monotonic() < ends:
        time.sleep(0.01)
    assert this()


def test_what_has_begun_is_finished_and_whoever_comes_now_is_sent_on(made, slow):
    one, running = made
    work = one.RequestHandlerClass.work
    with ThreadPoolExecutor(8) as pool:
        begun = [pool.submit(ask, one) for _ in range(2)]
        for _ in begun:
            assert slow.begun.acquire(timeout=5)
        waits = pool.submit(ask, one)  # for a place: only two at once
        wait_for(lambda: work.running == 3)
        stop = pool.submit(server._finish, one)
        wait_for(lambda: work.leaving)
        for path in ("/find", "/collect"):
            status, said = ask(one, path)
            assert (status, said["error"], said["cost_usd"]) == (503, "leaving", 0)
        assert running.is_alive() and not stop.done()
        slow.go.set()
        assert [each.result(5) for each in begun] == [(200, {"level": "sure"})] * 2
        assert waits.result(5)[1]["error"] == "leaving"
        stop.result(5)
    running.join(5)
    assert not running.is_alive() and slow.count == 2
    with pytest.raises(OSError):
        ask(one)


def test_nobody_there_and_it_stops_at_once(made):
    one, running = made
    began = time.monotonic()
    server._finish(one)
    running.join(5)
    assert not running.is_alive() and time.monotonic() - began < 2


def test_a_question_without_an_end_does_not_hold_it_for_ever(made, slow, monkeypatch):
    monkeypatch.setattr(server, "LAST_SECONDS", 0.2)
    one, running = made
    with ThreadPoolExecutor(1) as pool:
        stuck = pool.submit(ask, one)
        assert slow.begun.acquire(timeout=5)
        server._finish(one)
        running.join(5)
        assert not running.is_alive()
        slow.go.set()
        stuck.result(5)


def test_the_words_that_the_worker_looks_for(made):
    """api/src/finder.ts knows by the first letters that nobody has begun."""
    one, _ = made
    one.RequestHandlerClass.work.leaving = True
    line = http.client.HTTPConnection("127.0.0.1", one.server_port, timeout=10)
    line.request("POST", "/find", "{}")
    assert line.getresponse().read().startswith(b'{"error": "leaving"')
