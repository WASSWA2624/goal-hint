"""Verify isolated SEO production/staging responses from genuine SQL captures."""
from datetime import date, datetime, timedelta, timezone
import json
import os
import re
import shutil
from urllib.parse import urljoin, urlsplit

from lib.capture_rendering import assert_database_capture, captured_cases, captured_directory, unique_options
from lib.policy_rendering import notices
from lib.rendering import (ROOT, Server, build_fixture, create_fixture, environment,
    match, no_match, parse_args, request, run_node, visible_html, write_json)
from lib.runtime import main_guard


def prepare(args):
    assert not (args.reuse and args.capture), "Use either --capture or --reuse."
    if args.reuse:
        directory = captured_directory(args.reuse, "seo")
        assert_database_capture(directory)
        return directory, captured_cases(directory)
    directory = create_fixture("seo")
    capture = directory / "scenarios.json"
    if args.capture:
        source = captured_directory(args.capture, "seo-capture")
        log = assert_database_capture(source)
        shutil.copyfile(source / "scenarios.json", capture)
        (directory / "database.log").write_text(log, encoding="utf-8")
    else:
        result = run_node(["--conditions=react-server", "--test", "tests/discovery.integration.mjs"],
            logfile=directory / "database.log", env=environment(SEO_PAGE_CAPTURE=str(capture)), timeout=300)
        match(r"\bskipped 0\b", result.stdout, "Real MySQL acceptance may not be skipped.")
    cases = captured_cases(directory)
    assert cases["inventory"]["matches"] == 1  # only the fixture with a published forecast
    assert cases["details"][cases["publishedId"]]["current"]["data"]["snapshot"]
    relative = os.path.relpath(ROOT / "next.config", directory).replace(os.sep, "/")
    # Reuse the application's real image policy and framework configuration.
    (directory / "next.config.mjs").unlink()
    (directory / "next.config.ts").write_text(
        f"import config from {json.dumps('./' + relative)};\n"
        + "export default {...config,experimental:{...config.experimental,cpus:1},turbopack:{root:" + json.dumps(str(ROOT)) + "}};\n", encoding="utf-8")
    return directory, cases


def metadata(html, name, *, property=False):
    found = re.search(rf'<meta {"property" if property else "name"}="{re.escape(name)}" content="([^"]*)"', html)
    return found.group(1) if found else None


def locations(xml):
    return [value.replace("&amp;", "&") for value in re.findall(r"<loc>([^<]+)</loc>", xml)]


def iso_timestamp(value):
    if isinstance(value, (float, int)):
        timestamp = datetime.fromtimestamp(value / 1000, timezone.utc)
    else:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return timestamp.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def verify(origin, cases, *, staging):
    checks, fixed = 0, "https://goalhint.com"

    def anonymous(path, headers=None):
        response = request(origin, path, headers=headers)
        assert response.headers.get("set-cookie") is None
        return response

    def page(path, canonical, index):
        nonlocal checks
        response = anonymous(path)
        assert response.status == 200, path
        html = response.text
        match(r'<html[^>]*lang="en"', html)
        assert metadata(html, "robots") == f'{"index" if index else "noindex"}, follow', path
        assert response.headers.get("x-robots-tag") == ("noindex, follow" if staging else None), path
        canonical_url = fixed + canonical.replace("&", "&amp;")
        for singleton in ['<title>', '<meta name="description"', '<link rel="canonical"', '<meta property="og:url"']:
            assert html.count(singleton) == 1, (path, singleton)
        assert f'<link rel="canonical" href="{canonical_url}"' in html, path
        assert metadata(html, "og:url", property=True) == canonical_url
        assert metadata(html, "og:site_name", property=True) == "Goal Hint"
        assert metadata(html, "og:image", property=True) == fixed + "/brand/goal-hint-open-graph.png"
        assert metadata(html, "twitter:card") == "summary_large_image"
        assert len(metadata(html, "description") or "") > 30
        assert len(re.findall(r"<h1\b", visible_html(html, comments=False))) == 1
        no_match(r'rel="alternate"[^>]*hreflang=', html)
        checks += 1
        return html

    root = anonymous("/")
    assert root.status == 308
    assert urlsplit(urljoin(origin, root.headers.get("location"))).path == "/en/matches"
    checks += 1
    for query in ["", "?page=2", "?date=2026-10-09&status=finished", "?league=39&league=40"]:
        for host, destination in [(None, origin), ("www.goalhint.com", fixed)]:
            response = anonymous("/" + query, {"host": host} if host else None)
            assert response.status == 308
            assert urljoin(origin, response.headers.get("location")) == destination + "/en/matches" + query
            checks += 1
    www = anonymous("/en/predictions/2026-10-09?page=2", {"host": "www.goalhint.com"})
    assert www.status == 308
    assert www.headers.get("location") == fixed + "/en/predictions/2026-10-09?page=2"
    checks += 1
    locale_home = anonymous("/en")
    assert locale_home.status == 308
    assert urljoin(origin, locale_home.headers.get("location")) == origin + "/en/matches"
    checks += 1
    home = page("/en/slips", "/en/slips", not staging)
    for path in ["/en", "/en/predictions/2026-10-09?page=2"]:
        separator = "&" if "?" in path else "?"
        shared = anonymous(path + separator + "utm_source=search&gclid=click")
        assert shared.status == 308
        assert urljoin(origin, shared.headers.get("location")) == origin + path + "#gh_attr=utm_source%3Dsearch%26click%3Dgoogle"
        assert shared.headers.get("x-robots-tag") == ("noindex, follow" if staging else None)
        checks += 1
    slips_title = "Slips — Daily football prediction slips | Goal Hint"
    assert match(r"<title>([^<]*)</title>", home).group(1) == slips_title
    assert metadata(home, "og:title", property=True) == slips_title
    assert metadata(home, "twitter:title") == slips_title
    match(r'<h1\b[^>]*>Best Slips</h1>', visible_html(home, comments=False))
    match(r'href="/en/matches"', home)
    browse = re.search(r'<nav\b[^>]*aria-labelledby="browse-predictions"[^>]*>([\s\S]*?)</nav>', home)
    if browse:  # only while Best Slips are unavailable: yesterday's, today's and tomorrow's archives, help and results
        links = re.findall(r'<a\b[^>]*href="([^"]+)"', browse.group(1))
        assert all(link.startswith("/en/predictions/") for link in links[:3]) and links[3:] == ["/en/help", "/en/performance"], links
        days = [date.fromisoformat(link.rsplit("/", 1)[1]) for link in links[:3]]
        assert [day - days[0] for day in days] == [timedelta(0), timedelta(days=1), timedelta(days=2)], links
    else:
        no_match(r'id="browse-predictions"', home)
    archive = "/en/predictions/2026-10-09"
    first = page(archive, archive, not staging)
    second = page(archive + "?page=2", archive + "?page=2", not staging)
    assert match(r"<title>(.*?)</title>", first).group(1) != match(r"<title>(.*?)</title>", second).group(1)
    assert "page=2" in visible_html(first, comments=False)
    match("Page 2", second)
    checks += 1
    feed = page("/en/matches", "/en/matches", not staging)
    structured = json.loads(match(r'<script type="application/ld\+json">([^<]+)</script>', feed).group(1))
    graph = {node["@type"]: node for node in structured["@graph"]}
    assert graph["WebSite"]["url"] == fixed + "/en/matches" and graph["Organization"]["url"] == fixed + "/en/matches"
    assert graph["WebSite"]["publisher"] == {"@id": graph["Organization"]["@id"]}
    checks += 1
    match(r"<title>Goal Hint \| Daily Football Predictions</title>", feed)
    assert anonymous("/en/matches?page=2").status == 200
    for query in ["page=2", "q=Discovery+Home+1", "when=next-7-days", "page=10000"]:
        # The old homepage feed bookmarks retain their exact query in one permanent redirect.
        legacy = anonymous("/en?" + query)
        assert legacy.status == 308, query
        assert urljoin(origin, legacy.headers.get("location")) == origin + "/en/matches?" + query
        checks += 1
        path = "/en/matches?" + query
        canonical = {
            "q=Discovery+Home+1": "/en/matches?result=pending&when=today&q=Discovery+Home+1&dir=asc&picks=all&sort=kickoff",
            "when=next-7-days": "/en/matches?result=pending&when=next-7-days&dir=asc&picks=all&sort=kickoff",
        }.get(query, path)
        rendered = page(path, canonical, False)
        if query == "page=2":
            match(r"<title>Daily Football Predictions · Page 2 \| Goal Hint</title>", rendered)
            assert metadata(rendered, "description") == metadata(feed, "description")
    page("/en/matches?sort=kickoff&dir=asc", "/en/matches", not staging)
    page("/en/matches?sort=kickoff", "/en/matches?result=pending&when=today&picks=all&sort=kickoff", False)
    detail = cases["details"][cases["publishedId"]]["current"]["data"]
    shared_detail = anonymous(detail["route"]["path"] + "?revision=" + cases["revision"] + "&fbclid=shared")
    assert shared_detail.status == 308
    assert urljoin(origin, shared_detail.headers.get("location")) == origin + detail["route"]["path"] + "?revision=" + cases["revision"] + "#gh_attr=click%3Dmeta"
    checks += 1
    html = page(detail["route"]["path"], detail["route"]["path"], not staging)
    head = match(r"<head>([\s\S]*?)</head>", html).group(1)
    match("Football predictions, sources and regulation-time results", head)
    for tag in re.findall(r"<meta\b[^>]*>", head):
        if "description" in tag:
            no_match(r"estimate:|Void forecast record|\b\d+%", tag)
    match("Renamed Discovery Club", visible_html(html, comments=False))
    match(r"data-(?:featured-pick|verdict)=", html)
    record = match(r'<p\b[^>]*data-prediction-record="true"[^>]*>([\s\S]*?)</p>', visible_html(html, comments=False)).group(1)
    match(r"\bAI\b", record)
    match("Provisional estimate", record)
    match("Locked prediction", record)
    checks += 1
    page(detail["route"]["path"] + "?revision=" + cases["revision"], detail["route"]["path"], False)
    assert anonymous("/en/matches/00000000-0000-4000-8000-000000000000/unknown").status == 404
    checks += 1
    assert anonymous("/en/predictions/not-a-date").status == 404
    checks += 1
    stale = anonymous(cases["oldPath"] + "?revision=" + cases["revision"])
    assert stale.status == 308
    assert stale.headers.get("location") == detail["route"]["path"] + "?revision=" + cases["revision"] + "#revision-history"
    checks += 1
    publication = notices()
    legal_pages = [name for name in ["privacy", "terms"] if publication[name + "Notice"]["releaseReady"]]
    for name in ["privacy", "terms"]:
        page(f"/en/{name}", f"/en/{name}", not staging and name in legal_pages)
    page("/en/contact", "/en/contact", not staging)
    page("/en/help", "/en/help", not staging)
    legacy = anonymous("/en/how-it-works")
    assert legacy.status == 308 and legacy.headers.get("location") == "/en/help"
    robots = anonymous("/robots.txt").text
    match(r"Allow: /", robots)
    match(r"Disallow: /api/", robots)
    no_match(r"Disallow:.*(?:revision|\?|predictions|matches|/en)", robots)
    sitemap = anonymous("/sitemap.xml").text
    matches_response = anonymous("/sitemap-matches-0.xml")
    dates_response = anonymous("/sitemap-archive-0.xml")
    for response in [matches_response, dates_response]:
        assert response.status == 200 and "xml" in response.headers.get("content-type", "")
        checks += 1
    matches, dates = matches_response.text, dates_response.text
    assert anonymous("/matches/sitemap/0.xml").text == matches
    assert anonymous("/archive/sitemap/0.xml").text == dates
    checks += 2
    index_response = anonymous("/sitemap-index.xml")
    assert index_response.status == 200 and "<sitemapindex" in index_response.text
    if staging:
        no_match("Sitemap:", robots)
        assert locations(index_response.text) == []
        assert locations(sitemap) == []
        assert locations(matches) == []
        assert locations(dates) == []
    else:
        match(r"Sitemap: https://goalhint\.com/sitemap-index\.xml", robots)
        index = locations(index_response.text)
        assert index == [fixed + "/sitemap.xml", fixed + "/sitemap-matches-0.xml", fixed + "/sitemap-archive-0.xml"]
        assert set(locations(sitemap)) == {fixed + "/en/" + name for name in ["matches", "slips", "help", "contact", *legal_pages]}
        assert locations(matches) == [fixed + row["path"] for row in cases["matches"]]
        assert locations(dates) == [fixed + archive]
        for row in cases["matches"]:
            assert f'<lastmod>{iso_timestamp(row["lastModified"])}</lastmod>' in matches
        no_match("<lastmod>", dates)
        no_match("<lastmod>", sitemap)
        for url in locations(matches) + locations(dates):
            path = urlsplit(url).path
            page(path, path, True)
        links = set(re.findall(r'href="(/en/matches/[^"?#]+)"', visible_html(first + second, comments=False)))
        assert len(links) == 55
        for url in locations(matches):
            assert urlsplit(url).path in links
        assert anonymous("/matches/sitemap/1.xml").status == 404
        assert anonymous("/matches/sitemap/01.xml").status == 404
        for path in ["/sitemap-matches-1.xml", "/sitemap-matches-01.xml", "/sitemap-matches-invalid.xml",
                     "/sitemap-archive-1.xml", "/sitemap-archive-01.xml"]:
            assert anonymous(path).status == 404, path
            checks += 1
    checks += 1
    for asset in ["/brand/goal-hint-open-graph.png", "/brand/goal-hint-favicon.svg", "/brand/goal-hint-favicon.ico"]:
        assert anonymous(asset).status == 200, asset
        checks += 1
    mode = "staging" if staging else "synthetic approved production"
    print(f"PASS {mode}: {checks} HTTP/HTML checks, fixed canonical origin, crawlable noindex variants and native XML.")


def main():
    unique_options("--reuse", "--capture")
    args = parse_args("SEO", ("--capture", "--reuse"))
    directory, cases = prepare(args)
    print(f"Building isolated SEO acceptance: {directory}", flush=True)
    if not args.reuse:
        build_fixture(directory, env=environment(SEO_ACCEPTANCE_ENVIRONMENT="staging"), timeout=300)
    logs = []
    try:
        for deployment in ("staging", "production"):
            server = Server(directory, env=environment(SEO_ACCEPTANCE_ENVIRONMENT=deployment), ready="/robots.txt")
            try:
                with server:
                    verify(server.origin, cases, staging=deployment == "staging")
                    if deployment == "production":
                        write_json(ROOT / ".tmp/042-rendering-target.json", {"directory": str(directory), "origin": server.origin})
                        print(f"SEO browser target: {server.origin}; artifacts: {directory}", flush=True)
                        if args.serve:
                            server.serve()
            finally:
                logs.append(server.log)
    finally:
        if any(logs):
            (ROOT / ".tmp/042-isolated-server.log").write_text("\n".join(logs), encoding="utf-8")


if __name__ == "__main__":
    main_guard(main)
