"""Build the isolated Manual Build rendering fixture and run its browser checks."""
import argparse
from pathlib import Path

from lib.rendering import Server, build_fixture, create_fixture, run_node
from lib.runtime import ROOT, main_guard


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--playwright-module", type=Path)
    parser.add_argument("--fixture", type=Path, help="Reuse a previously built fixture.")
    parser.add_argument("--serve", action="store_true")
    args = parser.parse_args()
    directory = args.fixture.resolve() if args.fixture else create_fixture("slips")
    assert directory.is_relative_to((ROOT / ".tmp").resolve())
    print(f"Manual Build fixture: {directory}", flush=True)
    if not args.fixture:
        build_fixture(directory, timeout=600)
    with Server(directory, ready="/manual-builder") as server:
        print(f"Fixture URL: {server.origin}", flush=True)
        if args.playwright_module:
            log = directory / "browser-check.log"
            try:
                run_node([str(ROOT / "scripts/verify-tipster-manual-browser.mjs"),
                          "--origin", server.origin, "--playwright-module", str(args.playwright_module.resolve())],
                         logfile=log, timeout=360)
            finally:
                if log.exists():
                    print(log.read_text(encoding="utf-8"), flush=True)
        if args.serve:
            server.serve()


if __name__ == "__main__":
    main_guard(main)
