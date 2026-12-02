"""Inspect production performance HTML from synthetic counts, reviewed metrics and archived outcomes."""
import json
import re
from pathlib import Path
from lib.rendering import Server, build_fixture, create_fixture, environment, parse_args, request, run_node, visible_html, write_json
from lib.runtime import ROOT, main_guard


def main():
    args = parse_args("public performance", extra=("--fixture",))
    env = environment(GOAL_HINT_DATABASE_ENABLED="false")
    market_labels = {
        "match-result": "Match results", "double-chance": "Double chance",
        "total-goals": "Match goals", "both-teams-to-score": "Both teams to score",
    }
    if args.fixture:
        directory = Path(args.fixture).resolve()
        assert directory.is_relative_to(ROOT / ".tmp") and (directory / ".next/BUILD_ID").is_file()
    else:
        directory = create_fixture("performance")
        result = run_node(["--conditions=react-server", "--input-type=module", "--eval",
            "import {performancePageScenarios} from './tests/helpers/performance-page-fixtures.mjs'; process.stdout.write(JSON.stringify(performancePageScenarios));"])
        write_json(directory / "app/scenarios.json", json.loads(result.stdout))
        build_fixture(directory, env, timeout=300)
    with Server(directory, env, ready="/en/performance") as server:
        for state in ["unapproved", "reviewed", "priced-picks", "second", "outside", "empty", "unavailable", "pinned", "leagues-first", "leagues", "league-outside"]:
            response = request(server.origin, f"/en/performance?state={state}")
            assert response.status == 200, (state, response.status)
            html = visible_html(response.text)
            (directory / f"{state}.html").write_text(response.text, encoding="utf-8")
            assert 'data-performance-dashboard' in html and "Results &amp; performance" in html
            assert "Filter performance" in html and 'method="get"' in html
            assert "From date" in html and "Prediction market" in html and "Prediction source" in html
            form = re.search(r'<form\b[^>]*aria-label="Filter performance"[\s\S]*?</form>', html).group()
            assert not re.search(r'<input\b[^>]*name="(?:model|version)"', form), "native Apply must not retain hidden advanced constraints"
            for identity, label in market_labels.items():
                assert re.search(rf'<option\b[^>]*value="{identity}"[^>]*>{label}</option>', form), (state, identity)
            assert "999999.99" not in response.text and "private-pending" not in response.text, "active quotes/identities leaked"
            if state in ["unapproved", "reviewed", "second"]:
                assert "Illustrative ROI" in html and "17.5%" in html
                assert "Illustration only" in html and "no refund or adjusted payout is assumed" in html
                assert "Historical slip win rate" in html and "50%" in html
                assert 'data-performance-summary="slips"' in html and "Pending" in html
            if state == "unapproved":
                for label in market_labels.values():
                    assert re.search(rf'<strong\b[^>]*data-performance-market[^>]*>{label}</strong>', html), label
                assert "Quality metrics awaiting review" in html and "Reviewed sample metrics" not in html
                assert "Calibration by probability band" not in html
                assert "Won" in html and "Lost" in html and "2.35" in html
                assert html.count('data-published-slip=') == 2
                assert "Individual-prediction returns and streaks" in html and "2 settled predictions lack usable permitted pre-publication quotes" in html
                assert "Returns are unavailable without usable original quotes" in html
            elif state == "reviewed":
                assert "Reviewed sample metrics" in html and "Calibration by probability band" in html and "Confidence interval" in html
                picks = ("Home Win", "Draw", "Away Win", "Home Or Draw", "Draw Or Away", "Home Or Away",
                         "Over 2.5", "Under 2.5", "Yes", "No")
                for pick in picks:
                    assert f'<th scope="row">{pick}</th><td>' in html, pick
            elif state == "priced-picks":
                picks = re.search(r'<section\b[^>]*aria-labelledby="individual-performance"[\s\S]*?'
                                  r'(?=<section\b[^>]*aria-labelledby="league-performance")', html).group()
                assert 'data-return-performance="pick"' in picks and "17.5%" in picks
                assert "stored quote from its original cycle" in picks and "Current and later prices are excluded" in picks
                assert "Quality metrics awaiting review" in picks and "Reviewed sample metrics" not in picks
            elif state == "second":
                published = re.search(r'<article\b[^>]*data-published-slip=[\s\S]*?</article>', html).group()
                assert html.count('data-published-slip=') == 1 and 'data-slip-outcome="void"' in published and "Void" in published
                assert "data-score-home" not in published and "data-score-away" not in published
                assert 'data-show-more' not in html
            elif state == "outside":
                assert "This publication page is outside the selected period" in html and "View first page" in html
            elif state == "empty":
                assert "No predictions in this period" in html and "No completed publications in this period" in html
            elif state == "unavailable":
                assert "Prediction performance is temporarily unavailable" in html and "Published-slip history is temporarily unavailable" in html
            elif state in ["leagues-first", "leagues"]:
                section = re.search(r'<section\b[^>]*aria-labelledby="league-performance"[\s\S]*?'
                                    r'(?=<section\b[^>]*aria-labelledby="published-performance")', html).group()
                assert "Results by league" in section and "the same source, market and review rules" in section
                assert 'data-numbered-pagination' not in section
                assert all(f'<th scope="row">{label}</th>' in section for label in market_labels.values())
                if state == "leagues-first":
                    assert section.count('data-league-performance=') == 10 and 'data-show-more' in section
                else:
                    assert section.count('data-league-performance=') == 3 and 'data-show-more' not in section
                    assert "Unknown league" in section
                    assert "&lt;script&gt;synthetic-league-marker&lt;/script&gt;" in section, "competition names must render as escaped text"
            elif state == "league-outside":
                assert "This league page is outside the selected period" in html and "View first league page" in html
            assert 'href="/en/performance' in html
        print("PASS 11 production performance states: reviewed/unapproved metrics, separate pick/slip returns, missing quotes, slip/league Show More and direct links, unknown league, empty/outage states, active-quote omission and native filter reset.", flush=True)
        if args.serve:
            server.serve()


if __name__ == "__main__":
    main_guard(main)
