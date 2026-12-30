"""The questions as an MCP server on one's own computer."""

import io
import json

import pytest

from people_finder import mcp


class Answer:
    def __init__(self, website, trouble=""):
        self.website, self.trouble = website, trouble

    def as_dict(self):
        return {"website": self.website, "name": "Ann Lee"}


class Person:
    def find(self, website, company="", country=""):
        if website == "broken.com":
            raise RuntimeError("secret")
        return Answer(website, "the model is out of order" if website == "down.com" else "")


@pytest.fixture
def ask(monkeypatch):
    monkeypatch.delenv("EVENTS_FILE", raising=False)

    def of(*messages, make=lambda: {"find_person": Person()}):
        come = io.StringIO("".join(json.dumps({"jsonrpc": "2.0", **m}) + "\n" for m in messages))
        mcp.serve(mcp.Server(make), come, go := io.StringIO())
        return {m["id"]: m for m in map(json.loads, go.getvalue().splitlines())}

    return of


def call(website, **more):
    return {
        "id": website,
        "method": "tools/call",
        "params": {"name": "find_person", "arguments": {"website": website, **more}},
    }


def test_it_greets_and_lists_its_tools_and_needs_no_key_for_that(ask, monkeypatch):
    def none():
        raise ValueError("no model")

    asked = ({"id": 1, "method": "initialize", "params": {}}, {"method": "x"}, {"id": 2, "method": "tools/list"})
    said = ask(*asked, make=none)
    assert said[1]["result"]["serverInfo"]["name"] == "sumora-finder" and len(said) == 2
    assert [t["name"] for t in said[2]["result"]["tools"]] == ["find_person", "find_company", "find_signals"]
    monkeypatch.setenv("EVENTS_FILE", "events.db")
    assert ask(*asked, make=none)[2]["result"]["tools"][-1]["name"] == "find_buyers"
    assert ask(call("acme.com"), make=none)["acme.com"]["result"] == {
        "content": [{"type": "text", "text": "no model"}],
        "isError": True,
    }


def test_an_answer_and_every_kind_of_trouble(ask):
    said = ask(call("acme.com", country="US"), call("down.com"), call("broken.com"), call("a.com", days=3), call(""))
    good = said["acme.com"]["result"]
    assert json.loads(good["content"][0]["text"])["name"] == "Ann Lee" and "isError" not in good
    assert said["down.com"]["result"]["isError"]
    assert said["broken.com"]["result"]["content"][0]["text"] == "The finder broke on this one: RuntimeError"
    assert "no days" in said["a.com"]["result"]["content"][0]["text"]
    assert said[""]["result"]["isError"]


def test_the_newer_protocol_without_a_greeting(ask):
    meta = {"_meta": {mcp.FIELD: mcp.NEW}}
    said = ask({"id": 1, "method": "server/discover", "params": meta}, {"id": 2, "method": "nothing", "params": meta})
    assert said[1]["result"]["resultType"] == "complete" and mcp.NEW in said[1]["result"]["supportedVersions"]
    assert said[2]["error"]["code"] == -32601
