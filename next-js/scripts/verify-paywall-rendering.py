"""Inspect complete HTML, flight data and real handler responses from synthetic raw stored readers."""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import runpy
from urllib.parse import parse_qs, urlsplit
from lib.rendering import ROOT, Server, build_fixture, create_fixture, environment, parse_args, request, run_node, write_json
from lib.runtime import main_guard

SENTINELS = r"SENTINEL-|(?<![\d.])7\.73(?!\d)"
VIEWERS = ["anonymous", "number-only", "entitled", "expired", "trial-active", "trial-expired", "manual", "revoked", "blocked", "evicted",
           "verified-free", "off", "off-member"]
FULL_VIEWERS = {"entitled", "trial-active", "manual", "off-member"}
SIGNED_OUT_VIEWERS = {"anonymous", "off", "evicted"}
PUBLIC_SLIP_FIELDS = {"rank", "matchCount", "totalOdds", "estimatedProbability", "averageProbability", "outcome", "status", "completed", "slip", "matchStates"}
# Slip aggregates and match identities are public previews; individual picks remain private.
PRIVATE_SLIP_VALUES = SENTINELS + r"|0\.6173|61\.7%|0\.7027|70\.3%|home-win|under-2\.5"
UNFINISHED_SLIP_VALUES = PRIVATE_SLIP_VALUES


def verify_private_routes(origin):
    routes = [("/admin", 307, "/en/account?view=login"), ("/en/account", 200, None),
              ("/en/subscribe", 307, "/en/account?view=login")]
    for path, status, location in routes:
        page = request(origin, path)
        assert page.status == status, (path, page.status)
        assert page.headers.get("Location") == location, (path, "login redirect")
        assert "no-store" in page.headers.get("Cache-Control", ""), path
        assert "noindex" in page.headers.get("X-Robots-Tag", ""), path
    return len(routes)


def verify_checkout_entry(origin):
    path = "/en/subscribe?checkout=1&return=%2Fen%2Fbuilder"
    for headers in ({}, {"x-test-viewer": "off"}):
        guest = request(origin, path, headers=headers)
        assert guest.status == 307
        auth = urlsplit(guest.headers["Location"])
        assert auth.path == "/en/account" and parse_qs(auth.query) == {"view": ["login"], "checkout": ["1"], "return": ["/en/builder"]}
    for viewer in ("test", "expired", "verified-free"):
        page = request(origin, path, headers={"x-test-viewer": viewer})
        assert page.status == 200 and "Restoring checkout" in page.text, (viewer, "checkout flow missing")
    for viewer in ("entitled", "off-member"):
        page = request(origin, path, headers={"x-test-viewer": viewer})
        assert page.status == 307 and page.headers["Location"] == "/en/builder", (viewer, "entitled return missing")
    unsafe = request(origin, "/en/subscribe?checkout=1&return=%2F%2Fevil.example")
    assert unsafe.status == 307
    fallback = urlsplit(unsafe.headers["Location"])
    assert fallback.path == "/en/account" and parse_qs(fallback.query) == {"view": ["login"], "checkout": ["1"], "return": ["/en/matches"]}
    paused = request(origin, path, headers={"x-test-viewer": "expired", "x-test-sales": "production"})
    assert paused.status == 200 and "Subscription purchases are temporarily unavailable." in paused.text
    assert "Restoring checkout" not in paused.text and "Back to Slip Builder" not in paused.text
    assert 'href="/en/contact"' in paused.text and "Contact support" in paused.text
    no_method = request(origin, path, headers={"x-test-viewer": "expired", "x-test-sales": "production-no-payment-method"})
    assert no_method.status == 200 and "No payment method is available for this purchase." in no_method.text
    assert "Restoring checkout" not in no_method.text and "Back to Slip Builder" not in no_method.text
    assert 'href="/en/contact"' in no_method.text and "Contact support" in no_method.text
    return 10


def prepare_fixture(scenarios):
    directory = create_fixture("paywall")
    write_json(directory / "app/scenarios.json", scenarios)
    # Exercise the production private-route headers alongside isolated member/owner pages.
    for route, source in [("admin", "src/app/(owner)/admin/page.tsx")]:
        target = directory / "app" / route / "page.tsx"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f'export {{default, metadata}} from "@/{source.removeprefix("src/").removesuffix(".tsx")}";\n' if route == "admin"
            else 'export {default, generateMetadata} from "@/app/[locale]/account/page";\nexport const dynamic = "force-dynamic";\n', encoding="utf-8")
    (directory / "app/admin/layout.tsx").write_text('export {default, metadata} from "@/app/(owner)/admin/layout";\n', encoding="utf-8")
    (directory / "app/layout.tsx").write_text(
        'import Root from "@/app/layout";\nexport {metadata} from "@/app/layout";\n'
        'import {FixtureControls} from "./fixture-controls";\n'
        'export default function Layout({children}:{children:React.ReactNode}){return <Root><FixtureControls/>{children}</Root>;}\n', encoding="utf-8")
    config = directory / "next.config.mjs"
    config_source = config.read_text(encoding="utf-8")
    if 'import production from' not in config_source:
        config.write_text(config_source.replace("export default {", 'import production from "../../next.config.ts";\nexport default { headers: production.headers,'), encoding="utf-8")
    return directory


def main():
    args = parse_args("paid-access leak scan", extra=("--fixture",))
    generated = run_node(["--conditions=react-server", "--input-type=module", "--eval",
        "import {scenarios} from './tests/helpers/paywall-fixtures.mjs'; "
        "import {matchFeedPageDefaults,defaultSortDirection} from './src/domain/feed-query.ts'; "
        "process.stdout.write(JSON.stringify({scenarios,pageDefaults:matchFeedPageDefaults,defaultSortDirection}));"])
    generated_data = json.loads(generated.stdout)
    scenarios, page_defaults = generated_data["scenarios"], generated_data["pageDefaults"]
    slip_checks = runpy.run_path(str(ROOT / "scripts/verify-slip-rendering.py"))
    document = slip_checks["Document"]
    env = environment(GOAL_HINT_DATABASE_ENABLED="false")
    if args.fixture:
        directory = Path(args.fixture).resolve()
        assert directory.is_relative_to(ROOT / ".tmp") and (directory / ".next/BUILD_ID").is_file()
    else:
        directory = prepare_fixture(scenarios)
        print(f"Building leak-scan fixture: {directory}", flush=True)
        build_fixture(directory, env, timeout=240)
    checks = 0
    # The locale root redirects to Matches; readiness requires an actual page response.
    with Server(directory, env, ready="/en/matches") as server:
        def verify_viewer(viewer):
            checks = 0
            headers = {"x-test-viewer": viewer}
            full = viewer in FULL_VIEWERS
            signed_in = viewer not in SIGNED_OUT_VIEWERS
            unlock_prefix = "Subscribe" if signed_in else "Log in or register"
            unlock_prediction = f"{unlock_prefix} to unlock this prediction"
            unlock_slip = f"{unlock_prefix} to unlock this slip"
            builder_path = "/en/builder?build=1&markets=match-result"
            for name, scenario in scenarios.items():
                detail = scenario["detail"]
                fixture_id, path = detail["fixture"]["fixtureId"], detail["route"]["path"]
                free_fixture = detail["fixture"]["status"] in {"finished-regulation", "finished-extra-time", "finished-penalties", "canceled", "abandoned", "awarded"}
                query = f"?cycle={scenario['cycle']}"
                paths = [f"/en/matches?q={name}", path, path + query,
                    f"/api/matches?q={name}", f"/api/matches/{fixture_id}",
                    f"/api/matches/{fixture_id}{query}", f"/api/matches/{fixture_id}?revision={scenario['revision']}",
                    f"/api/matches/{fixture_id}/insights?section=news"]
                for url in paths:
                    # Desktop visitors get the match shell and one access panel; every unfinished forecast stays redacted.
                    # Pages always show the current verdict (a cycle or revision query only selects history); the API returns the selection.
                    shown = scenario["prior"] if url.startswith("/api/") and ("cycle=" in url or "revision=" in url) else detail
                    forecastless = shown["snapshot"] is None and shown["fixture"]["forecast"] is None
                    leak = r'data-(?:prediction|outcome|featured-pick|verdict|market)="' + (r'(?!none"|unavailable"|match-result")' if forecastless else "")
                    variants = [headers, {**headers, "RSC": "1"}] if not url.startswith("/api/") else [headers]
                    for request_headers in variants:
                        # Next's flight protocol canonicalizes an RSC request with no router tree to this empty cache key.
                        target = url + ("&" if "?" in url else "?") + "_rsc" if "RSC" in request_headers else url
                        response = request(server.origin, target, headers=request_headers)
                        expected_status = 403 if not full and not free_fixture and "/insights" in url else 200
                        assert response.status == expected_status, (viewer, url, response.status)
                        assert response.headers.get("Set-Cookie") is None, url
                        text = response.text  # Keep every flight script; never strip raw RSC data.
                        if url.startswith("/en/matches?q="):
                            assert "data-premium-banner" not in text and "Predictions are for users with access" not in text, (viewer, url, "removed user banner returned")
                        if not full and not free_fixture:
                            assert not re.search(SENTINELS + r'|0\.6173|"home-win"', text), (viewer, url, "unfinished forecast leaked")
                            if "/insights" in url:
                                assert json.loads(text)["error"]["code"] == "subscription-required"
                            # Shared row styles contain static outcome/market selectors in every theme.
                            # Check actual element attributes here; the sentinel scan above still covers
                            # the complete HTML/flight/API response, including scripts and styles.
                            tags = re.findall(r'<[a-z][^>]*>', text, flags=re.I)
                            assert not any(re.search(leak, tag) for tag in tags), (viewer, url, "prediction attribute leaked")
                        if not url.startswith("/api/") and "RSC" not in request_headers:
                            if url.startswith("/en/matches?q="):
                                # Finished and unavailable forecasts retain their match link; locked cards open access.
                                linked = re.search(rf'href="/en/matches/{fixture_id}/[a-z0-9-]+"', text)
                                assert bool(linked) == (full or free_fixture or forecastless), (viewer, url, "appropriate card link")
                                if not full and not free_fixture and not forecastless:
                                    assert unlock_prediction in text
                                    cards = document(text).root.nodes("a", "data-unlock-card")
                                    destination = parse_qs(urlsplit(cards[0].attrs["href"]).query)
                                    saved = urlsplit(destination["return"][0])
                                    assert saved.path == "/en/matches" and parse_qs(saved.query)["q"] == [name]
                                    assert destination["checkout"] == ["1"]
                            if url.startswith("/en/matches?q=") and not full:
                                assert re.search(r'<option(?=[^>]*value="probability-desc")(?=[^>]*disabled)[^>]*>', text)
                                unlock_card = re.search(r'<a\b[^>]*\bdata-unlock-card(?:\s|=)', text)
                                assert bool(unlock_card) == (not free_fixture and not forecastless), (viewer, url, "locked preview state")
                                if not free_fixture:
                                    assert 'data-fixture-id=' in text, (viewer, url, "unfinished public match preview")
                            if not full and not free_fixture and not forecastless and not url.startswith("/en/matches?q="):
                                assert 'data-match-access-required' in text and unlock_prediction in text, (viewer, url, "prediction unlock")
                                assert 'data-featured-pick="top"' not in text
                                assert 'return=%2Fen%2Fmatches%2F' in text and 'checkout=1' in text
                            if url.startswith("/en/matches?q="):
                                assert 'data-account-actions' in text and 'view=register' in text
                        if url.startswith("/api/"):
                            assert response.headers.get("Cache-Control") == "private, no-store"
                            assert "cookie" in {item.strip().lower() for header in response.headers.get_all("Vary", []) for item in header.split(",")}
                            if url.startswith("/api/matches?q=") and not full and not free_fixture:
                                feed = json.loads(text)
                                assert len(feed["records"]) == 1 and feed["total"] == 1
                                assert feed["records"][0]["prices"] == []
                        if (full or free_fixture) and "/insights" in url:
                            assert "SENTINEL-REASON-7Q" in text
                        if (full or free_fixture) and url.startswith("/api/") and "/insights" not in url and (name != "prior-cycle" or "cycle=" in url or "revision=" in url):
                            assert "0.6173" in text, (viewer, url, "full prediction missing")
                        head = re.search(r"<head>([\s\S]*?)</head>", text)
                        if head: assert not re.search(SENTINELS, head.group(1)), (viewer, url, "metadata sentinel leaked")
                        checks += 1
            if not full:
                for oracle in ["picks=only", "odds=1.50-3.00", "prob=1-100", "prob=0-99", "sort=probability"]:
                    assert request(server.origin, "/api/matches?" + oracle, headers=headers).status == 403
                    page = request(server.origin, "/en/matches?" + oracle, headers=headers)
                    assert page.status == 307, (oracle, page.status)
                    safe_query = parse_qs(urlsplit(page.headers.get("Location")).query)
                    assert safe_query.get("picks") in (None, ["all"]) and "odds" not in safe_query, (viewer, oracle, "protected oracle criteria survived redirect")
                    sort = page_defaults["sort"]
                    direction = safe_query.get("dir", [generated_data["defaultSortDirection"][sort["by"]]])
                    assert (safe_query.get("when") == [page_defaults["dates"]["kind"]]
                        and safe_query.get("sort") == [sort["by"]] and direction == [sort["direction"]]), (
                            viewer, oracle, "safe redirect retains public page defaults")
                    checks += 2
                slips = request(server.origin, builder_path, headers=headers)
                assert slips.status == 200 and not re.search(SENTINELS, slips.text)
                builders = document(slips.text).root.nodes(attr="data-slip-builder-page")
                builder, = [node for node in builders if node.attrs.get("aria-busy") == "false"]
                actions = builder.nodes(attr="data-criteria-actions")
                label = "Unlock slip builder"
                assert len(actions) == 1, (viewer, "one Slip Builder action group")
                links = builder.nodes("a", "data-slip-access-action")
                assert len(links) == 1, (viewer, "one Slip Builder toolbar access action")
                assert not builder.nodes(attr="data-user-panel"), (viewer, "no added access section below filters")
                for link in links:
                    labels = {node.attrs["data-action-label"]: node.text.strip() for node in link.nodes(attr="data-action-label")}
                    assert labels == {"mobile": label, "desktop": label}, (viewer, "responsive Slip Builder access labels")
                    destination = urlsplit(link.attrs["href"])
                    assert destination.path == ("/en/subscribe" if signed_in else "/en/account"), (viewer, "Slip Builder access destination")
                    assert parse_qs(destination.query).get("return") == ["/en/builder"], (viewer, "Slip Builder return destination")
                    assert parse_qs(destination.query).get("checkout") == ["1"], (viewer, "Slip Builder opens checkout")
                    if not signed_in:
                        assert parse_qs(destination.query).get("view") == ["login"], (viewer, "Slip Builder guests open login")
                checks += 1
            else:
                slips = request(server.origin, builder_path, headers=headers)
                assert slips.status == 200 and 'data-slip-state="generated"' in slips.text and "SENTINEL-BUILDER-RESULT" in slips.text, viewer
                assert document(slips.text).root.nodes("button", "data-slip-access-action")
                checks += 1
            flight_build = request(server.origin, builder_path + "&_rsc", headers={**headers, "RSC": "1"})
            assert flight_build.status == 200 and ("SENTINEL-BUILDER-RESULT" in flight_build.text) == full, viewer
            checks += 1
            for path, extra in [("/en/slips", {}), ("/en/slips?_rsc", {"RSC": "1"}), ("/api/best-slips", {})]:
                response = request(server.origin, path, headers={**headers, **extra})
                assert response.status == 200, (viewer, path, response.status)
                assert "no-store" in response.headers.get("Cache-Control", ""), path
                if not full:
                    assert not re.search(UNFINISHED_SLIP_VALUES, response.text), (viewer, path, "unfinished Best Slips facts leaked")
                if extra and full:
                    assert all(value in response.text for value in ["totalOdds", "10.98", "estimatedProbability", "0.3456", "averageProbability", "0.66"]), (viewer, "public aggregate facts survive flight transport")
                if path == "/api/best-slips":
                    rows = json.loads(response.text)["slips"]
                    assert len(rows) == 1
                    if not full:
                        assert "slip" not in rows[0] and len(rows[0]["preview"]) == 2
                        assert all(leg["pick"] is None for leg in rows[0]["preview"])
                    if full:
                        view = rows[0]
                        assert set(view) == PUBLIC_SLIP_FIELDS
                        assert view["estimatedProbability"] == 0.3456 and view["averageProbability"] == 0.66
                        assert view["matchCount"] == 2 and view["totalOdds"] == "10.98" and view["completed"] is False
                elif not extra:
                    assert "Best Slips" in response.text and 'href="/en/matches"' in response.text
                    assert ('data-slip-selection=' in response.text) == full
                    markup = document(response.text).root
                    toggles = markup.nodes("summary", "data-slip-toggle")
                    if full:
                        assert len(toggles) == 1 and "10.98" in toggles[0].text and "66.0%" in toggles[0].text, (viewer, "user original header")
                        assert "Win probability" not in toggles[0].text and "34.6%" not in toggles[0].text
                        assert not any(toggles[0].nodes(tag) for tag in ["a", "button"]), (viewer, "whole header remains a toggle")
                        assert '61.7%' in response.text and '70.3%' in response.text, (viewer, "entitled original match probabilities")
                    else:
                        assert not toggles and markup.nodes(attr="data-locked-slip"), (viewer, "single whole-slip access target")
                        slip_headers = markup.nodes("header", "data-slip-summary")
                        assert len(slip_headers) == 1 and "10.98" in slip_headers[0].text and "66.0%" in slip_headers[0].text
                        previews = markup.nodes("article", "data-fixture-id")
                        assert len(previews) == 2, (viewer, "only projected public fixture facts appear in locked previews")
                        for preview in previews:
                            team_buttons = preview.nodes("button", "data-team-copy")
                            assert len(team_buttons) == 2 and all(button.attrs.get("aria-label", "").startswith("Copy ") for button in team_buttons), (viewer, "both visible team names can be copied")
                            match_buttons = preview.nodes("button", "data-match-copy")
                            assert len(match_buttons) == 1 and match_buttons[0].attrs.get("aria-label") == "Copy match", (viewer, "the public fixture can be copied")
                        slip_actions = markup.nodes("a", "data-unlock-button")
                        assert len(slip_actions) == 3 and all(action.text.strip() == unlock_slip for action in slip_actions)
                        assert not any(action.nodes("button") for action in slip_actions), (viewer, "copying is independent of the access links")
                        destinations = [parse_qs(urlsplit(action.attrs["href"]).query) for action in slip_actions]
                        assert len({tuple(query["return"]) for query in destinations}) == 1
                        assert all(urlsplit(query["return"][0]).path == "/en/slips" and query.get("checkout") == ["1"] for query in destinations)
                        assert not markup.nodes(attr="data-user-panel")
                        assert not markup.nodes(attr="data-best-slips-access"), (viewer, "no duplicate mobile access panel beneath filters")
                checks += 1
            for path in ["/completed-slips", "/completed-slips?_rsc", "/api/completed-best-slips"]:
                response = request(server.origin, path, headers={**headers, **({"RSC": "1"} if "_rsc" in path else {})})
                assert response.status == 200, (viewer, path, response.status)
                assert "0.6173" in response.text or "61.7%" in response.text, (viewer, "completed slips remain public")
                if path.startswith("/api/"):
                    value = json.loads(response.text)
                    assert len(value["slips"]) == 1 and value["slips"][0]["completed"] is True
                    assert value["statistics"]["total"] == 1 and value["statistics"]["won"] == 1
                checks += 1
            print(f"PASS {viewer}: raw HTML, flight, APIs and access rules ({checks} checks).", flush=True)
            return checks
        with ThreadPoolExecutor(max_workers=4) as pool:
            checks = sum(pool.map(verify_viewer, VIEWERS))
        for viewer in ["anonymous", "expired"]:
            for extra in [{}, {"RSC": "1"}]:
                path = f"/refresh-access/{viewer}" + ("?_rsc" if extra else "")
                response = request(server.origin, path, headers=extra)
                assert response.status == 200 and not re.search(UNFINISHED_SLIP_VALUES, response.text), (viewer, "fresh access removes original entitled predictions")
                assert "no-store" in response.headers.get("Cache-Control", ""), path
                if not extra:
                    markup = document(response.text).root
                    assert markup.nodes(attr="data-locked-slip") and len(markup.nodes("a", "data-unlock-button")) == 3
                    assert not markup.nodes(attr="data-best-slips-access"), "Fresh access relies on the shared confirmed-session header banner"
                checks += 1
            print(f"PASS fresh access during read: {viewer} sees safe previews without unfinished predictions.", flush=True)
        checks += verify_private_routes(server.origin)
        checks += verify_checkout_entry(server.origin)
        print(f"PASS {checks} raw HTML/RSC/API, history, insights, oracle, slips and private-route checks across {len(VIEWERS)} viewer states.", flush=True)
        if args.serve: server.serve()


if __name__ == "__main__":
    main_guard(main)
