"""Serve real Builder, account and configuration services with isolated synthetic account storage."""
import json
from urllib.parse import urlencode
from lib.rendering import Server, build_fixture, create_fixture, local_origin, match, parse_args, request, visible_html
from lib.runtime import main_guard


def verify(origin):
    headers = {"Cookie": "goal-hint-member=" + "a" * 43, "Sec-Fetch-Site": "same-origin"}
    guest_builder = request(origin, "/en/builder")
    assert guest_builder.status == 200
    guest_html = visible_html(guest_builder.text)
    assert "data-saved-filter-select" not in guest_html and "data-saved-filters-trigger" not in guest_html
    assert 'data-criteria-trigger="advanced"' in guest_html and 'data-slip-state="idle"' in guest_html
    builder = request(origin, "/en/builder", headers=headers)
    assert builder.status == 200
    html = visible_html(builder.text)
    filters = match(r'<dialog\b[^>]*data-slip-criteria-group="advanced"[^>]*>[\s\S]*?</dialog>', html).group()
    row = match(r'<div\b[^>]*data-saved-filters-row="[^"]*"[^>]*>[\s\S]*?<button\b[^>]*data-saved-filters-trigger="[^"]*"[^>]*>[\s\S]*?</button>', filters).group()
    match(r'<button\b[^>]*data-saved-filter-select="[^"]*"[^>]*role="combobox"[^>]*>[\s\S]*?Custom Filters', row)
    assert html.count("data-saved-filters-trigger") == 1 and ">Manage Custom Filters</button>" in row, "Management is beside the Custom Filters dropdown."
    assert "data-saved-slip-configurations" not in builder.text, "Preset management stays in its closed dialog."
    assert 'data-slip-state="idle"' in builder.text, "A fresh builder must not generate slips."
    account = request(origin, "/en/account", headers=headers)
    assert account.status == 200 and "data-saved-slip-configurations" not in account.text
    assert 'id="saved-slip-configurations"' not in account.text, "Management belongs only in Slip Builder."
    collection = request(origin, "/api/account/slip-configurations", headers=headers)
    assert collection.status == 200 and len(json.loads(collection.text)["configurations"]) <= 10
    assert request(origin, "/api/account/slip-configurations", headers={"Sec-Fetch-Site": "same-origin"}).status == 403
    for family, outcome, label in [
        ("total-goals", "under-3.5", "Match goals: Under 3.5"),
        ("team-goals", "home-under-2.5", "Home team goals: Under 2.5"),
        ("team-goals", "away-under-2.5", "Away team goals: Under 2.5"),
    ]:
        query = urlencode({"build": "1", "markets": family, f"picks.{family}": outcome,
            "totalMin": "1.01", "totalMax": "", "teamsMin": 1, "teamsMax": 1, "probMin": 75})
        result = request(origin, f"/en/builder?{query}", headers=headers)
        assert result.status == 200 and 'data-slip-state="generated"' in result.text, f"{family} {outcome} must generate a slip"
        assert f'title="{label} · Published:' in visible_html(result.text), f"The generated leg must show {label}"
    automatic = {"build": "1", "markets": "team-goals", "totalMin": "1.01", "totalMax": "",
        "teamsMin": 1, "teamsMax": 1, "probMin": 75, "reuse": 1, "slips": 3}
    generated = request(origin, f"/en/builder?{urlencode(automatic)}", headers=headers)
    assert generated.status == 200 and 'data-slip-state="generated"' in generated.text
    for choice in ["Home team goals: Under 2.5", "Home team goals: Under 3.5", "Away team goals: Under 2.5"]:
        assert f'title="{choice} · Published:' in visible_html(generated.text), choice
    exact = {**automatic, "totalMin": "1.51", "totalMax": "1.51", "oddsMax": "1.51"}
    result = request(origin, f"/en/builder?{urlencode(exact)}", headers=headers)
    assert result.status == 200 and 'data-slip-state="generated"' in result.text
    html = visible_html(result.text)
    assert 'title="Away team goals: Under 2.5 · Published:' in html
    assert 'title="Home team goals:' not in html
    for filters, state in [
        ({"picks.team-goals": "home-under-2.5"}, "no-combinations"),
        ({"picks.team-goals": "away-under-2.5", "oddsMin": "1.52", "oddsMax": ""}, "no-qualifying"),
    ]:
        query = urlencode({**exact, **filters})
        result = request(origin, f"/en/builder?{query}", headers=headers)
        assert result.status == 200 and f'data-slip-state="{state}"' in result.text, (filters, state)
    print("Builder and account rendering, private presets and goal-market generation checks passed.", flush=True)


def main():
    args = parse_args("saved Slip Builder configurations", ("--origin",))
    if args.origin:
        verify(local_origin(args.origin))
        return
    directory = create_fixture("slip-configurations")
    # Production source is checked by npm run typecheck. Avoid a second full-source
    # typecheck inside the small browser fixture on memory-constrained hosts.
    config = directory / "next.config.mjs"
    config.write_text(config.read_text().replace("agentRules: false,", "agentRules: false, typescript: { ignoreBuildErrors: true },"))
    build_fixture(directory, timeout=300)
    with Server(directory, ready="/en/builder") as server:
        verify(server.origin)
        if args.serve:
            server.serve()
        else:
            print("Saved configuration acceptance fixture built and served successfully.")


if __name__ == "__main__":
    main_guard(main, "Saved configuration acceptance failed.")
