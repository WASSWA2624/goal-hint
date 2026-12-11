"""Build and inspect SQL-backed feed, detail, revision and live-clock fixtures."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import html as html_module
import json
import re
import shutil
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

from lib.capture_rendering import assert_database_capture, captured_directory, unique_options
from lib.rendering import ROOT, Server, build_fixture, create_fixture, environment, match, no_match, parse_args, request, run_node, visible_html, write_json
from lib.runtime import main_guard

PREDICTION_LABELS = {
    "home-win": "Home Win", "draw": "Draw", "away-win": "Away Win",
    "home-or-draw": "Home Or Draw", "away-or-draw": "Draw Or Away", "home-or-away": "Home Or Away",
    "over-2.5": "Over 2.5", "under-2.5": "Under 2.5", "yes": "Yes", "no": "No",
}
FORECAST_GROUPS = [
    "match-result", "double-chance", "total-goals", "both-teams-to-score", "home-team-goals", "away-team-goals",
    "goal:full-time:combination:double-chance:total:2.5", "goal:full-time:combination:result:total:2.5",
]
LEGACY_MARKETS = {
    "match-result": ("result", {"home-win": "home", "draw": "draw", "away-win": "away"}),
    "double-chance": ("double-chance", {"home-or-draw": "home-draw", "away-or-draw": "draw-away", "home-or-away": "home-away"}),
    "total-goals": ("totals:total:2.5:binary", {"over-2.5": "over", "under-2.5": "under"}),
    "both-teams-to-score": ("btts", {"yes": "yes", "no": "no"}),
}


def iso(value):
    return datetime.fromtimestamp(value / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def add_grouping_scenario(scenarios):
    """Exercise shared kickoffs and recurring leagues with captured forecast records."""
    scenario = deepcopy(scenarios["earliest"])
    data = scenario["result"]["data"]
    records = sorted(data["records"], key=lambda record: record["forecast"] is None)[:6]
    start = min(record["kickoffAt"] for record in records)
    final = deepcopy(scenarios["historical"]["result"]["data"]["records"][0])
    final.update(fixtureId=records[2]["fixtureId"], homeTeam=records[2]["homeTeam"], awayTeam=records[2]["awayTeam"])
    records[2] = final
    contexts = [
        ("premier", "Premier League", "England", 0, "1.45"),
        ("bundesliga", "Bundesliga", "Germany", 0, "1.76"),
        ("ligue", "Ligue 1", "France", 0, "1.62"),
        ("premier", "Premier League", "England", 90, None),
        ("bundesliga", "Bundesliga", "Germany", 90, None),
        ("ligue", "Ligue 1", "France", None, None),
    ]
    leagues = {}
    for record, (league, name, country, offset, odds) in zip(records, contexts, strict=True):
        record["competition"] = dict(id=league, name=name, country=country, countryFlagUrl=None, logoUrl=None)
        record["kickoffAt"] = start + offset * 60_000 if offset is not None else None
        if odds is not None:
            forecast = record["forecast"]
            record["prices"] = [dict(family=item["market"]["family"], selection=item["market"]["selection"],
                                     price=odds, basis="bookmaker",
                                     retrievedAt=forecast["publishedAt"], providerUpdatedAt=None)
                                for item in forecast["markets"]]
        leagues.setdefault(league, dict(id=league, name=name, country=country, logoUrl=None, fixtures=0))["fixtures"] += 1
    data.update(records=records, leagues=list(leagues.values()), page=1, total=len(records), totalPages=1,
                nextPage=None, previousPage=None, links={"next": None, "previous": None}, performance=None)
    data["coverage"].update(knownFixtures=len(records), matchingWithMarket=len(records), matchingWithPerformancePick=3)
    scenarios["grouping"] = scenario


def prepare(args):
    include_history = args.history or args.live
    include_detail = args.detail or include_history
    if args.reuse:
        directory = captured_directory(args.reuse, "match-feed")
    else:
        directory = create_fixture("match-feed")
        env = environment(MATCH_FEED_PAGE_CAPTURE=str(directory / "scenarios.json"))
        files = ["tests/feed-page.integration.mjs"]
        if include_detail:
            env["MATCH_DETAIL_PAGE_CAPTURE"] = str(directory / "detail-scenarios.json")
            files.append("tests/match-detail.integration.mjs")
        # Feed handoff and pagination each start an isolated database and have separate Node test deadlines.
        run_node(["--conditions=react-server", "--test", "--test-concurrency=1", *files],
            ROOT, directory / "database.log", env, 660)
    assert_database_capture(directory)
    scenarios = json.loads((directory / "scenarios.json").read_text(encoding="utf-8"))
    details = json.loads((directory / "detail-scenarios.json").read_text(encoding="utf-8")) if include_detail else None
    assert len(scenarios["today"]["result"]["data"]["records"]) == 30, "Real MySQL acceptance cannot be skipped."
    for prefix in ("pagination", "pagination-changed"):
        assert all(f"{prefix}-{page}" in scenarios for page in range(1, 5)), f"Missing SQL capture for {prefix} pages."
    # Exercise the unlocked renderer for genuine full-access projections.
    for scenario in scenarios.values():
        data = scenario["result"].get("data")
        if data and data["access"]["tier"] == "full":
            data["access"]["signedIn"] = True
    add_grouping_scenario(scenarios)
    if details:
        assert len(details["open"]["data"]["snapshot"]["markets"]) == 4 and details["navigation"]["data"], "Genuine detail projections required."
        long = deepcopy(details["open"])
        long["data"]["fixture"]["homeTeam"]["name"] = "InternationalHomeIdentifier" * 18
        long["data"]["fixture"]["awayTeam"]["name"] = "InternationalAwayIdentifier" * 18
        details["long-names"] = long
        unsafe = deepcopy(details["open"])
        url = "https://localhost/private?token=synthetic-secret"
        unsafe["data"]["snapshot"]["analysis"]["sources"][0].update(url=url, title="<script>window.sourceExecuted=true</script>")
        unsafe["data"]["snapshot"]["analysis"]["reasons"][0]["sourceUrls"] = [url]
        details["unsafe-links"] = unsafe
        delayed = deepcopy(details["open"])
        delayed["data"]["fixture"]["update"].update(prediction="delayed", result="delayed")
        delayed["data"]["fixture"]["forecast"]["updateDelayed"] = True
        delayed["data"]["fixture"]["partialCoverage"] = True
        details["delayed-partial-coverage"] = delayed
        details["failure"], details["busy"] = {"data": None, "error": "unavailable"}, {"data": None, "error": "rate-limited"}
    create_fixture("match-feed", directory=directory)
    for variant, enabled in [("match-feed-detail", include_detail), ("match-feed-live", args.live)]:
        if enabled:
            shutil.copytree(ROOT / "tests/helpers/rendering" / variant, directory, dirs_exist_ok=True)
    write_json(directory / "app/scenarios.json", scenarios)
    if details:
        write_json(directory / "app/detail-scenarios.json", details)
    if args.live:
        write_json(directory / "live-clock.json", {"now": 1791536400000})
        for target in (directory / "app").rglob("*"):
            if target.suffix in (".ts", ".tsx"):
                target.write_text(target.read_text(encoding="utf-8").replace('"__LIVE_CLOCK_PATH__"',
                    json.dumps(str(directory / "live-clock.json"))), encoding="utf-8")
    return directory, scenarios, details


def get(origin, path):
    response = request(origin, path)
    assert response.status == 200, path
    assert response.headers.get("set-cookie") is None
    return response.text, visible_html(response.text)


def verify_filter_form(visible, name):
    filter_form = match(r'<form\b[^>]*aria-label="Search and filter matches"[\s\S]*?</form>', visible).group()
    # The pair remains editable and submittable as civil datetimes before hydration.
    date_inputs = re.findall(r'<input\b[^>]*type="datetime-local"[^>]*>', filter_form)
    assert len(date_inputs) == 2
    for field, name_attr in zip(date_inputs, ("start", "end"), strict=True):
        match(r'\bname="' + name_attr + r'"', field)
        match(r'\bvalue="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}"', field)
    match(r'<legend\b[^>]*>Date and time window</legend>', filter_form)
    for label in ["From", "To"]:
        match(r'<label\b[^>]*>' + label + r'</label>', filter_form)
    match(r'<legend\b[^>]*>Probability \(%\)</legend>', filter_form)
    filter_button = match(r'<button\b[^>]*data-search-filters="[^"]*"[^>]*>[\s\S]*?</button>', filter_form).group()
    match(r'<span\b[^>]*data-mobile-label="[^"]*"[^>]*>Filters</span>', filter_button)
    match(r'<span\b[^>]*data-desktop-label="[^"]*"[^>]*>Advanced Filters</span>', filter_button)
    toolbar = filter_form[filter_form.index("data-feed-toolbar"):filter_form.index("data-feed-search")]
    league_button = match(r'<button\b[^>]*aria-label="League: (?:All leagues|\d+ selected)"[^>]*>', toolbar)
    calendar_button = match(r'<button\b[^>]*data-feed-calendar[^>]*>', toolbar)
    assert league_button.start() < calendar_button.start() < toolbar.index("data-search-filters")
    earlier = match(r'aria-label="Earlier days"', toolbar)
    days = match(r'data-date-strip-days', toolbar)
    later = match(r'aria-label="Later days"', toolbar)
    assert league_button.start() < earlier.start() < days.start() < later.start() < calendar_button.start()
    match(r'aria-label="Open calendar\. Selected date(?:s)?: [^"]+\d{4}"', calendar_button.group())
    if "data-feed-performance-section" in filter_form:
        assert filter_form.index("data-feed-performance-section") < filter_form.index("data-feed-toolbar")
    market_trigger = match(r'<button\b[^>]*data-market-trigger="[^"]*"[^>]*>[\s\S]*?<span>Markets</span></button>', filter_form).group()
    dialog_id = re.escape(match(r'\baria-controls="([^"]+)"', market_trigger).group(1))
    market_dialog = match(r'<dialog\b[^>]*\bid="' + dialog_id + r'"[^>]*>[\s\S]*?</dialog>', filter_form).group()
    match(r'<dialog\b[^>]*data-slip-criteria-group="markets"[^>]*data-enhanced="false"', market_dialog)
    market_inputs = re.findall(r'<input\b[^>]*type="checkbox"[^>]*\bname="market"[^>]*\bvalue="([^"]+)"[^>]*>', market_dialog)
    assert market_inputs == ["match-result", "double-chance", "total-goals", "both-teams-to-score"], (
        name + ": nested Markets retains native inputs for all four families")
    match(r'>Apply</button>', market_dialog)
    assert len(re.findall(r'\bdata-feed-dialog=', filter_form)) == 1
    match(r'<select\b(?=[^>]*\bname="groupBy")(?=[^>]*\bdata-feed-group-by)[^>]*>', filter_form)
    match(r'<select\b(?=[^>]*\bname="groupSort")(?=[^>]*\bdata-feed-group-sort)[^>]*>', filter_form)
    assert len(re.findall(r'>Reset Filters</button>', filter_form)) == 1
    assert len(re.findall(r'>Apply Filters</button>', filter_form)) == 1
    no_match("Recommended picks only", filter_form)


def verify_kickoff_sections(visible, records, name):
    groups = re.findall(r'<section\b[^>]*\bdata-feed-group="([^"]+)"[^>]*>([\s\S]*?)</section>', visible)
    by_kickoff = {}
    for record in records:
        by_kickoff.setdefault(record["kickoffAt"], []).append(record)
    expected = sorted(by_kickoff, key=lambda kickoff: (kickoff is None, kickoff))
    assert [key for key, _ in groups] == [f"kickoff:{value if value is not None else 'unknown'}" for value in expected], (
        name + ": render kickoff sections oldest first, with unavailable kickoff last")
    for (_, section), kickoff in zip(groups, expected, strict=True):
        heading = match(r'<header\b[^>]*\bdata-feed-group-header[^>]*>[\s\S]*?</header>', section).group()
        if kickoff is None:
            match("Kickoff unavailable", heading)
            no_match(r"data-feed-group-clock", heading)
        else:
            time = match(r'<time\b[^>]*\bdatetime="' + re.escape(iso(kickoff)) + r'"[^>]*>(.*?)</time>', heading, flags=re.IGNORECASE).group(1)
            match(r'^<svg\b(?=[^>]*\bdata-feed-group-clock)(?=[^>]*\baria-hidden="true")[^>]*>.*?</svg>\d{2}:\d{2}$', time)
        fixture_ids = re.findall(r'<article\b[^>]*\bdata-fixture-id="([^"]+)"', section)
        assert set(fixture_ids) == {record["fixtureId"] for record in by_kickoff[kickoff]}, name + ": kickoff group membership"
    if name == "grouping":
        first_section = groups[0][1]
        assert first_section.index("Bundesliga") < first_section.index("Ligue 1") < first_section.index("Premier League")


def verify_feed(origin, directory, scenarios):
    verify_status_routes(origin)
    empty_titles = {
        "no-fixtures": "No fixtures confirmed",
        "no-filter-matches": "No matches for these filters",
        "data-unavailable": "Fixture data unavailable",
        "page-out-of-range": "Match page unavailable",
    }
    for name, scenario in scenarios.items():
        html, visible = get(origin, f"/cases/{name}")
        (directory / f"{name}.html").write_text(html, encoding="utf-8")
        assert 0 <= html.find("data-styled=") < html.find("<main"), name + ": CSS before content"
        assert len(re.findall(r"<h1[\s>]", visible)) == 1
        no_match("Clear filters", visible)
        no_match(r'\bdata-results-header=|\bdata-results-period=|\bdata-match-count=', visible)
        verify_filter_form(visible, name)
        no_match('role="slider"|With predictions|Any time|Specific time', visible)
        no_match(r'data-performance-heading=|data-performance-period=|data-summary-priced-fallback', visible)
        articles = re.findall(r'(<article\b[^>]*data-fixture-id="([^"]+)"[^>]*>)([\s\S]*?)</article>', visible)
        no_match("data-match-table-header", visible, name + ": shared match presentation replaces the former column header")
        data = scenario["result"].get("data")
        if data and data["state"] not in ("ready", "insufficient-data"):
            heading = match(r'<h2\b[^>]*>' + re.escape(empty_titles[data["state"]]) + r'</h2>', visible)
            assert visible.index("Apply Filters</button>") < heading.start(), name + ": filter footer before empty state"
        records = data["records"] if data else []
        verify_kickoff_sections(visible, records, name)
        records_by_id = {record["fixtureId"]: record for record in records}
        assert {article[1] for article in articles} == set(records_by_id), name + ": every returned fixture renders"
        assert len({article[1] for article in articles}) == len(articles), name + ": one server-rendered instance per fixture"
        for tag, fixture_id, article in articles:
            record = records_by_id[fixture_id]
            no_match(r'\baria-describedby=', tag)
            no_match(r'<(?:ul|ol)\b|\bid="[^"]*-notes"|\baria-describedby="[^"]*-notes', article)
            no_match("Update delayed|Limited news coverage|Partial coverage|Prediction update in progress|"
                     "No prediction was locked for this market", article)
            assert record["homeTeam"]["name"] in article and record["awayTeam"]["name"] in article
            match(r'data-feed-grouping="kickoff"', tag)
            no_match(r'data-mobile-kickoff', article)
            assert article.index("data-mobile-competition") < article.index("data-mobile-teams")
            pick = re.search(r'<strong\b[^>]*\bdata-pick-selection(?:="[^"]*")?[^>]*>([^<]+)</strong>', article)
            if pick:
                assert pick.group(1) in PREDICTION_LABELS.values(), name + ": full-word prediction"
                market = match(r'<span\b[^>]*data-ledger-field="market"[^>]*>', article)
                engine = match(r'<small\b[^>]*data-forecast-source="[^"]+"[^>]*>\s*<svg\b', article)
                probability = match(r'<span\b[^>]*data-pick-probability[^>]*>\((?:&[lg]t;)?\d+%\)'
                                    r'(?:<sup\b[^>]*data-pick-confidence[^>]*>\d+</sup>)?</span>', article)
                assert market.start() < engine.start() < pick.start() < probability.start(), name + ": market, method, pick and inline probability"
            else:
                no_match(r'data-forecast-source=|data-pick-probability=', article)
            assert len(re.findall(r"<a\b", article)) == 1
            match(r'<a\b[^>]*data-match-open', article)
            if record["status"] == "scheduled":
                no_match(r'data-score-home|data-score-away', article)
            no_match(r'/_next/image|\s\$[\w-]+=|data-card-odds=|data-probability-meter=|'
                     r'data-ledger-field="odds"|data-leg-odds|data-public-probability=|Published:', article)
        # The ascending cohort contains the two published fixtures; the latest-first page does not.
        if name == "earliest":
            assert len(re.findall(r'<strong\b[^>]*\bdata-pick-selection(?:="[^"]*")?', visible)) == 2
            match("No prediction locked", visible)
        no_match("prediction jobs completed|Partial fixture coverage|Prediction data unavailable|Score and result updates delayed", visible)
        if name == "historical":
            for pattern in ["Final score", 'data-match-status="correct"', 'data-match-header-result="won"']:
                match(pattern, visible)
        if name == "empty":
            match("No fixtures confirmed", visible)
        if name in ("partial", "partial-empty", "failed-import", "unknown"):
            no_match("No fixtures confirmed", visible)
        if name == "failure":
            match("Matches temporarily unavailable", visible)
            match("Try again", visible)
            no_match("No fixtures confirmed|prediction jobs completed", visible)
        if name == "outside":
            match("Predictions start within 7 days", visible)
        # A long future period explains the forecast horizon even when its
        # current first page contains only fixtures inside that horizon.
        window_end = (datetime.strptime(scenario["today"], "%Y-%m-%d").replace(tzinfo=timezone.utc)
            + timedelta(days=7, hours=-3)).timestamp() * 1000
        if data and data["range"]["endExclusive"] > window_end:
            match("Predictions become available within seven days of the match", visible)  # Accessible full reason.
        else:
            no_match("Predictions become available within seven days of the match", visible)
        if name in ("not-started", "selecting"):
            no_match(r"of \d+ prediction jobs completed", visible)
    print(f"PASS {len(scenarios)} server-rendered scenarios: stored cards/clocks, initial CSS, coverage/errors, current/locked forecasts and EAT window.")


def verify_status_routes(origin):
    """The real page route repairs incompatible filters before accessing any stored data."""
    defaults = {"picks": "all", "sort": "kickoff", "dir": "asc"}
    redirects = [
        ({"date": "2026-10-01", "status": "live", "timeFrom": "08:00", "timeTo": "10:00", "tz": "Africa/Kampala",
          "q": "Club", "league": "league-a", "page": "3"}, "/en/matches",
         {"when": "today", "tz": "Africa/Kampala", "q": "Club", "league": "league-a", "status": "live"}),
        ({"date": "2026-10-01", "status": "scheduled"}, "/en/matches",
         {"when": "next-30-days", "status": "scheduled"}),
        ({"when": "tomorrow", "status": "finished"}, "/en/matches", {"status": "finished", "when": "last-30-days", "sort": "kickoff"}),
        ({"period": "next-7-days", "date": "2026-10-01"}, "/en/matches", {"when": "next-7-days", "result": "pending"}),
        ({"period": "next-3-days", "from": "2026-10-01", "to": "2026-10-04", "q": "Club"}, "/en/matches",
         {"when": "next-3-days", "q": "Club", "result": "pending"}),
        ({"period": "custom", "date": "2026-10-01", "country": "Spain"}, "/en/predictions/2026-10-01",
         {"country": "Spain", "sort": "kickoff"}),
        ({"period": "next-30-days", "status": "live", "timeFrom": "08:00", "timeTo": "10:00", "tz": "Africa/Kampala"}, "/en/matches",
         {"when": "today", "tz": "Africa/Kampala", "status": "live"}),
    ]
    for parameters, path, expected in redirects:
        response = request(origin, "/route-status?" + urlencode(parameters))
        assert response.status == 307, f"Status/date request must redirect before reading: {parameters}, got {response.status}"
        location = urlsplit(urljoin(origin, response.headers.get("location", "")))
        assert location.path == path, f"Status/date redirect retains the correct destination: {parameters}"
        expected_query = {name: [value] for name, value in (defaults | expected).items()}
        assert parse_qs(location.query) == expected_query, f"Synchronized redirect criteria for {parameters}: {location.query}"
        assert response.headers.get("set-cookie") is None, "Read-only synchronization must not create visitor state"
    invalid = [
        {"period": "invalid"}, [("period", "today"), ("period", "tomorrow")],
        {"period": "custom", "from": "2026-10-09", "to": "2026-10-01"},
        {"from": "2026-10-09", "to": "2026-10-01", "status": "live"}, {"status": "invalid"},
    ]
    for parameters in invalid:
        response = request(origin, "/route-status?" + urlencode(parameters))
        assert response.status == 404, f"Malformed status/date/period values must fail before reading: {parameters}"
    archives = [
        ({"status": "live"}, "/en/matches", {"when": "today", "status": "live"}),
        ({"period": "next-7-days"}, "/en/matches", {"when": "next-7-days", "result": "all"}),
        ({"period": "custom", "status": "finished"}, "/en/predictions/2026-10-01", {"status": "finished", "sort": "kickoff"}),
        ({"period": "custom", "to": "2026-10-04"}, "/en/predictions/2026-10-01", {"to": "2026-10-04", "sort": "kickoff"}),
    ]
    for parameters, path, expected in archives:
        response = request(origin, "/route-status-archive/2026-10-01?" + urlencode(parameters))
        assert response.status == 307, f"Legacy archive filter transition redirects before reading: {parameters}"
        location = urlsplit(urljoin(origin, response.headers.get("location", "")))
        expected_query = {name: [value] for name, value in (defaults | expected).items()}
        assert location.path == path and parse_qs(location.query) == expected_query, (
            f"Legacy archive retains the synchronized filter for {parameters}: {location.path}?{location.query}")
    print(f"PASS {len(redirects) + len(archives)} status/date redirects and {len(invalid)} invalid-query guards: Live Today, native periods, compatible filters and historical custom dates.")


def verify_forecast_tables(visible, data, name):
    match('data-active-match-tab="markets"', visible)
    match('data-section="markets"', visible)
    match('Markets &amp; Odds', visible)
    groups = re.findall(r'\bdata-forecast-market="([^"]+)"', visible)
    rows = dict(re.findall(r'<tr\b[^>]*\bdata-forecast-outcome="([^"]+)"[^>]*>([\s\S]*?)</tr>', visible))
    exact = {(pick["marketKey"], pick["pickKey"]): pick for pick in data.get("exactPicks", [])}
    for item in (data.get("snapshot") or {}).get("markets", []):
        market = item["market"]
        family = market["family"]
        assert market["period"] == "regulation-including-stoppage-time"
        key, picks = LEGACY_MARKETS[family]
        choices = {selection: exact.get(("goal:full-time:" + key, pick)) for selection, pick in picks.items()}
        exact_line = any(pick and pick["status"] == "estimated" for pick in choices.values())
        for selection, fallback in market["probabilities"].items():
            row_id = f"{family}:{selection}"
            pick = choices[selection]
            if (pick and pick["status"] == "unavailable") or (not pick and exact_line):
                assert row_id not in rows, f"{name}: unavailable {row_id}"
                continue
            row = rows[row_id]
            match(r'<th\b[^>]*scope="row"[^>]*>' + re.escape(PREDICTION_LABELS[selection]) + '</th>', row)
            probability, confidence, odds = re.findall(r'<td\b[^>]*>([\s\S]*?)</td>', row)
            chance = pick["probability"] if pick else fallback
            match(rf'>{int(chance * 100 + 0.5)}%<', probability)
            score = pick["confidence"] if pick else None
            match(rf'>{score}/100<' if score is not None else r'>Not available<', confidence)
            match(r'>\d+\.\d{2,4}<|>Odds unavailable<', odds)
    if groups:
        assert groups == FORECAST_GROUPS, name + ": one table section per forecast family"
        assert rows, name + ": forecast table rows are visible"
        match(r'<select\b[^>]*\bdata-forecast-market-jump', visible)
        for label in ('Outcome', 'Probability', 'Confidence', 'Odds'):
            match(r'<th\b[^>]*scope="col"[^>]*>' + label + '</th>', visible)
    else:
        match("Forecasts are unavailable for these markets", visible)


def verify_detail(origin, directory, scenarios):
    def escape(value):
        return html_module.escape(value, quote=True)
    count = 0
    for name, scenario in scenarios.items():
        if name.startswith("history-"):
            continue
        count += 1
        html, visible = get(origin, f"/detail-cases/{name}")
        no_match("Score and result updates delayed", visible)
        (directory / f"detail-{name}.html").write_text(html, encoding="utf-8")
        assert 0 <= html.find("data-styled=") < html.find("<main"), name + ": CSS before content"
        if not scenario.get("data"):
            assert len(re.findall(r"<h1[\s>]", visible)) == 1
            match("Match temporarily unavailable", visible)
            match("Try again", visible)
            continue
        data = scenario["data"]
        fixture, snapshot = data["fixture"], data["snapshot"]
        phone = visible.index('data-match-design="phone"')
        desktop = visible.index('data-match-design="touchline"')
        assert len(re.findall(r"<h1[\s>]", visible[phone:desktop])) == 1, name + ": phone heading"
        assert len(re.findall(r"<h1[\s>]", visible[desktop:])) == 1, name + ": desktop heading"
        assert escape(fixture["homeTeam"]["name"]) in visible and escape(fixture["awayTeam"]["name"]) in visible
        match('data-match-detail', visible)
        no_match(r"/_next/image|\s\$[\w-]+=", visible)
        _, markets = get(origin, f"/detail-cases/{name}?panel=markets")
        verify_forecast_tables(markets, data, name)
        if snapshot:
            assert f'data-detail-revision="{snapshot["revisionId"]}"' in visible
            record = re.search(r'<p\b[^>]*data-prediction-record="true"[^>]*>([\s\S]*?)</p>', visible)
            if record:
                assert iso(snapshot["publishedAt"]) in record.group(1)
                statuses = {"locked": "Locked prediction", "historical": "Historical publication", "void": "Void cycle"}
                if snapshot["applicability"] in statuses:
                    match(statuses[snapshot["applicability"]], record.group(1))
            _, analysis = get(origin, f"/detail-cases/{name}?panel=analysis")
            match('data-active-match-tab="analysis"', analysis)
            if name == "unsafe-links":
                no_match(r'href="https://localhost|href="javascript:|<script>', analysis)
                match("original explanation is unavailable", analysis)
            elif snapshot["analysis"]["state"] == "available":
                for reason in snapshot["analysis"]["reasons"]:
                    assert escape(reason["text"]) in analysis, name + ": original reason text"
                    if name == "linked-evidence":
                        for url in reason["sourceUrls"]:
                            link = match(r'<a\b[^>]*href="' + re.escape(escape(url)) + r'"[^>]*>', analysis).group()
                            match(r'\brel="noopener noreferrer"', link)
                            match(r'\breferrerpolicy="no-referrer"', link, flags=re.IGNORECASE)
            else:
                match("original explanation is unavailable", analysis)
        else:
            match('data-detail-revision=""', visible)
            match('data-featured-pick="none"', visible)
        if name == "closed-without-lock":
            match('data-featured-pick="none"', visible)
    data = scenarios["open"]["data"]
    assert request(origin, "/en/matches/00000000-0000-4000-8000-000000000000/unknown").status == 404
    stale = request(origin, f'/en/matches/{data["fixture"]["fixtureId"]}/old-name')
    assert stale.status == 308
    assert urlsplit(urljoin(origin, stale.headers.get("location"))).path == data["route"]["path"]
    html, _ = get(origin, data["route"]["path"])
    assert "https://goalhint.com" + data["route"]["path"] in html
    match('property="og:title"', html)
    match("noindex, follow", html)
    _, stats = get(origin, data["route"]["path"] + "?section=stats")
    match('data-section="stats"', stats)
    match("Team Stats", stats)
    print(f"PASS {count} stored detail HTML scenarios, canonical metadata/redirect and unknown-fixture 404.")


def verify_history(origin, directory, scenarios):
    current, old, partial = (scenarios[name]["data"] for name in ["history-current", "history-old", "history-partial"])
    path = current["route"]["path"]
    _, primary = get(origin, path + "?section=history")
    match('data-active-match-tab="history"', primary)
    match("data-revision-history", primary)
    no_match("data-history-snapshot=", primary)
    for name, data in [("old", old), ("partial", partial)]:
        html, visible = get(origin, path + f'?revision={data["snapshot"]["revisionId"]}&limit=1&section=history')
        (directory / f"history-{name}.html").write_text(html, encoding="utf-8")
        assert f'data-detail-revision="{current["snapshot"]["revisionId"]}"' in visible
        assert f'data-history-snapshot="{data["snapshot"]["revisionId"]}"' in visible
        match("Historical prediction snapshot", visible)
        match("Historical publication", visible)
        history = visible[visible.index('data-history-snapshot="'):]
        assert history.count("data-detail-market=") == 4
        no_match(r'\bdata-forecast-market=', visible)
        for item in data["snapshot"]["markets"]:
            prediction = re.escape(PREDICTION_LABELS[item["market"]["selection"]])
            match(r'>Prediction: <strong><span\b[^>]*>' + prediction + r'</span></strong>', history)
            for alternative in item["alternatives"]:
                match(r'>' + re.escape(PREDICTION_LABELS[alternative["selection"]]) + r'</span></p>', history)
        assert len(re.findall(r"<article\b", visible)) == 1
        match("noindex, follow", html)
        assert f'href="https://goalhint.com{path}"' in html
        no_match("candidateJson|promptVersion|private-void-proof|rawJson", visible)
        if name == "partial":
            match("does not contain a supported probability group", visible)
        ids = re.findall(r'\sid="([^"]+)"', visible)
        assert len(ids) == len(set(ids))
    revision = old["snapshot"]["revisionId"]
    for query in [f'revision={scenarios["open"]["data"]["snapshot"]["revisionId"]}',
        "revision=00000000-0000-4000-8000-000000000000", "revision=bad", f'revision={revision}&cycle={old["snapshot"]["cycleId"]}',
        "limit=21", "revisionBefore=1", f"revision={revision}&revision={revision}"]:
        assert request(origin, path + "?" + query).status == 404, query
    _, failed = get(origin, path + f"?revision={revision}&limit=20&section=history")
    match("data-history-error", failed)
    assert f'data-detail-revision="{current["snapshot"]["revisionId"]}"' in failed
    match("Try again", failed)
    match("data-history-revision=", failed)
    _, retried = get(origin, path + f"?revision={revision}&limit=20&section=history")
    match("data-history-snapshot=", retried)
    no_match("data-history-error", retried)
    print("PASS revision history: primary/historical/partial snapshots, fixture-scoped 404, canonical noindex, unique IDs and inline failure/retry.")


def main():
    unique_options("--reuse")
    args = parse_args("match feed", ("--detail", "--history", "--live", "--reuse"))
    directory, scenarios, details = prepare(args)
    print(f"Building isolated match feed: {directory}", flush=True)
    build_fixture(directory, timeout=240)
    with Server(directory, ready="/en") as server:
        verify_feed(server.origin, directory, scenarios)
        if details:
            verify_detail(server.origin, directory, details)
        if args.history or args.live:
            verify_history(server.origin, directory, details)
        label = "037" if args.live else "036" if args.history else "035" if args.detail else "032"
        write_json(ROOT / f".tmp/{label}-rendering-target.json", {"directory": str(directory), "origin": server.origin})
        print(f"Fixture artifacts: {directory}\nFixture browser URL: {server.origin}", flush=True)
        if args.serve:
            server.serve()


if __name__ == "__main__":
    main_guard(main)
