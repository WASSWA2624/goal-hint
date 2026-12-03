"""Serve the real checkout components against synthetic, local-only responses."""
from argparse import ArgumentParser
from pathlib import Path

from lib.rendering import ROOT, Server, build_fixture, create_fixture, environment, run_node
from lib.runtime import main_guard

def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--playwright-module", type=Path, help="Run browser checks with this local Playwright entry point.")
    parser.add_argument("--output", type=Path, help="Save browser screenshots to this directory.")
    args = parser.parse_args()
    directory = create_fixture("checkout")
    run_node([str(ROOT / "scripts/create-checkout-samples.mjs"), str(directory / "public/checkout-samples")])
    build_fixture(directory, environment(), timeout=300)
    with Server(directory, ready="/en/subscribe") as server:
        if args.playwright_module:
            command = [ROOT / "scripts/verify-checkout-pay.mjs", server.origin, args.playwright_module.resolve()]
            if args.output:
                command.append(args.output.resolve())
            logfile = directory / "browser.log"
            result = run_node(command, logfile=logfile, timeout=180)
            print(result.stdout, end="")
            return
        print(f"Checkout fixture: {server.origin}", flush=True)
        server.serve()

if __name__ == "__main__":
    main_guard(main)
