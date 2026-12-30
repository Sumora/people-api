"""The four questions over HTTP, for the hosted API in ../../../api and for your own.

    POST /find      {"website": "acme.com", "company": "", "country": ""}      who runs it (people_finder)
    POST /company   {"website": "acme.com", "country": ""}                     what kind of company it is (company_finder)
    POST /signals   {"website": "acme.com", "days": 7}                         what happened there lately (signal_finder)
    POST /buyers    {"website": "acme.com", "days": 14}                        who has a fresh reason to buy from it (buyer_finder)
    POST /seller    {"website": "acme.com"}                                    only what it sells and to whom, for whoever keeps the pool of events
    POST /collect   {"do": "search", "turn": 17}                               one piece of work for that pool (buyer_finder/collector.py)
    GET  /healthz

Each also takes "search": {"provider": "linkup", "key": "..."}, a key of the caller's own, and "pool", which says whether the server's own search key
may be used. "paid": true lets the search named in PEOPLE_FINDER_SPARE take over when the others have no credit left. A key that its search refuses is answered with 400 `search_key_refused`. 502 is the answer when nothing was found because the model or the search was out of order. With INTERNAL_SECRET set, only calls with that
`X-Internal` header are answered. There are no accounts here and no limits but AT_ONCE: do not put it on the open internet without something in front."""

from __future__ import annotations

import hmac
import json
import logging
import os
import signal
import threading
import time
from collections.abc import Mapping
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from . import site
from .finder import NotAWebsite
from .search import KeyRefused, Search

MOST_BYTES = 10_000
MOST_EVENTS_BYTES = 4_000_000  # where events of the pool are handed over
LAST_SECONDS = 150.0  # so long a server that is told to stop waits for the questions it has begun: longer than the API waits for an answer
_log = logging.getLogger("people_finder")


#: Which finder answers at which address, and what it may be told beside the website: (kind of value, what stands for it when it is missing).
ASKED: dict[str, dict[str, tuple[type, Any]]] = {
    "/find": {"company": (str, ""), "country": (str, "")},
    "/company": {"country": (str, "")},
    "/signals": {"days": (int, 7)},
    "/buyers": {"days": (int, 14), "kept": (dict, None), "events": (list, None)},
    "/seller": {},
}


def serve(finders: Mapping[str, Any], port: int, host: str | None = None) -> None:
    """`finders`: address -> finder. Every finder has find(website, ..., search=, use_search=) and answers with as_dict() and trouble."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    server = ThreadingHTTPServer(
        (host or os.environ.get("HOST", "127.0.0.1"), port),
        handler(finders, os.environ.get("INTERNAL_SECRET", ""), int(os.environ.get("AT_ONCE", "12"))),
    )
    server.daemon_threads = True
    site.SHARED_SECONDS = 120.0
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=_finish, args=(server,)).start())
    _log.info("listening on port %s, answering %s", port, ", ".join(finders))
    server.serve_forever()


def _finish(server: ThreadingHTTPServer) -> None:
    """The server is to stop, because a newer one comes or nobody asks. What has begun is finished, and whoever comes now hears at once that this one is
    leaving and the question was not begun, so that it can be asked elsewhere."""
    work: _Work = server.RequestHandlerClass.work  # type: ignore[attr-defined]
    work.leaving, ends = True, time.monotonic() + LAST_SECONDS
    for close in (server.shutdown, server.server_close, None):  # who came while it closed gets an answer too
        while work.running and time.monotonic() < ends:
            time.sleep(0.05)
        if close:
            close()


class _Work:
    """How many questions are being worked on, and whether new ones are still taken."""

    def __init__(self) -> None:
        self.leaving, self.running, self._lock = False, 0, threading.Lock()

    def __enter__(self) -> None:
        with self._lock:
            self.running += 1

    def __exit__(self, *_: object) -> None:
        with self._lock:
            self.running -= 1


def _question(address: str, body: bytes, ours: Search | None = None) -> tuple[str, dict[str, Any]]:
    """The website, and everything else a finder is told. ValueError says what is wrong with it."""
    asked = json.loads(body)
    if not isinstance(asked, dict) or not isinstance(asked.get("website"), str) or not asked["website"]:
        raise ValueError("website is missing")
    more: dict[str, Any] = {}
    for name, (kind, missing) in ASKED[address].items():
        value = asked.get(name)
        more[name] = missing if value in (None, "") else value
        if type(more[name]) is not kind and more[name] is not missing:
            raise ValueError(f"{name} is not of the right kind")
    own = asked.get("search")
    if own is not None and not isinstance(own, dict):
        raise ValueError("search needs a provider and a key")
    search = Search(str(own.get("provider", "")), str(own.get("key", "")), strict=True) if own else None
    if asked.get("fresh") is True:  # look again
        site.forget()
    if not search and ours and asked.get("paid") is True:
        search = ours.copy(paid=True)
    return asked["website"], {**more, "search": search, "use_search": bool(search or asked.get("pool", True))}


def handler(finders: Mapping[str, Any], secret: str = "", at_once: int = 12) -> type[BaseHTTPRequestHandler]:
    free = threading.BoundedSemaphore(at_once)
    nothing = {"cost_usd": 0, "model_usd": 0, "searches": 0}  # said with every no, so that whoever asked need not guess

    class Handler(BaseHTTPRequestHandler):
        server_version, sys_version, protocol_version = "people-finder", "", "HTTP/1.1"
        timeout = 30
        work = _Work()

        def do_GET(self) -> None:
            self._say(200, {"ok": True}) if self.path == "/healthz" else self._say(
                404, {"error": "not_found", "message": f"POST {', '.join(finders)} or GET /healthz"}
            )

        def do_POST(self) -> None:
            with self.work:
                self._answer()

        def _answer(self) -> None:
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            most = MOST_EVENTS_BYTES if self.path in ("/buyers", "/collect") else MOST_BYTES
            if not 0 < length <= most:
                self.close_connection = True
                return self._say(
                    413 if length > 0 else 400,
                    {"error": "bad_request", "message": f"a JSON body of at most {most} bytes is needed"},
                )
            body = self.rfile.read(length)
            if secret and not hmac.compare_digest(self.headers.get("X-Internal", "").encode(), secret.encode()):
                return self._say(403, {"error": "forbidden", "message": "not yours to ask", **nothing})
            if self.work.leaving:
                return self._leaving()
            if self.path not in finders:
                return self._say(404, {"error": "not_found", "message": f"POST {', '.join(finders)}", **nothing})
            if self.path == "/collect":
                return self._collect(body)
            try:
                website, more = _question(self.path, body, getattr(finders[self.path], "search", None))
            except ValueError as error:
                return self._say(400, {"error": "bad_request", "message": str(error)[:200], **nothing})
            if not free.acquire(timeout=20):
                return self._say(503, {"error": "busy", "message": "too many questions at once", **nothing})
            try:
                if self.work.leaving:  # while it waited for a place
                    return self._leaving()
                answer = finders[self.path].find(website, **more)
                said = answer.as_kept() if hasattr(answer, "as_kept") else answer.as_dict()
                self._say(502 if answer.trouble else 200, said)  # 502: with the cost, and nothing to keep
            except NotAWebsite as error:
                self._say(400, {"error": "not_a_website", "message": str(error), **nothing})
            except KeyRefused as error:
                spent = round(error.model_usd, 6)
                self._say(
                    400,
                    {
                        "error": "search_key_refused",
                        "message": str(error),
                        "cost_usd": spent,
                        "model_usd": spent,
                        "searches": 0,
                    },
                )
            except Exception as error:
                _log.error("a question broke the finder: %s", type(error).__name__)
                self._say(500, {"error": "broken", "message": "the finder broke on this one"})
            finally:
                free.release()

        def _leaving(self) -> None:
            self.close_connection = True
            self._say(
                503,
                {"error": "leaving", "message": "this server is about to stop and has not begun with it", **nothing},
            )

        def _collect(self, body: bytes) -> None:
            """Not a question of anybody: it waits for no place and takes none."""
            try:
                self._say(200, finders["/collect"].work(json.loads(body)))
            except (ValueError, AttributeError) as error:
                self._say(400, {"error": "bad_request", "message": str(error)[:200], **nothing})
            except Exception as error:
                _log.error("a piece of work broke: %s", type(error).__name__)
                self._say(500, {"error": "broken", "message": "the collector broke on this one"})

        def _say(self, status: int, what: dict[str, Any]) -> None:
            data = json.dumps(what, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_: Any) -> None:
            """Nothing: neither who asked nor for whom."""

    return Handler
