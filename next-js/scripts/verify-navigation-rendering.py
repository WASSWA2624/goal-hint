"""Inspect anonymous navigation from the actual local production build."""
import re
from html import unescape
from urllib.parse import urljoin, urlsplit

from lib.policy_rendering import acceptance_origin, assert_navigation, assert_navigation_overflow, notices
from lib.rendering import match, no_match, request, visible_html
from lib.runtime import main_guard


def main() -> None:
    origin = acceptance_origin(__doc__)
    data = notices()
    today_path, results_path, information_pages = data["todayPath"], data["resultsPath"], data["informationPages"]

    def anonymous(path):
        response = request(origin, path, headers={"Accept-Language": "fr-FR,sw;q=0.8"})
        assert response.headers.get("set-cookie") is None, f"{path}: no visitor cookie"
        return response

    root = anonymous("/")
    assert root.status == 308
    assert urlsplit(urljoin(origin, root.headers.get("location"))).path == "/en/matches"
    locale_home = anonymous("/en")
    assert locale_home.status == 308
    assert urlsplit(urljoin(origin, locale_home.headers.get("location"))).path == "/en/matches"
    for old, canonical in [("/en/best-slips?period=yesterday&status=all", "/en/slips?period=yesterday&status=all"),
            ("/en/best-slips/2026-11-05/21", "/en/slips/2026-11-05/21")]:
        legacy = anonymous(old)
        assert legacy.status == 308, old
        assert urljoin(origin, legacy.headers.get("location")) == urljoin(origin, canonical), old
    paths = ["/en/slips", "/en/matches", "/en/builder", today_path, results_path, "/en/matches?status=live",
        "/en/matches?sort=kickoff", "/en/matches?from=2026-10-09&to=2026-10-16",
        "/en/matches?when=tomorrow&status=scheduled&market=total-goals&sort=kickoff",
        "/en/predictions/2020-02-29?to=2020-03-06&q=Synthetic&league=league-a&page=2&pageSize=40",
        *[f"/en/{page}" for page in information_pages]]
    for path in paths:
        response = anonymous(path)
        assert response.status == 200, path
        html = response.text
        for pattern in [r'<html[^>]*lang="en"', r'<meta name="robots" content="noindex, follow"',
                r"<header[\s>]", r'<main[^>]*id="main-content"[^>]*tabindex="-1"', r"<footer[\s>]", r'href="#main-content"']:
            match(pattern, html)
        assert len(re.findall(r"<main[\s>]", html)) == 1
        assert len(re.findall(r"<h1[\s>]", html)) == 1
        match(r"<style data-styled[=\s]", html, f"{path}: server-rendered styled-components CSS")
        assert 0 <= html.find("data-styled=") < html.find("<header"), f"{path}: initial shell CSS"
        visible = unescape(visible_html(html, comments=False))
        assert_navigation_overflow(visible,
            primary=["/en/matches", "/en/slips", "/en/builder"],
            overflow=["/en/account?section=referrals", "/en/performance", "/en/download", "/en/contact", "/en/help", "/en/privacy", "/en/terms"],
            footer=[f"/en/{page}" for page in information_pages])
        target = urlsplit(path)
        information = next((page for page in information_pages if target.path == f"/en/{page}"), None)
        if information:
            expected = f"/en/{information}"
            assert_navigation(visible, primary=expected, footer=expected, mobile=expected)
            if information == "help":
                for section in ["access", "dates", "filters", "browsing", "cards", "predictions", "updates", "results"]:
                    assert f'id="{section}"' in visible
                    assert f'href="#{section}"' in visible
                for phrase in ["Choose a day or range", "Your device’s time zone", "Kickoff (Latest)",
                        "elapsed minutes under it", "a tag in the top-right corner of each card on mobile",
                        "A live match result prediction remains Pending"]:
                    assert phrase in visible
                no_match(r'data-stored-performance|data-performance-cell|action="[^"\s]*#performance', visible)
        elif target.path == "/en/slips":
            assert_navigation(visible, primary="/en/slips", mobile="/en/slips")
        elif target.path == "/en/builder":
            assert_navigation(visible, primary="/en/builder", mobile="/en/builder")
        else:
            assert_navigation(visible, primary="/en/matches", mobile="/en/matches")
        assert 'href="/en/slips"' in visible, f"{path}: Slips target"
        no_match(r'data-nav-key="(?:live|results)"', visible)
        assert 'href="/en/builder"' in visible, f"{path}: Builder target"
        assert 'href="/en/account"' in visible and 'href="/en/subscribe"' in visible
        no_match(r'(?:href|action)="[^"\s]*/(?:sign[-_]?in|log[-_]?in|auth)(?:[/?#]|"|$)', visible, flags=re.I)
        no_match(r'<(?:button|a)\b[^>]*>\s*(?:sign[ -]?in|log[ -]?in)\s*<', visible, flags=re.I)
        no_match(r'action="/api/account/sign-in"', visible)
        no_match("Brand styling preview", visible, flags=re.I)
        no_match(r'(?:href|action)="[^"\s]*how-it-works', visible)
        for page in information_pages:
            assert f'href="/en/{page}"' in visible
        if "to=2020-03-06" in path:
            # The initial GET search retains the selected range while the range picker is closed.
            match(r'<form\b[^>]*action="/en/predictions/2020-02-29"', visible)
            match(r'<input\b(?=[^>]*name="to")(?=[^>]*value="2020-03-06")[^>]*>', visible)
        print(f"PASS initial anonymous HTML: {path}")
    for path, expected in [("/fr", "/en"), ("/sw/privacy", "/en/privacy"),
            ("/en-US/predictions/2020-02-29?status=finished", "/en/predictions/2020-02-29?status=finished")]:
        response = anonymous(path)
        assert response.status == 307, path
        target = urlsplit(urljoin(origin, response.headers.get("location")))
        assert target.path + ("?" + target.query if target.query else "") == expected
    legacy = anonymous("/en/how-it-works?from=2026-10-09&to=2026-10-11")
    assert legacy.status == 308
    assert urlsplit(urljoin(origin, legacy.headers.get("location"))).path == "/en/help"
    # An empty single day far from today answers 404 only after a successful read, so its rule is covered by tests/seo-status-calendar.test.mjs.
    for path in ["/en/predictions/2026-02-29", "/en/predictions/2026-1-01",
            "/en/predictions/2026-10-09?status=correct", "/en/predictions/2026-10-09?status=all&status=finished",
            "/en/matches?sort=unsupported", "/en/matches?market=total-goals&sort=probability&sortMarket=match-result",
            "/en/matches?unknown=x", "/en/matches?page=0", "/en/matches?q=a&q=b", "/en/matches?from=2026-10-09",
            "/en/matches/unknown/home-v-away", "/en/results", "/en/not-a-page"]:
        response = anonymous(path)
        assert response.status == 404, path
        match("Page not found", response.text)
        match("noindex", response.text)
    print("PASS root redirect, path/query-preserving English fallback, and invalid/unknown-route 404s.")


if __name__ == "__main__":
    main_guard(main)
