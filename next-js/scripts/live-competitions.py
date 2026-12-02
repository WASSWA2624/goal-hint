"""Discover current competitions with one approved, counted provider request."""
import re
import sys
from lib.runtime import CommandError, ROOT, main_guard, service


def main():
    if any(arg != "--write" for arg in sys.argv[1:]):
        raise CommandError("Usage: npm run live:competitions -- [--write]")
    result = service("discover-competitions", operations=True)
    if result["status"] != "complete":
        raise CommandError(f"API-Football competition discovery deferred ({result['status']}).")
    ids, coverage = result["ids"], result["coverage"]
    print(f"{len(ids)} competitions have a current season; {coverage} report provider prediction coverage.")
    if not ids:
        raise CommandError("No current competitions are available on this plan.")
    if "--write" not in sys.argv:
        print("Dry run: pass --write to update GOAL_HINT_COMPETITION_IDS in .env.development.")
        return
    target = ROOT / ".env.development"
    source = target.read_text(encoding="utf-8")
    line = "GOAL_HINT_COMPETITION_IDS=" + ",".join(map(str, ids))
    source = re.sub(r"^GOAL_HINT_COMPETITION_IDS=.*$", lambda _: line, source, flags=re.M) if re.search(r"^GOAL_HINT_COMPETITION_IDS=", source, re.M) else source.rstrip() + "\n" + line + "\n"
    target.write_text(source, encoding="utf-8", newline="\n")
    print("Updated GOAL_HINT_COMPETITION_IDS in .env.development; restart the web app and live runner.")


if __name__ == "__main__":
    main_guard(main, "Competition discovery failed; private diagnostics are withheld.")
