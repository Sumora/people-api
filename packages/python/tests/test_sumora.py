import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from sumora import Sumora, SumoraError

SRC = Path(__file__).parent.parent / "src"
PERSON = {
    "found": True,
    "name": "Ann \x1b[31mLee",
    "job": "Founder",
    "sure": "sure",
    "source": "https://acme.com/about",
    "note": None,
}
NEW = {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}


@pytest.fixture
def api():
    asked: list = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            asked.append((self.path, {k.lower(): v for k, v in self.headers.items()}, json.loads(body or "null")))
            status, said, more = server.next or (200, self._usual(asked[-1][2]), {})
            data = said if isinstance(said, bytes) else json.dumps(said).encode()
            self.send_response(status)
            for k, v in {"Content-Length": str(len(data)), **more}.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST

        def _usual(self, body):
            if self.path == "/v1/signup":
                return {"message": "A code is on its way."}
            if self.path == "/v1/signup/verify":
                return {"api_key": "ppl_live_new", "credit_usd": 1, "new_account": True}
            if self.path == "/mcp":
                listed = {"tools": [{"name": "find_person"}]}
                said = listed if body["method"] == "tools/list" else {"content": [{"type": "text", "text": "Ann Lee"}]}
                return {"jsonrpc": "2.0", "id": body["id"], "result": said}
            return PERSON

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.next, server.asked = None, asked
    server.base = f"http://127.0.0.1:{server.server_port}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()
    server.server_close()


def run(api, tmp_path, *args, typed="", key=""):
    env = {k: v for k, v in os.environ.items() if k != "SUMORA_API_KEY"}
    env |= {"XDG_CONFIG_HOME": str(tmp_path), "SUMORA_BASE_URL": api.base, "PYTHONPATH": str(SRC)}
    if key:
        env["SUMORA_API_KEY"] = key
    return subprocess.run(
        [sys.executable, "-m", "sumora", *args], input=typed, env=env, capture_output=True, text=True, timeout=30
    )


def mcp(api, tmp_path, *messages, key=""):
    typed = "".join((m if isinstance(m, str) else json.dumps({"jsonrpc": "2.0", **m})) + "\n" for m in messages)
    done = run(api, tmp_path, "mcp", typed=typed, key=key)
    assert done.returncode == 0, done.stderr
    return {m["id"]: m for m in map(json.loads, done.stdout.splitlines())}


def test_a_question_carries_the_key_and_only_what_was_said(api):
    ask = Sumora("ppl_live_a", base_url=api.base + "/", search_provider="linkup", search_key="s")
    assert ask.who("acme.com", country="US", fresh=True, idempotency_key="x")["job"] == "Founder"
    path, headers, _ = api.asked[0]
    assert path == "/v1/who?website=acme.com&country=US&fresh=1"
    assert headers["authorization"] == "Bearer ppl_live_a"
    assert (headers["x-search-provider"], headers["idempotency-key"]) == ("linkup", "x")


def test_an_error_has_its_code_and_how_long_to_wait(api, monkeypatch, tmp_path):
    ask = Sumora("k", base_url=api.base)
    api.next = (429, {"error": "slow_down", "message": "At most 30."}, {"Retry-After": "7"})
    with pytest.raises(SumoraError, match="At most 30") as error:
        ask.signals("acme.com", days=3)
    assert (error.value.code, error.value.status, error.value.retry_after) == ("slow_down", 429, 7)
    api.next = (502, b"<html>", {})
    with pytest.raises(SumoraError) as error:
        ask.company("acme.com")
    assert error.value.code == "not_json"
    api.next = (302, {}, {"Location": "/elsewhere"})
    with pytest.raises(SumoraError):
        ask.company("acme.com")
    assert len(api.asked) == 3, "a redirect is not followed with the key"
    monkeypatch.delenv("SUMORA_API_KEY", raising=False)
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    with pytest.raises(SumoraError) as error:
        Sumora(base_url=api.base).buyers("acme.com")
    assert error.value.code == "no_key"
    with pytest.raises(SumoraError) as error:
        Sumora("k", base_url="http://127.0.0.1:1").account()
    assert error.value.code == "no_connection"


def test_the_command_line(api, tmp_path):
    done = run(api, tmp_path, "who", "acme.com", key="k")
    assert (done.returncode, done.stdout) == (0, "Ann  [31mLee, Founder (sure)\nhttps://acme.com/about\n")
    none = run(api, tmp_path, "who", "acme.com")
    assert (none.returncode, none.stdout) == (1, "") and "sumora login" in none.stderr
    assert run(api, tmp_path, "what", key="k").returncode == 2


def test_login_saves_the_key_for_its_owner_only(api, tmp_path):
    done = run(api, tmp_path, "login", typed="ann@acme.com\n123 456\n")
    assert done.returncode == 0, done.stderr
    file = tmp_path / "sumora" / "key"
    assert file.read_text() == "ppl_live_new\n" and "ppl_live_new" not in done.stderr + done.stdout
    if sys.platform != "win32":
        assert file.stat().st_mode & 0o777 == 0o600
    assert [body for _, _, body in api.asked] == [
        {"email": "ann@acme.com"},
        {"email": "ann@acme.com", "code": "123456"},
    ]
    assert run(api, tmp_path, "logout").returncode == 0 and not file.exists()


def test_mcp_greets_and_lists_without_a_key_and_says_how_to_get_one(api, tmp_path):
    call = {"id": 3, "method": "tools/call", "params": {"name": "find_person", "arguments": {"website": "acme.com"}}}
    said = mcp(
        api,
        tmp_path,
        {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/list"},
        call,
        "not json",
    )
    assert said[1]["result"]["protocolVersion"] == "2025-06-18"
    assert said[2]["result"]["tools"][0]["name"] == "find_person"
    assert said[3]["result"]["isError"] and "sumora login" in said[3]["result"]["content"][0]["text"]
    assert said[None]["error"]["code"] == -32700
    assert len(api.asked) == 1, "only the list was asked for"


def test_mcp_hands_a_question_over_with_the_key(api, tmp_path):
    call = {"id": "a", "method": "tools/call", "params": {"name": "find_person", "_meta": NEW}}
    assert mcp(api, tmp_path, call, key="ppl_live_a")["a"]["result"]["content"][0]["text"] == "Ann Lee"
    headers = api.asked[0][1]
    assert headers["authorization"] == "Bearer ppl_live_a"
    assert (headers["mcp-protocol-version"], headers["mcp-name"]) == ("2026-07-28", "find_person")
    api.next = (429, {"error": "slow_down", "message": "At most 30."}, {})
    trouble = mcp(api, tmp_path, call, key="ppl_live_a")["a"]["result"]
    assert trouble == {"isError": True, "content": [{"type": "text", "text": "slow_down: At most 30."}]}
