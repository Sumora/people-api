"""Has your change made it better? Two runs over the same websites, side by side.

    python compare.py run websites.txt before.json          one website a line
    ... change something ...
    python compare.py run websites.txt after.json
    python compare.py show before.json after.json           only what differs: look these up by hand

A list to begin with: companies.csv of https://github.com/Sumora/whorunsit-benchmark (79 companies). Do not tune on it: what works only there is worth nothing."""

import json
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from people_finder import Finder


def run(websites: str, out: str) -> None:
    finder = Finder.from_env()
    asked = [line.split(",")[0].strip() for line in Path(websites).read_text().splitlines() if line.strip()]
    with ThreadPoolExecutor(4) as pool:
        answers = [one.as_dict() for one in pool.map(finder.find, asked)]
    Path(out).write_text(json.dumps(answers, ensure_ascii=False, indent=1))
    print(Counter(one["level"] for one in answers), f"${sum(one['cost_usd'] for one in answers):.2f}")
    print("half of them within", sorted(one["seconds"] for one in answers)[len(answers) // 2], "seconds")


def show(before: str, after: str) -> None:
    old = {one["website"]: one for one in json.loads(Path(before).read_text())}
    for new in json.loads(Path(after).read_text()):
        was = old.get(new["website"])
        if was and (was["name"], was["level"]) != (new["name"], new["level"]):
            print(new["website"])
            for word, one in (("was", was), ("now", new)):
                print(
                    f"   {word}  {one['name'] or 'nobody'}, {one['job']} ({one['level']})  {one['source'] or one['why']}"
                )


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("run", "show"):
        sys.exit(__doc__)
    {"run": run, "show": show}[sys.argv[1]](*sys.argv[2:])
