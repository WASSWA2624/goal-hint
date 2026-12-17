"""Build the real slip UI against isolated synthetic stored records and verify anonymous SSR markup."""
from html.parser import HTMLParser
from decimal import Decimal
from pathlib import Path
import re
from urllib.parse import parse_qs, urlencode, urlsplit

from lib.rendering import Server, build_fixture, create_fixture, parse_args, request, visible_html
from lib.runtime import ROOT, main_guard


class Element:
    def __init__(self, tag="document", attrs=()):
        self.tag, self.attrs, self.children = tag, dict(attrs), []

    def nodes(self, tag=None, attr=None):
        found = []
        for child in self.children:
            if isinstance(child, Element):
                if (tag is None or child.tag == tag) and (attr is None or attr in child.attrs):
                    found.append(child)
                found.extend(child.nodes(tag, attr))
        return found

    @property
    def text(self):
        return "".join(child.text if isinstance(child, Element) else child for child in self.children)


class Document(HTMLParser):
    void = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}

    def __init__(self, markup):
        super().__init__(convert_charrefs=True)
        self.root = Element()
        self.stack = [self.root]
        self.feed(visible_html(markup))

    def handle_starttag(self, tag, attrs):
        element = Element(tag, attrs)
        self.stack[-1].children.append(element)
        if tag not in self.void:
            self.stack.append(element)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Element(tag, attrs))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, text):
        self.stack[-1].children.append(text)


def verify_mobile_header(header, path, selection_count=None, distinguish_average=False):
    """The shared mobile header retains each fact and the mean's full meaning."""
    assert "data-mobile-slip-header" in header.attrs and "data-header-summary" in header.attrs, f"{path}: shared mobile slip header"
    identity = header.nodes("h3", "data-header-identity")
    assert len(identity) == 1, f"{path}: one slip identity heading"
    numbers = identity[0].nodes(attr="data-header-number")
    assert len(numbers) == 1 and re.fullmatch(r"\d+", numbers[0].text), f"{path}: visible slip identity contains only its number"
    assert numbers[0].attrs.get("aria-hidden") == "true", f"{path}: visible number does not duplicate the accessible title"
    accessible_title = f"Slip {numbers[0].text}"
    titles = [node for node in identity[0].nodes() if node.text == accessible_title and node.attrs.get("aria-hidden") != "true"]
    assert len(titles) == 1 and "hidden" not in titles[0].attrs, f"{path}: full Slip N title remains available to assistive technology"
    metrics = header.nodes(attr="data-header-field")
    fields = {node.attrs["data-header-field"]: node for node in metrics}
    assert len(metrics) == 3 and set(fields) == {"odds", "probability", "count"}, f"{path}: distinct odds, probability and match count"
    assert all(len(field.nodes("strong")) == 1 for field in metrics), f"{path}: one original value per header metric"
    assert [node.attrs["data-header-field"] for node in metrics] == ["odds", "probability", "count"], f"{path}: header facts retain their compact reading order"
    assert [node.text for node in fields["odds"].nodes(attr="data-header-label")] == ["Total odds"], f"{path}: aggregate odds have their full label"
    expected_probability = "Avg. pick prob." if distinguish_average else "Probability"
    expected_compact = "Avg. pick" if distinguish_average else "Prob."
    assert [node.text for node in fields["probability"].nodes(attr="data-label-full")] == [expected_probability], f"{path}: full probability label retains its meaning"
    assert [node.text for node in fields["probability"].nodes(attr="data-label-compact")] == [expected_compact], f"{path}: narrow headers retain a clear probability abbreviation"
    assert [node.text for node in fields["count"].nodes(attr="data-header-label")] == ["Matches"], f"{path}: match count uses the requested Matches label"
    if selection_count is not None:
        assert fields["count"].nodes("strong")[0].text == str(selection_count), f"{path}: original match count remains visible"
    statuses = header.nodes(attr="data-header-status")
    status_labels = {"pending": "Pending", "not-started": "Not started", "in-progress": "In progress",
        "won": "Won", "lost": "Lost", "void": "Void", "cancelled": "Cancelled"}
    assert len(statuses) == 1, f"{path}: one distinct status column"
    captions = statuses[0].nodes(attr="data-header-label")
    assert len(captions) == 1 and captions[0].text == "Status" and captions[0].attrs.get("aria-hidden") == "true", f"{path}: status retains its caption without duplicating the accessible badge label"
    outcomes = statuses[0].nodes(attr="data-status-full")
    status = header.attrs.get("data-header-status-value", header.attrs.get("data-header-outcome"))
    assert len(outcomes) == 1 and outcomes[0].text == status_labels.get(status), f"{path}: full status word agrees with the original observed progress or outcome"
    descriptions = [node for node in header.nodes() if node.attrs.get("id") == header.attrs.get("aria-describedby")]
    assert len(descriptions) == 1 and "hidden" in descriptions[0].attrs, f"{path}: header retains its accessible probability description"
    assert "mean of the selected predictions" in descriptions[0].text and "not the chance that every selection wins" in descriptions[0].text, f"{path}: probability remains explicitly the mean rather than joint winning probability"
    assert "Win probability" not in header.text and "Combined" not in header.text, f"{path}: header never presents a whole-slip win estimate"
    return fields


def verify_clean_ledger_selection(card, path):
    """A compact selection shares the fixture layout and keeps its original betting facts."""
    assert card.tag == "div" and card.attrs.get("role") == "group", f"{path}: selection has independent interactive controls"
    assert "data-mobile-match-card" in card.attrs, f"{path}: shared mobile fixture layout"
    meta = card.nodes(attr="data-ledger-meta")
    teams = card.nodes("h4", "data-teams")
    facts = card.nodes(attr="data-ledger-facts")
    status = card.nodes(attr="data-stack-result")
    assert len(meta) == len(teams) == len(facts) == len(status) == 1, f"{path}: one header, matchup, prediction and status region"
    assert len(status[0].nodes(attr="data-match-status")) == 1, f"{path}: the shared header status retains its match status"
    descendants = card.nodes()
    assert descendants.index(meta[0]) < descendants.index(teams[0]) < descendants.index(facts[0]), f"{path}: metadata precedes teams and prediction facts"
    kickoff = meta[0].nodes("time", "data-kickoff")
    competition = meta[0].nodes(attr="data-competition")
    country = meta[0].nodes(attr="data-country")
    assert len(kickoff) == len(competition) == len(country) == 1, f"{path}: metadata retains date/time, country and league"
    metadata = meta[0].nodes()
    assert metadata.index(kickoff[0]) < metadata.index(country[0]) < metadata.index(competition[0]), f"{path}: date/time lead the country and league"
    separators = meta[0].nodes(attr="data-competition-separator")
    assert len(separators) == 1 and separators[0].text == "-" and separators[0].attrs.get("aria-hidden") == "true", f"{path}: decorative country and league hyphen"
    assert metadata.index(country[0]) < metadata.index(separators[0]) < metadata.index(competition[0]), f"{path}: hyphen separates country and league"
    assert re.search(r"\b[A-Z][a-z]{2}, \d{1,2}-[A-Z][a-z]{2}-\d{4}\s*\d{2}:\d{2}\s+EAT\b", kickoff[0].text), f"{path}: compact weekday, date with year and 24-hour time with zone"
    assert kickoff[0].attrs.get("datetime", "").endswith("Z"), f"{path}: kickoff retains its machine-readable UTC instant"
    assert "EAT" in kickoff[0].text + kickoff[0].attrs.get("title", ""), f"{path}: kickoff identifies the reporting timezone"
    sides = teams[0].nodes(attr="data-team-side")
    assert [side.attrs["data-team-side"] for side in sides] == ["home", "away"], f"{path}: home precedes away"
    assert len(card.nodes("button", "data-team-copy")) == 2, f"{path}: two team copy actions"
    for side in sides:
        logo = side.nodes(attr="data-team-logo")
        name = side.nodes(attr="data-team-name")
        children = side.nodes()
        assert len(logo) == len(name) == 1 and children.index(logo[0]) < children.index(name[0]), f"{path}: each team logo precedes its name"
        team_copy, = side.nodes("button", "data-team-copy")
        assert children.index(name[0]) + 1 == children.index(team_copy), f"{path}: team copy follows its name"
        assert team_copy.attrs.get("type") == "button" and team_copy.attrs.get("aria-label") == f"Copy {name[0].text}", f"{path}: copy action is named for the complete team"
    match_copy, = card.nodes("button", "data-match-copy")
    assert match_copy in competition[0].nodes("button"), f"{path}: match copy is beside the league"
    assert match_copy.attrs.get("type") == "button" and match_copy.attrs.get("aria-label") == "Copy match", f"{path}: named fixture copy action"
    analysis, = card.nodes("a", "data-match-analysis-link")
    assert analysis in card.children and not analysis.nodes("button"), f"{path}: native match link sits outside the copy controls"
    assert urlsplit(analysis.attrs["href"]).path.startswith("/en/matches/") and analysis.attrs.get("aria-label"), f"{path}: accessible canonical analysis destination"
    assert facts[0].attrs["id"] in analysis.attrs["aria-describedby"].split(), f"{path}: analysis link describes the original selection"
    home_score = teams[0].nodes(attr="data-score-home")
    away_score = teams[0].nodes(attr="data-score-away")
    assert len(home_score) == len(away_score) <= 1, f"{path}: available scores are distinct home and away figures"
    fields = [facts[0].nodes(attr=attribute) for attribute in ("data-market-label", "data-pick-label", "data-leg-probability", "data-leg-odds")]
    assert all(len(field) == 1 for field in fields), f"{path}: market, prediction, odds and probability are distinct"
    facts_order = facts[0].nodes()
    positions = [facts_order.index(field[0]) for field in fields]
    assert positions == sorted(positions), f"{path}: prediction facts preserve the requested reading order"
    source = facts[0].nodes(attr="data-forecast-source")
    assert not source or len(source) == 1 and positions[0] < facts_order.index(source[0]) < positions[1], f"{path}: available method follows the market"


def selection_probability(card):
    values = card.nodes(attr="data-pick-probability")
    assert len(values) == 1 and isinstance(values[0].children[0], str), "One bracketed probability before any confidence"
    bracketed = values[0].children[0].strip()
    assert re.fullmatch(r"\(\d+(?:\.\d+)?%\)", bracketed), "Probability retains percentages and precision"
    return bracketed[1:-1]


def verify_expanded_disclosure(disclosure, path):
    assert "open" in disclosure.attrs, f"{path}: slip starts expanded before hydration"
    toggles = disclosure.nodes("summary")
    assert len(toggles) == 1 and "data-slip-toggle" in toggles[0].attrs, f"{path}: one native summary toggles the entire header"
    toggle = toggles[0]
    children = [child for child in disclosure.children if isinstance(child, Element)]
    assert children and children[0] is toggle, f"{path}: the header is the disclosure's first direct child"
    assert not any(toggle.nodes(tag) for tag in ["a", "button", "input"]), f"{path}: header has no competing interactive descendants"
    assert not any(toggle.nodes(tag) for tag in ["dl", "div", "fieldset"]), f"{path}: native summary contains valid phrasing and heading content"
    contents = disclosure.nodes(attr="data-slip-content")
    assert len(contents) == 1 and contents[0] in children, f"{path}: header owns one direct expandable content region"
    return toggle, contents[0]


SCENARIOS = {
    "generated": ("generated", 3), "idle": ("idle", 0), "no-qualifying": ("no-qualifying", 0),
    "no-combinations": ("no-combinations", 0), "odds-unavailable": ("odds-unavailable", 0),
    "partial-server-order": ("generated", 2),
    "model-unavailable": ("model-unavailable", 0), "joint-generated": ("generated", 3),
    "data-unavailable": ("data-unavailable", 0), "rate-limited": ("rate-limited", 0),
    "limited": ("generated", 3), "long-names": ("generated", 3),
    "manual-home-win": ("generated", 1),
}

CRITERIA_GROUP_FIELDS = {
    "limits": ["oddsMin", "oddsMax", "probMin", "probMax"],
    "kickoff": ["dateFrom", "dateTo", "timeFrom", "timeTo"],
    "markets": [],
}

NUMERIC_RANGE_DEFAULTS = {
    "totalMin": "5.00", "totalMax": "10.00", "teamsMin": "1", "teamsMax": "",
    "oddsMin": "1.01", "oddsMax": "", "probMin": "75", "probMax": "100",
}

APPLIED_CRITERIA_LABELS = ["Total slips", "Total odds per slip", "Matches per slip", "Individual odds", "Pick probability (%)", "Match reuse", "Kickoff window", "Markets"]

BUILDER_ICONS = {
    "markets": "M4 20V4M4 20h16M9 16v-5M14 16V8M19 16v-3",
    "filters": "M4 7h4M12 7h8M4 17h8M16 17h4M8 4v6M16 14v6",
    "manage-filters": "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-8 8l-7 7a2.1 2.1 0 0 1-3-3l7-7a6 6 0 0 1 8-8l-3.8 3.8Z",
    "reset": "M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5",
    "build": "M5 3h14v18H5zM8 8h.01M11 8h5M8 12h.01M11 12h5M8 16h.01M11 16h5",
    "locked": "M8 11V7a4 4 0 0 1 8 0v4",
}


def has_builder_icon(control, name):
    return any(svg.attrs.get("aria-hidden") == "true"
               and any(path.attrs.get("d") == BUILDER_ICONS[name] for path in svg.nodes("path"))
               for svg in control.nodes("svg"))


def applied_criteria(toolbar, path):
    summary, = toolbar.nodes("dl", "data-slip-criteria-summary")
    groups = [child for child in summary.children if isinstance(child, Element)]
    values = {}
    for group in groups:
        label, = group.nodes("dt")
        value, = group.nodes("dd")
        assert label.text.strip() not in values and value.text.strip(), f"{path}: every applied setting has one visible label and value"
        values[label.text.strip()] = value.text.strip()
    assert [label for label in values if label != "Combined probability %"] == APPLIED_CRITERIA_LABELS, f"{path}: summary shows the applied criteria"
    assert not any(summary.nodes(tag) for tag in ("input", "select", "textarea", "button", "a")), f"{path}: applied criteria summary is read-only"
    actions, = toolbar.nodes(attr="data-slip-builder-options")
    nodes = toolbar.nodes()
    assert nodes.index(summary) < nodes.index(actions), f"{path}: applied criteria appear above Filters and Build or Unlock"
    return values


def criteria_groups(document, path, error_group=None):
    dialogs = document.nodes("dialog", "data-slip-criteria-group")
    assert [dialog.attrs["data-slip-criteria-group"] for dialog in dialogs] == ["advanced", "markets"], f"{path}: two native dialogs for Filters and Markets"
    advanced, markets = dialogs
    for dialog, title, apply_label in [(advanced, "Filters", "Apply Filters"), (markets, "Markets", "Apply")]:
        assert "open" in dialog.attrs and dialog.attrs.get("data-enhanced") == "false", f"{path}: {title} fields stay available inline before hydration"
        header, = [child for child in dialog.children if isinstance(child, Element) and child.tag == "header"]
        heading, = header.nodes("h2")
        assert heading.attrs.get("id") == dialog.attrs.get("aria-labelledby") and heading.text.strip() == title, f"{path}: accessible {title} title"
        assert has_builder_icon(heading, title.lower()), f"{path}: {title} title has its shared icon"
        assert any(button.attrs.get("aria-label", "").startswith("Close") for button in header.nodes("button")), f"{path}: {title} has a named close action"
        footer, = [child for child in dialog.children if isinstance(child, Element) and child.tag == "footer"]
        actions = {button.text.strip(): button for button in footer.nodes("button") if button.attrs.get("type") == "button"}
        assert apply_label in actions, f"{path}: {title} applies without submitting a build"
        if dialog is advanced:
            assert "Reset Filters" in actions and has_builder_icon(actions["Reset Filters"], "reset"), f"{path}: Filters uses the shared reset action"
        else:
            assert "Cancel" in actions, f"{path}: Markets has a draft cancel action"
    by_name = {group.attrs["data-criteria-field"]: group for group in document.nodes(attr="data-criteria-field") if group.attrs["data-criteria-field"] in CRITERIA_GROUP_FIELDS}
    assert list(by_name) == list(CRITERIA_GROUP_FIELDS), f"{path}: limits, kickoff and markets appear in order"
    assert by_name["markets"] in markets.nodes(), f"{path}: market choices have their own dialog"
    assert all(by_name[name] in advanced.nodes() and by_name[name] not in markets.nodes() for name in ("limits", "kickoff")), f"{path}: ranges belong to Filters"
    date_headings = [child for child in by_name["kickoff"].children if isinstance(child, Element) and child.tag == "legend"]
    assert len(date_headings) == 1 and date_headings[0].text.strip() == "Date and time window", f"{path}: Date and time window groups both endpoints"
    kickoff_note, = by_name["kickoff"].nodes(attr="data-builder-kickoff-window-note")
    assert "closer kickoffs when slips are equally strong" in kickoff_note.text and "window that crosses midnight" in kickoff_note.text
    assert by_name["kickoff"].attrs["aria-describedby"] == kickoff_note.attrs["id"], f"{path}: kickoff fields describe the window and preference"
    expected_families = {"match-result": "Match result", "double-chance": "Double chance",
                         "total-goals": "Match goals", "both-teams-to-score": "Both teams to score", "team-goals": "Team goals",
                         "result-total-2.5": "Full time · Result and total goals 2.5"}
    families = by_name["markets"].nodes("fieldset", "data-market-family")
    assert [group.attrs["data-market-family"] for group in families] == list(expected_families), f"{path}: separate groups cover every supported market family"
    for group in families:
        family = group.attrs["data-market-family"]
        heading, = [child for child in group.children if isinstance(child, Element) and child.tag == "h3"]
        heading_id = heading.attrs.get("id")
        assert heading_id and group.attrs.get("aria-labelledby") == heading_id and heading.text.strip() == expected_families[family], f"{path}: {family} has an accessible group heading"
        toggle, = [node for node in heading.nodes("label") if any(control.attrs.get("name") == "markets" and
                   control.attrs.get("value") == family for control in node.nodes("input"))]
        assert toggle.text.strip() == expected_families[family], f"{path}: the heading controls its market family"
        choices = [node for node in group.nodes("input") if (node.attrs.get("name") or "").startswith("picks.")]
        assert choices and {node.attrs.get("name") for node in choices} == {f"picks.{family}"}, f"{path}: {family} offers its own outcomes"
        if family in {"total-goals", "team-goals"}:
            prefixes = ("",) if family == "total-goals" else ("home-", "away-")
            expected = [[f"{prefix}{direction}-{line}.5" for direction in ("over", "under")]
                        for prefix in prefixes for line in range(7)]
            pairs = [[control.attrs["value"] for control in row.nodes("input")]
                     for row in group.nodes("div") if len(row.nodes("input")) == 2]
            assert pairs == expected, f"{path}: {family} pairs Over and Under in ascending line order"
    toolbars = document.nodes(attr="data-slip-builder-toolbar")
    assert len(toolbars) == 1, f"{path}: one shared compact settings toolbar"
    toolbar = toolbars[0]
    applied_criteria(toolbar, path)
    filter_trigger, = [node for node in toolbar.nodes("button", "data-criteria-trigger") if node.attrs["data-criteria-trigger"] == "advanced"]
    market_trigger, = [node for node in advanced.nodes("button", "data-criteria-trigger") if node.attrs["data-criteria-trigger"] == "markets"]
    build_action, = toolbar.nodes(attr="data-slip-access-action")
    dialog_contents = set(advanced.nodes()) | set(markets.nodes())
    assert [node for node in toolbar.nodes() if node.tag in {"button", "a"} and node not in dialog_contents] == [filter_trigger, build_action], f"{path}: the toolbar offers Filters and Build or Unlock"
    for trigger, dialog, label in [(filter_trigger, advanced, "Filters"), (market_trigger, markets, "Markets")]:
        assert trigger.attrs.get("aria-controls") == dialog.attrs.get("id"), f"{path}: {trigger.text.strip()} opens its own dialog"
        assert trigger.attrs.get("type") == "button" and trigger.attrs.get("aria-haspopup") == "dialog", f"{path}: optional criteria open without submitting"
        assert trigger.text.strip().startswith(label) and has_builder_icon(trigger, label.lower()), f"{path}: {label} retains its label and icon"
        assert not trigger.nodes(attr="data-dialog-arrow"), f"{path}: {label} opens a dialog directly"
    summary_id = market_trigger.attrs.get("aria-describedby")
    assert summary_id and any(node.attrs.get("id") == summary_id and node.text.strip() for node in advanced.nodes()), f"{path}: Markets has a visible selection summary after hydration"
    manage_filters = document.nodes("button", "data-saved-filters-trigger")
    saved_filter_selects = document.nodes("button", "data-saved-filter-select")
    assert len(manage_filters) == len(saved_filter_selects) <= 1, f"{path}: a single Custom Filters dropdown and management action"
    body, = [child for child in advanced.children if isinstance(child, Element) and child.tag == "div"]
    content, = [child for child in body.children if isinstance(child, Element) and child.tag == "div"]
    sections = [section for section in content.children if isinstance(section, Element) and "data-filter-section" in section.attrs]
    assert len(sections) == 5 + bool(manage_filters), f"{path}: Filters separates targets, limits, dates, reuse and Markets"
    assert sections[0].nodes("button", "data-saved-filters-trigger") == manage_filters and sections[0].nodes("button", "data-saved-filter-select") == saved_filter_selects, f"{path}: Custom Filters leads the Filters sections when available"
    if manage_filters:
        row, = sections[0].nodes(attr="data-saved-filters-row")
        assert "data-analytics-ignore" in row.attrs, f"{path}: private preset names stay out of click analytics"
        assert row.nodes("button") == saved_filter_selects + manage_filters, f"{path}: Manage Custom Filters immediately follows the Custom Filters dropdown"
        assert manage_filters[0].text.strip() == "Manage Custom Filters" and has_builder_icon(manage_filters[0], "manage-filters"), f"{path}: Manage Custom Filters has its label and icon"
    values = {}
    for name, group in by_name.items():
        inputs = group.nodes("input")
        values[name] = tuple((node.attrs.get("name"), node.attrs.get("value", ""), "checked" in node.attrs) for node in inputs)
        optional_joint = ["totalProbMin", "totalProbMax"] if name == "limits" and any(node.attrs.get("name") == "totalProbMin" for node in inputs) else []
        for field in CRITERIA_GROUP_FIELDS[name] + optional_joint:
            controls = [node for node in inputs if node.attrs.get("name") == field]
            assert len(controls) == 1 and "disabled" not in controls[0].attrs, f"{path}: {name} keeps enabled native {field}"
            assert len([node for node in document.nodes("input") if node.attrs.get("name") == field]) == 1, f"{path}: no duplicated {field}"
        assert all("disabled" not in fieldset.attrs for fieldset in group.nodes("fieldset")), f"{path}: dialog presentation does not disable native submission"
        if name == error_group:
            invalid = [node for node in [group, *group.nodes()] if node.attrs.get("aria-invalid") == "true"]
            assert invalid, f"{path}: {name} exposes the invalid fields or group"
            dialog = markets if name == "markets" else advanced
            alerts = [node for node in dialog.nodes(attr="role") if node.attrs["role"] == "alert"]
            assert alerts, f"{path}: {name} dialog contains the validation message"
            if group in invalid:
                described_by = group.attrs.get("aria-describedby", "").split()
                assert any(alert.attrs.get("id") in described_by for alert in alerts), f"{path}: the invalid group identifies its message"
    targets = [node for node in document.nodes(attr="data-criteria-field") if node.attrs["data-criteria-field"] == "targets"]
    assert len(targets) == 1 and targets[0] in advanced.nodes(), f"{path}: slip targets belong inside Filters"
    for title in ["Total slips", "Total odds", "Matches per slip"]:
        assert any(title in heading.text for heading in advanced.nodes("legend")), f"{path}: {title} keeps its section heading"
    floating_fields = [node for node in advanced.nodes(attr="data-slip-floating-field") if node.attrs["data-slip-floating-field"] == "true"]
    numeric_inputs = advanced.nodes("input", "data-slip-numeric-field")
    for control in numeric_inputs:
        name = control.attrs["data-slip-numeric-field"]
        if name == "slips":
            continue
        containers = [node for node in floating_fields if control in node.nodes("input")]
        assert len(containers) == 1, f"{path}: {name} uses one reusable floating-label field"
        labels = containers[0].nodes("label")
        assert len(labels) == 1 and labels[0].attrs.get("for") == control.attrs.get("id"), f"{path}: {name} retains its associated accessible floating label"
        assert labels[0].text.strip() == ("Min" if name.endswith("Min") else "Max"), f"{path}: {name} keeps a visible range-bound label"
    builder_form, = [form for form in toolbar.nodes("form") if advanced in form.nodes("dialog")]
    reset_links = [node for node in advanced.nodes("a") if node.text.strip() == "Reset Filters"]
    assert len(reset_links) == 1 and reset_links[0].attrs.get("href") == builder_form.attrs.get("action"), f"{path}: native Reset stays inside Filters"
    target_controls = []
    for name in ["slips", "totalMin", "totalMax", "teamsMin", "teamsMax"]:
        controls = [node for node in document.nodes("input") if node.attrs.get("name") == name]
        assert len(controls) == 1 and "disabled" not in controls[0].attrs, f"{path}: one enabled essential target {name}"
        assert controls[0] in advanced.nodes("input") and controls[0] in builder_form.nodes("input"), f"{path}: {name} is editable inside Filters and belongs to the native form"
        target_controls.append(controls[0])
    if error_group == "targets":
        assert any(node.attrs.get("aria-invalid") == "true" for node in target_controls), f"{path}: invalid targets retain native validation state"
        target_section, = [section for section in sections if targets[0] in section.nodes()]
        assert any(node.attrs.get("role") == "alert" for node in target_section.nodes(attr="role")), f"{path}: target errors appear within their Filters section"
    inputs = document.nodes("input")
    reuse = [node for node in inputs if node.attrs.get("name") == "reuse"]
    choices = [node for node in by_name["markets"].nodes("input")
               if node.attrs.get("name") == "markets" or (node.attrs.get("name") or "").startswith("picks.")]
    assert len(reuse) == 2 and all(node in advanced.nodes() for node in reuse), f"{path}: hidden reuse value and checkbox belong to Filters"
    assert choices and max(inputs.index(node) for node in reuse) < min(inputs.index(node) for node in choices), f"{path}: match reuse precedes Markets in native keyboard order"
    return values


def inspect(origin, path, directory, name, expected_state, expected_slips, selections_per_slip=2, error_group=None):
    response = request(origin, path)
    assert response.status == 200, f"{path}: status {response.status}"
    assert response.headers.get("set-cookie") is None, f"{path}: no visitor cookie"
    (directory / f"{name}.html").write_text(response.text, encoding="utf-8")
    document = Document(response.text).root
    assert len(document.nodes("h1")) == 1, f"{path}: one page heading"
    assert len(document.nodes("main")) == 1, f"{path}: one main landmark"
    assert not document.nodes(attr="data-performance-summary"), f"{path}: generation has no historical or outcome performance summary"
    assert not document.nodes(attr="data-slip-history"), f"{path}: generation does not render completed saved slips"
    assert not any(node.attrs.get("id") == "completed-slips" for node in document.nodes()), f"{path}: no completed-slips section"
    assert not any(node.text.strip() in {"Save slip for tracking", "Saving…", "Slip saved"} for node in document.nodes("button")), f"{path}: no saving actions, including for signed-in members"
    assert all(node.attrs.get("method", "get").lower() == "get" for node in document.nodes("form")), f"{path}: builder forms are read-only GET requests"
    assert "Saved slip performance" not in document.text and "Completed slips" not in document.text, f"{path}: no saved history content at any viewport"
    criteria_groups(document, path, error_group)
    inputs = document.nodes("input")
    for kind in ["date", "time"]:
        assert len([node for node in inputs if node.attrs.get("type") == kind]) == 2, f"{path}: two {kind} fields"
    for field in ["dateFrom", "dateTo", "timeFrom", "timeTo", "totalMin", "totalMax", "oddsMin", "oddsMax",
                  "probMin", "probMax", "teamsMin", "teamsMax", "slips", "reuse"]:
        assert any(node.attrs.get("name") == field for node in inputs), f"{path}: native GET field {field}"
    assert any(node.attrs.get("name") == "markets" for node in document.nodes()), f"{path}: market criteria"
    for family, count in (("match-result", 3), ("double-chance", 3), ("both-teams-to-score", 2), ("total-goals", 14), ("team-goals", 28)):
        outcomes = [node for node in inputs if node.attrs.get("name") == f"picks.{family}" and node.attrs.get("type") == "checkbox"]
        assert len(outcomes) == count, f"{path}: all {count} named {family} outcome choices"
    forms = document.nodes("form")
    assert any(node.attrs.get("method", "get").lower() == "get" and node.attrs.get("action") == "/en/builder" for node in forms), f"{path}: native GET action"
    links = [node for nav in document.nodes("nav") for node in nav.nodes("a") if node.attrs.get("href") == "/en/builder"]
    assert len(links) >= 2 and all(node.attrs.get("aria-current") == "page" for node in links), f"{path}: Slips navigation"
    assert len([node for node in document.nodes("summary") if "More" in node.text]) >= 2, f"{path}: desktop/mobile overflow menus"
    states = document.nodes(attr="data-slip-state")
    assert len(states) == 1 and states[0].attrs["data-slip-state"] == expected_state, f"{path}: explicit result state"
    slips = document.nodes(attr="data-slip-id")
    assert len(slips) == expected_slips, f"{path}: expected {expected_slips} slips, found {len(slips)}"
    rows = document.nodes("li", "data-slip-selection")
    if expected_slips:
        assert len(rows) == expected_slips * selections_per_slip, f"{path}: one row per selection"
        for slip in slips:
            assert slip.attrs.get("data-compact-slip") == "clean-ledger", f"{path}: chosen Clean ledger design serves generated slips"
            disclosures = slip.nodes("details", "data-slip-disclosure")
            assert len(disclosures) == 1, f"{path}: every generated slip has one native disclosure"
            assert not slip.nodes("header", "data-slip-summary"), f"{path}: no static fallback slip header"
            header, content = verify_expanded_disclosure(disclosures[0], path)
            verify_mobile_header(header, path, selections_per_slip)
            assert content.nodes("li", "data-slip-selection") == slip.nodes("li", "data-slip-selection"), f"{path}: every original selection belongs to the expandable content"
            assert len(content.nodes("li", "data-slip-selection")) == selections_per_slip, f"{path}: expandable content retains every original selection"
            summary = header.text
            assert "%" in summary and re.search(r"\d+\.\d{2}", summary), f"{path}: title odds and average probability"
            assert len(slip.nodes("a", "data-match-analysis-link")) == selections_per_slip, f"{path}: one compact analysis link per original selection"
            assert not slip.nodes("table"), f"{path}: no duplicate selection table"
        for row in rows:
            assert "Synthetic" in row.text and "%" in row.text, f"{path}: real synthetic selection details"
            assert re.search(r"\d+\.\d{2}", row.text), f"{path}: selection price"
            cards = row.nodes("div", "data-fixture-id")
            assert len(cards) == 1 and cards[0].attrs["data-fixture-id"] == row.attrs["data-slip-selection"], f"{path}: compact analysis row retains fixture identity"
            card = cards[0]
            verify_clean_ledger_selection(card, path)
            labels = card.nodes(attr="data-pick-label")
            assert len(labels) == 1 and re.fullmatch(r"1|X|2|1X|X2|12|[OU] \d+(?:\.\d+)?|Yes|No", labels[0].text), f"{path}: one recognized prediction code with its full accessible meaning"
            assert labels[0].attrs.get("title") and labels[0].attrs["title"] != labels[0].text, f"{path}: compact outcomes retain their full meaning"
            prices = card.nodes(attr="data-leg-odds")
            assert len(prices) == 1 and re.fullmatch(r"\d+\.\d{2}", prices[0].nodes("strong")[0].text), f"{path}: original selected price remains visible"
            assert len(card.nodes("h4")) == 1, f"{path}: match heading follows its slip heading"
            assert len(card.nodes(attr="data-home")) == len(card.nodes(attr="data-away")) == 1, f"{path}: both full team names remain available"
            assert card.nodes(attr="data-competition") and card.nodes(attr="data-country") and card.nodes("time", "data-kickoff"), f"{path}: competition, country and kickoff remain visible"
            assert card.nodes(attr="data-market-label"), f"{path}: compact outcome retains its market context"
            if card.attrs.get("data-match-state") == "snapshot":
                assert card.attrs.get("data-status") == "unknown", f"{path}: original snapshots never invent a live or final fixture status"
            else:
                assert card.attrs.get("data-status") == card.attrs.get("data-match-state"), f"{path}: recorded sidecar progress remains coherent with its original selection"
            assert card.attrs["data-outcome"] == "pending" and not card.nodes(attr="data-saved-score"), f"{path}: an original selection without a saved result invents no outcome or score"
        assert "Probability" in document.text, f"{path}: probability is identified correctly"
        assert "not the chance that every selection wins" in document.text, f"{path}: mean is distinguished from joint probability"
    else:
        assert not rows and not document.nodes("tbody"), f"{path}: no invented selections in empty/unavailable states"
        assert "Synthetic Home" not in document.text, f"{path}: no synthetic selections leaked into production-like idle state"
    assert 0 <= response.text.find("data-styled=") < response.text.find("<main"), f"{path}: initial styles before content"
    print(f"PASS slip SSR: {name} ({expected_state}, {expected_slips} slips)", flush=True)
    return document


def native_inputs(document):
    """Successful GET controls, retaining support for explicit form association."""
    form = next(node for node in document.nodes("form") if node.attrs.get("action") == "/en/builder")
    descendants = form.nodes("input")
    form_id = form.attrs.get("id")
    fields = []
    for node in document.nodes("input"):
        if node not in descendants and not (form_id and node.attrs.get("form") == form_id):
            continue
        name = node.attrs.get("name")
        if not name or "disabled" in node.attrs or node.attrs.get("type") in ("button", "submit", "reset"):
            continue
        if node.attrs.get("type") in ("checkbox", "radio") and "checked" not in node.attrs:
            continue
        fields.append((name, node.attrs.get("value", "")))
    return fields


def verify_defaults(document):
    fields = dict(native_inputs(document))
    assert fields["slips"] == "5", "SSR default requests five slips"
    for name, value in NUMERIC_RANGE_DEFAULTS.items():
        controls = [node for node in document.nodes("input") if node.attrs.get("name") == name]
        assert len(controls) == 1 and fields[name] == value, f"Default {name}: expected {value!r}, found {fields.get(name)!r}"
        assert not controls[0].attrs.get("placeholder", "").strip(), f"Default {name}: floating labels replace visible placeholders"
        if name in ("totalMin", "totalMax", "oddsMin", "oddsMax"):
            assert controls[0].attrs.get("min") == "1.01" and controls[0].attrs.get("step") == "0.01", f"{name}: hundredth odds steps and valid minimum"
            assert controls[0].attrs.get("max") == "90071992547409.91", f"{name}: only the shared exact-number ceiling limits entry"
        if name in ("teamsMin", "teamsMax"):
            assert controls[0].attrs.get("min") == "1" and controls[0].attrs.get("step") == "1", f"{name}: positive whole-match steps"
            assert controls[0].attrs.get("max") == "9007199254740991", f"{name}: optional match ceiling has no unrelated search cap"
        if name in ("probMin", "probMax"):
            assert controls[0].attrs.get("min") == "0" and controls[0].attrs.get("max") == "100", f"{name}: probability stays within zero to one hundred"
    assert not any(node.attrs.get("name", "").startswith("totalProb") for node in document.nodes("input")), "Unqualified default form does not offer combined-estimate fields"
    assert fields["dateFrom"] == fields["dateTo"] == "2026-10-13", "SSR defaults use today for both dates"
    assert fields["timeFrom"] == "00:00" and fields["timeTo"] == "23:59", "SSR defaults explicitly select all-day kickoff times"
    assert fields["reuse"] == "0", "SSR default leaves match reuse off"
    assert len([name for name, _ in native_inputs(document) if name == "slips"]) == 1, "The toolbar count remains part of native GET submission"
    quantity = next(node for node in document.nodes("input") if node.attrs.get("name") == "slips")
    assert quantity.attrs.get("max") == "100", "The native quantity control supports up to 100 slips"


def verify_custom_numeric_bounds(document, expected):
    fields = dict(native_inputs(document))
    for name in [*NUMERIC_RANGE_DEFAULTS, "totalProbMin", "totalProbMax"]:
        if name not in expected or expected[name] == "":
            continue
        if fields.get(name) == "" and name in ("probMin", "totalProbMin") and Decimal(expected[name]) == 0:
            continue
        assert Decimal(fields[name]) == Decimal(expected[name]), f"Custom {name}: expected {expected[name]}, found {fields[name]}"


def verify_builder_access(origin, directory):
    for viewer, label, destination in [
        ("guest", "Unlock slip builder", "/en/account"),
        ("member", "Unlock slip builder", "/en/subscribe"),
        ("user", "Build slips", None),
    ]:
        path = f"/access/{viewer}"
        response = request(origin, path)
        assert response.status == 200, f"{path}: HTTP 200"
        (directory / f"access-{viewer}.html").write_text(response.text, encoding="utf-8")
        document = Document(response.text).root
        criteria_groups(document, path)
        verify_defaults(document)
        toolbar, = document.nodes(attr="data-slip-builder-toolbar")
        actions, = toolbar.nodes(attr="data-criteria-actions")
        summary = applied_criteria(toolbar, path)
        assert summary["Total odds per slip"] == "5.00 – 10.00" and summary["Match reuse"] == "Off", f"{path}: summary shows the default odds range and match reuse"
        assert summary["Markets"] == "6 markets · Automatic results", f"{path}: summary shows all six default market selections"
        account_actions = document.nodes(attr="data-slip-access-action")
        assert len(account_actions) == 1, f"{path}: one account-aware toolbar action without a duplicate below"
        account_action = account_actions[0]
        labels = {node.attrs["data-action-label"]: node.text.strip() for node in account_action.nodes(attr="data-action-label")}
        assert labels == {"mobile": label, "desktop": label}, f"{path}: clear account-aware action on both screen sizes"
        assert has_builder_icon(account_action, "locked" if destination else "build"), f"{path}: matches the access state icon"
        if destination:
            assert account_action.tag == "a", f"{path}: access action is a native link"
            target = urlsplit(account_action.attrs["href"])
            assert target.path == destination and parse_qs(target.query).get("return") == ["/en/builder"], f"{path}: retains Slip Builder return destination"
            assert parse_qs(target.query).get("checkout") == ["1"], f"{path}: opens checkout"
            if viewer == "guest":
                assert parse_qs(target.query).get("view") == ["login"], f"{path}: guests open Login rather than registration"
            assert not any(node.attrs.get("type") == "submit" for node in actions.nodes("button")), f"{path}: access-restricted toolbar cannot submit a build"
        else:
            submit = [node for node in actions.nodes("button") if node.attrs.get("type") == "submit"]
            assert len(submit) == 1 and submit[0] in account_actions, f"{path}: eligible members build slips"
    print("PASS Slip Builder access actions: responsive labels, lock and slip icons, and Login, Subscribe and Build slips destinations.", flush=True)


def verify_tipster_detail_row(origin, directory):
    response = request(origin, "/tipster")
    assert response.status == 200, "Tipster row fixture: HTTP 200"
    (directory / "tipster-row.html").write_text(response.text, encoding="utf-8")
    document = Document(response.text).root
    disclosures = document.nodes("details", "data-slip-disclosure")
    assert len(disclosures) == 1, "Tipster row: shared slip disclosure"
    disclosure = disclosures[0]
    assert "open" in disclosure.attrs, "Tipster row: existing slip body is visible"
    rows = document.nodes("li", "data-slip-selection")
    assert len(rows) == 1 and rows[0].attrs["data-slip-selection"] == "00000000-0000-4000-8000-00000000b201", "Tipster row: one authorized immutable selection"
    assert len(rows[0].nodes("button", "data-tipster-selection-copy")) == 1, "Tipster row: purchaser keeps per-selection copy"
    assert "Kampala City FC" in rows[0].text and "Entebbe United" in rows[0].text, "Tipster row: teams render from the authorized projection"
    assert "Home win" in rows[0].text and "1.85" in rows[0].text, "Tipster row: explicit pick and stored odds are shown"
    assert "Probability" not in rows[0].text and "Probability" not in disclosure.nodes("summary")[0].text, "Tipster UI omits Goal Hint probabilities"
    assert "data-slip-updated-at" in response.text and "Updated" in response.text, "Tipster draft header uses the persisted update timestamp"
    assert not document.nodes("button", "data-slip-share") and "Share slip" not in document.text, "Tipster buyer has no share control"


def verify_generated_limits(document, *, total_min, total_max, odds_min, odds_max, prob_min, prob_max, selections, reuse):
    fixture_ids = []
    for slip in document.nodes(attr="data-slip-id"):
        rows = slip.nodes("li", "data-slip-selection")
        assert len(rows) == selections, "Generated slips honor the exact requested matches per slip"
        exact_total = Decimal(1)
        for row in rows:
            fixture_ids.append(row.attrs["data-slip-selection"])
            price = Decimal(row.nodes(attr="data-leg-odds")[0].nodes("strong")[0].text)
            probability = Decimal(selection_probability(row).rstrip("%"))
            assert Decimal(odds_min) <= price <= Decimal(odds_max), "Every selected original price honors the individual odds bounds"
            assert Decimal(prob_min) <= probability <= Decimal(prob_max), "Every selected forecast honors the individual probability bounds"
            exact_total *= price
        assert Decimal(total_min) <= exact_total <= Decimal(total_max), "Every slip's exact odds product honors both total bounds"
    if not reuse:
        assert len(fixture_ids) == len(set(fixture_ids)), "Match reuse stays disabled across the entire generated batch"


def verify_joint_builder_results(document):
    kickoff_windows = []
    for slip in document.nodes(attr="data-slip-id"):
        rows = slip.nodes("li", "data-slip-selection")
        pick_chances = [Decimal(selection_probability(row).rstrip("%")) for row in rows]
        # The isolated joint model subtracts five points from the weakest pick in a multi-match slip.
        estimate = min(pick_chances) - (5 if len(pick_chances) > 1 else 0)
        assert 60 <= estimate <= 90, "Each slip meets the synthetic combined probability bounds"
        kickoffs = [row.nodes("time", "data-kickoff")[0].attrs["datetime"] for row in rows]
        kickoff_windows.append((min(kickoffs), max(kickoffs)))
        summary, = slip.nodes(attr="data-slip-summary")
        average, = [field for field in summary.nodes(attr="data-header-field") if field.attrs["data-header-field"] == "probability"]
        displayed, = average.nodes("strong")
        assert Decimal(displayed.text.rstrip("%")) == sum(pick_chances) / len(pick_chances), "The header retains the average pick probability"
        assert not slip.nodes(attr="data-whole-slip-probability"), "Builder slips keep the joint estimate out of the card"
    assert all(start <= end for start, end in kickoff_windows), "Each accepted Builder slip keeps its selections in kickoff order"


def verify_best_slips(origin, directory):
    for scenario, count in [("entitled", 3), ("locked", 3), ("locked-member", 3), ("hundred", 100), ("limited", 3)]:
        locked = scenario in {"locked", "locked-member"}
        visible = min(count, 20)
        response = request(origin, f"/best-slips/{scenario}")
        assert response.status == 200, f"Best Slips {scenario}: HTTP 200"
        (directory / f"best-slips-{scenario}.html").write_text(response.text, encoding="utf-8")
        document = Document(response.text).root
        disclosures = document.nodes("details", "data-slip-disclosure")
        headers = document.nodes(attr="data-mobile-slip-header")
        assert len(headers) == visible, f"Best Slips {scenario}: renders the first window of {visible} shared headers"
        assert len(document.nodes(attr="data-show-more")) == int(visible < count), f"Best Slips {scenario}: continuation appears when more slips exist"
        assert len(document.nodes("button", "data-share-slip")) == (0 if locked else visible), f"Best Slips {scenario}: Share requires the full slip"
        assert len(disclosures) == (0 if locked else visible), f"Best Slips {scenario}: only full slips expose match disclosures"
        assert all(node.attrs["data-compact-slip"] == "clean-ledger" for node in document.nodes(attr="data-compact-slip")), f"Best Slips {scenario}: selected Clean ledger disclosure serves every viewer"
        if locked:
            assert not document.nodes(attr="data-fixture-id") and not document.nodes(attr="data-slip-id"), "Aggregate access summaries expose no private picks or identities"
            assert not document.nodes("button", "data-team-copy") and not document.nodes("button", "data-match-copy"), "Aggregate access summaries expose no fixture copy actions"
            assert not document.nodes(attr="data-best-slips-access"), "Mobile access guidance belongs in the confirmed-session header banner"
            assert "Synthetic" not in document.text, "Public summaries contain no synthetic picks"
            assert not re.search(r"synthetic-best-|synthetic-slip-|\"selections\"|\"homeTeam\"|\"awayTeam\"|\"forecast\"", response.text), "Locked HTML and flight data contain no private slip details"
        averages = []
        # This fixture supplies one legacy Today result. It sorts by displayed mean and preserves each original rank.
        for index, toggle in enumerate(headers):
            rank = count - index
            if not locked:
                verified, content = verify_expanded_disclosure(disclosures[index], f"Best Slips {scenario}, slip {index + 1}")
                assert verified is toggle, "Full slips reuse the shared header"
            assert toggle.nodes(attr="data-header-number")[0].text == str(rank), "Each collapsed header retains its original rank after sorting"
            fields = verify_mobile_header(toggle, f"Best Slips {scenario}, slip {rank}", 2, distinguish_average=True)
            assert "Total odds" in fields["odds"].text, "Collapsed headers retain the full accessible odds label"
            assert fields["odds"].nodes("strong")[0].text == "3.06", "Every viewer sees the original whole-slip odds"
            average = Decimal(fields["probability"].nodes("strong")[0].text.rstrip("%"))
            assert average == Decimal("80") + Decimal(rank - 1) / 10, "Every viewer sees the original mean, distinct from the joint win estimate"
            averages.append(average)
            if not locked:
                selections = content.nodes("div", "data-fixture-id")
                assert len(selections) == len(content.nodes("li", "data-slip-selection")) == 2, "Expanding reveals the original matches"
                for selection in selections:
                    verify_clean_ledger_selection(selection, f"Best Slips {scenario}")
        assert averages == sorted(averages, reverse=True), "The legacy Today view displays the highest average pick probability first"
        assert "Fewer than ten" not in document.text, "The removed ten-slip restriction is absent from displayed copy"
        assert "The matches and selections in this slip are for users with access." not in document.text, "Locked slips omit the removed explanatory sentence"
        print(f"PASS Best Slips SSR: {scenario} ({visible} visible slips, original ranks and gated share controls)", flush=True)


def verify(origin, directory):
    verify_best_slips(origin, directory)
    snapshots = request(origin, "/snapshot-cards")
    assert snapshots.status == 200
    snapshot_cards = {node.attrs["data-fixture-id"]: node for node in Document(snapshots.text).root.nodes("article", "data-fixture-id")}
    authorized = snapshot_cards["snapshot-authorized"]
    assert authorized.nodes(attr="data-card-odds")[0].text == "7.73" and "23.5%" in authorized.text, "Original saved probability and price survive the shared card"
    saved_pick = authorized.nodes(attr="data-pick-selection")[0]
    assert saved_pick.text == "1" and saved_pick.attrs.get("title") == "Home Win", "The slip snapshot preview retains the compact pick and its full meaning"
    assert authorized.nodes(attr="data-result-badge")[0].attrs["data-result-badge"] == "incorrect", "Supplied saved loss survives an unknown current fixture status"
    assert re.search(r"Score after 90 minutes: .+ 2, .+ 1", authorized.text), "A supplied 2–1 regulation score retains its own score label"
    assert authorized.nodes(attr="data-match-state")[0].attrs["data-match-state"] == "snapshot", "No final or live phase is invented"
    for name in ["gated", "redacted", "offline"]:
        card = snapshot_cards["snapshot-" + name]
        assert not card.nodes(attr="data-pick-selection") and not card.nodes(attr="data-card-odds"), f"{name}: saved pick and odds are hidden"
        assert "7.73" not in card.text and "23.5%" not in card.text, f"{name}: no saved premium values in rendered text"
        assert not card.nodes(attr="data-outcome") or all(node.attrs["data-outcome"] == "unavailable" for node in card.nodes(attr="data-outcome")), f"{name}: saved settlement is hidden"
    print("PASS saved snapshot cards: original alternative, price/probability, regulation score/outcome, gated/redacted/offline display boundaries.", flush=True)
    compact = Document(snapshots.text).root.nodes(attr="data-compact-snapshot")[0]
    compact_headers = compact.nodes(attr="data-mobile-slip-header")
    assert len(compact_headers) == 1, "Compact saved slips share the selected mobile header"
    verify_mobile_header(compact_headers[0], "Compact saved slip", 1)
    compact_row, = compact.nodes("div", "data-fixture-id")
    verify_clean_ledger_selection(compact_row, "Compact saved selection")
    assert compact_row.attrs["data-fixture-id"] == "snapshot-compact-authorized", "Compact saved rows retain original fixture identity"
    assert compact_row.nodes(attr="data-leg-odds")[0].nodes("strong")[0].text == "7.73", "Compact saved rows retain the original alternative price"
    assert selection_probability(compact_row) == "23.5%", "Compact saved rows retain original probability precision"
    confidence = compact_row.nodes("sup", "data-pick-confidence")
    assert len(confidence) == 1 and confidence[0].text == "83" and "83" in confidence[0].attrs["aria-label"], "Stored confidence follows the bracketed percentage as a labeled superscript"
    assert compact_row.nodes(attr="data-pick-label")[0].text == "1", "Compact saved rows retain the original selected alternative"
    assert compact_row.attrs["data-outcome"] == "incorrect" and compact_row.nodes(attr="data-match-status")[0].attrs["data-match-status"] == "incorrect", "Compact saved rows retain supplied settlement"
    assert compact_row.attrs.get("data-status") == "unknown" and compact_row.attrs.get("data-match-state") == "snapshot", "Compact saved settlements never invent current fixture state"
    assert re.search(r"Score after 90 minutes: .+ 2, .+ 1", compact_row.nodes(attr="data-stack-progress")[0].text), "Compact saved regulation scores keep their full accessible meaning"
    print("PASS compact saved slip: original alternative, price/probability and supplied regulation score/outcome.", flush=True)
    display = Document(snapshots.text).root.nodes(attr="data-market-display-snapshot")[0]
    display_rows = display.nodes("li", "data-slip-selection")
    expected_labels = [
        ("Match results", "1", "Match results: Home Win"), ("Double chance", "X2", "Double chance: Draw Or Away"),
        ("Match goals", "O 4.5", "Match goals: Over 4.5"), ("BTTS", "Yes", "Both teams to score: Yes"),
        ("Home team goals", "U 3.5", "Home team goals: Under 3.5"), ("Away team goals", "O 1.5", "Away team goals: Over 1.5"),
    ]
    assert len(display_rows) == len(expected_labels)
    for row, (market, pick, description) in zip(display_rows, expected_labels):
        assert row.nodes(attr="data-market-label")[0].text == market
        pick_label = row.nodes(attr="data-pick-label")[0]
        assert pick_label.text == pick and pick_label.attrs.get("title", "").split(" · ", 1)[0] == description
        prediction = row.nodes(attr="data-mobile-prediction-row")
        assert len(prediction) == 1 and prediction[0].nodes(attr="data-market-label") and prediction[0].nodes(attr="data-pick-label")
        assert prediction[0].attrs["id"] in row.nodes(attr="data-mobile-row")[0].attrs["aria-describedby"].split()
        assert selection_probability(row) == "82.0%"
        assert not row.nodes(attr="data-pick-confidence"), "Legacy selections omit confidence without inventing a value"
    print("PASS all named slip-leg markets use canonical names, compact picks and full accessible wording.", flush=True)
    live = Document(snapshots.text).root.nodes(attr="data-live-snapshot")[0].nodes("div", "data-fixture-id")
    clocks = [("2nd half", "67:00"), ("HT", "HT"), ("1st half", "47:00"), ("2nd half", "94:00"),
        ("Extra time", "ET 104:00"), ("Extra time", "ET 121:00"), ("Penalties", "Penalties")]
    assert len(live) == len(clocks), "Every supplied live observation is rendered"
    for row, (phase, badge) in zip(live, clocks):
        verify_clean_ledger_selection(row, f"Live slip selection {phase}")
        assert row.nodes(attr="data-score-home")[0].text == "1" and row.nodes(attr="data-score-away")[0].text == "0", "Live score uses the supplied progress"
        assert row.nodes(attr="data-score-clock")[0].text == phase, "The supplied match phase remains beside the scores"
        assert row.nodes(attr="data-status-clock")[0].text == f"Live {badge}", "Live badges retain observed minutes, added time and paused phases"
        assert row.attrs["data-outcome"] == "pending" and row.nodes(attr="data-match-status")[0].attrs["data-match-status"] == "live", "Running scores do not settle the original pick"
        assert row.nodes(attr="data-leg-odds")[0].nodes("strong")[0].text == "7.73" and selection_probability(row) == "23.5%", "Current observations retain original odds and probability"
    print("PASS live slip observations: original picks/prices/chances, supplied score/minute/half-time, no early settlement.", flush=True)
    for scenario, (state, count) in SCENARIOS.items():
        document = inspect(origin, f"/cases/{scenario}", directory, scenario, state, count,
            selections_per_slip=1 if scenario == "manual-home-win" else 2)
        if scenario == "limited":
            assert "search reached its limit" in document.text and "Fixture coverage is incomplete" in document.text, "Source and search limits remain visible"
        if scenario == "joint-generated":
            verify_joint_builder_results(document)
        if scenario == "partial-server-order":
            feedback, = document.nodes(attr="data-slip-build-feedback")
            assert "Only 2 slips found with these filters; 3 requested." in feedback.text
            probabilities = [Decimal(field.nodes("strong")[0].text.rstrip("%"))
                             for slip in document.nodes(attr="data-slip-id")
                             for field in slip.nodes(attr="data-header-field") if field.attrs["data-header-field"] == "probability"]
            assert len(probabilities) == 2 and probabilities[0] < probabilities[1], "Builder keeps server order when the later card has higher average pick probability"
        if scenario == "no-combinations":
            assert "No combination met all your filters." in document.text
    idle = inspect(origin, "/en/builder", directory, "route-idle", "idle", 0)
    verify_defaults(idle)
    explicit_defaults = [(name, value) for name, value in native_inputs(idle) if name != "build"]
    canonical = inspect(origin, "/en/builder?" + urlencode(explicit_defaults), directory, "route-default-bounds", "idle", 0)
    verify_defaults(canonical)
    verify_builder_access(origin, directory)
    verify_tipster_detail_row(origin, directory)
    query = [
        ("dateFrom", "2026-10-13"), ("dateTo", "2026-10-19"), ("timeFrom", ""), ("timeTo", ""),
        ("markets", "match-result"), ("markets", "total-goals"), ("markets", "both-teams-to-score"),
        ("totalMin", "3.00"), ("totalMax", "6.00"), ("oddsMin", "1.25"), ("oddsMax", "2.60"),
        ("probMin", "70"), ("probMax", "100"), ("teamsMin", "2"), ("teamsMax", "4"),
        ("slips", "3"), ("reuse", "0"), ("reuse", "1"), ("build", "1"),
    ]
    generated = inspect(origin, "/en/builder?" + urlencode(query), directory, "route-build", "generated", 3)
    unavailable = inspect(origin, "/en/builder?" + urlencode(query + [("totalProbMin", "60")]), directory, "route-no-joint-model", "model-unavailable", 0)
    assert "Clear the combined probability bounds" in unavailable.text, "Unsupported joint filtering fails with a useful recovery action"
    joint_query = query + [("totalProbMin", "60"), ("totalProbMax", "90")]
    qualified = inspect(origin, "/joint?" + urlencode(joint_query), directory, "route-joint-build", "generated", 3)
    verify_joint_builder_results(qualified)
    for field in ("totalProbMin", "totalProbMax"):
        assert any(node.attrs.get("name") == field for node in qualified.nodes("input")), "Qualified route offers combined estimate bounds"
    verify_custom_numeric_bounds(generated, dict(query))
    initial_groups = criteria_groups(generated, "/en/builder?build=1")
    for group, changes in [
        ("limits", {"oddsMin": "1.50", "oddsMax": "2.50", "probMin": "75", "probMax": "90"}),
        ("kickoff", {"dateTo": "2026-10-15", "timeFrom": "12:30", "timeTo": "18:00"}),
    ]:
        changed = [(field, changes.get(field, value)) for field, value in query]
        draft = inspect(origin, "/en/builder?" + urlencode(changed), directory, f"route-{group}-summary", "generated", 3)
        verify_custom_numeric_bounds(draft, dict(changed))
        assert criteria_groups(draft, f"{group} draft")[group] != initial_groups[group], f"{group} dialog retains changed native draft values"
    chosen_query = query + [("picks.match-result", "home-win")]
    chosen = inspect(origin, "/en/builder?" + urlencode(chosen_query), directory, "route-market-summary", "generated", 3)
    chosen_inputs = criteria_groups(chosen, "manual market draft")["markets"]
    assert ("picks.match-result", "home-win", True) in chosen_inputs, "Markets dialog retains manually selected results"
    no_markets = [(name, value) for name, value in query if name != "markets"]
    invalid_markets = inspect(origin, "/en/builder?" + urlencode(no_markets), directory, "route-invalid-markets", "idle", 0, error_group="markets")
    assert "Select at least one market" in invalid_markets.text, "No-market validation opens the market controls"
    invalid_outcomes = query + [("picks.match-result", "yes")]
    invalid_pick = inspect(origin, "/en/builder?" + urlencode(invalid_outcomes), directory, "route-invalid-outcomes", "idle", 0, error_group="markets")
    assert "Choose Automatic or valid results" in invalid_pick.text, "Invalid manual results open the same market group"
    cutoff = inspect(origin, "/cutoff?" + urlencode(query), directory, "route-cutoff", "generated", 3)
    assert all(row.attrs["data-slip-selection"] != "synthetic-slip-1" for row in cutoff.nodes("li", "data-slip-selection")), "The route passes the fresh completion clock through to its stored build service"
    invalid = [(name, "2026-10-12" if name == "dateTo" else value) for name, value in query]
    document = inspect(origin, "/en/builder?" + urlencode(invalid), directory, "route-invalid", "idle", 0, error_group="kickoff")
    assert "Choose a valid kickoff date range" in document.text, "Invalid criteria have a specific explanatory error"
    invalid_no_reuse = [(name, value) for name, value in invalid if not (name == "reuse" and value == "1")]
    invalid_draft = inspect(origin, "/en/builder?" + urlencode(invalid_no_reuse), directory, "route-invalid-no-reuse", "idle", 0, error_group="kickoff")
    assert all("checked" not in node.attrs for node in invalid_draft.nodes("input") if node.attrs.get("name") == "reuse" and node.attrs.get("type") == "checkbox"), "Invalid criteria retain an unchecked reuse draft"
    for group, field, value in [("targets", "totalMin", "7.00"), ("limits", "oddsMin", "3.00")]:
        invalid_range = [(name, value if name == field else current) for name, current in query]
        invalid_group = inspect(origin, "/en/builder?" + urlencode(invalid_range), directory, f"route-invalid-{group}", "idle", 0, error_group=group)
        assert any(node.attrs.get("name") == field and node.attrs.get("aria-invalid") == "true" for node in invalid_group.nodes("input")), f"{group} error exposes its invalid field"
    blank_quantity = [(name, "" if name == "slips" else value) for name, value in query]
    required = inspect(origin, "/en/builder?" + urlencode(blank_quantity), directory, "route-required-quantity", "idle", 0, error_group="targets")
    quantity = next(node for node in required.nodes("input") if node.attrs.get("name") == "slips")
    assert quantity.attrs.get("value") == "" and "required" in quantity.attrs and quantity.attrs.get("aria-invalid") == "true", "The blank required quantity remains editable and invalid"
    native = native_inputs(idle)
    overrides = {"totalMin": "1.01", "probMin": "0", "probMax": "30", "teamsMin": "1", "teamsMax": "1", "slips": "1"}
    manual = [(name, overrides.get(name, value)) for name, value in native if name != "markets" or value == "match-result"]
    manual.extend([("picks.match-result", "home-win"), ("picks.total-goals", "under-2.5")])
    selected = inspect(origin, "/en/builder?" + urlencode(manual), directory, "route-native-manual", "generated", 1, selections_per_slip=1)
    row = selected.nodes("li", "data-slip-selection")[0]
    assert row.attrs["data-slip-selection"] == "synthetic-slip-7" and "Home Win" in row.text and "20.0%" in row.text and "2.00" in row.text, "Manual Home Win uses its own 20% probability and 2.00 price, though Away Win was the published top pick"
    assert row.nodes(attr="data-leg-odds")[0].nodes("strong")[0].text == "2.00" and "1.30" not in row.text, "Inline odds retain the manual selection's 2.00 price rather than the top pick's 1.30"
    # Signed-in requests traverse the real route and stored service without offering a save action.
    member_overrides = {"slips": "2", "teamsMin": "2", "teamsMax": "2"}
    member_query = [(name, member_overrides.get(name, value)) for name, value in query if name != "reuse"] + [("reuse", "0")]
    member = inspect(origin, "/member?" + urlencode(member_query), directory, "route-member-build", "generated", 2)
    assert "Pick probability (%)" in member.text and "75% minimum" not in member.text, "The probability controls show their units without labeling the default as a floor"
    verify_generated_limits(member, total_min="3", total_max="6", odds_min="1.25", odds_max="2.60",
        prob_min="75", prob_max="100", selections=2, reuse=False)
    below_default = [(name, "74.999" if name == "probMax" else value) for name, value in member_query]
    narrow = inspect(origin, "/member?" + urlencode(below_default), directory, "route-member-narrow-probability", "no-combinations", 0)
    verify_custom_numeric_bounds(narrow, dict(below_default))
    tighter = {"slips": "1", "totalMax": "4", "oddsMax": "2", "probMin": "85"}
    regenerated_query = [(name, tighter.get(name, value)) for name, value in member_query]
    regenerated = inspect(origin, "/member?" + urlencode(regenerated_query), directory, "route-member-regenerated", "generated", 1)
    verify_generated_limits(regenerated, total_min="3", total_max="4", odds_min="1.25", odds_max="2",
        prob_min="85", prob_max="100", selections=2, reuse=False)
    exact = {"slips": "1", "totalMin": "1.70", "totalMax": "1.70", "oddsMin": "1.70", "oddsMax": "1.70",
        "probMin": "91", "probMax": "91", "teamsMin": "1", "teamsMax": "1"}
    exact_query = [(name, exact.get(name, value)) for name, value in member_query if name != "markets"] + [("markets", "match-result")]
    exact_build = inspect(origin, "/member?" + urlencode(exact_query), directory, "route-member-exact-bounds", "generated", 1, selections_per_slip=1)
    verify_generated_limits(exact_build, total_min="1.70", total_max="1.70", odds_min="1.70", odds_max="1.70",
        prob_min="91", prob_max="91", selections=1, reuse=False)
    impossible = [(name, "92" if name == "probMin" else "100" if name == "probMax" else value) for name, value in exact_query]
    inspect(origin, "/member?" + urlencode(impossible), directory, "route-member-no-qualifying", "no-qualifying", 0)
    print("Slip rendering verification passed: generation-only for anonymous and signed-in viewers, balanced dialogs, blank Any bounds, native GET builds/cutoff/manual alternatives, regeneration and exact generation limits.", flush=True)


def main():
    args = parse_args("slip builder", extra=("--fixture",))
    if args.fixture:
        directory = Path(args.fixture).resolve()
        assert directory.is_relative_to(ROOT / ".tmp") and (directory / ".next/BUILD_ID").is_file()
    else:
        directory = create_fixture("slips")
        print(f"Building isolated slip fixture: {directory}", flush=True)
        build_fixture(directory, timeout=240)
    with Server(directory) as server:
        verify(server.origin, directory)
        print(f"Fixture artifacts: {directory}", flush=True)
        print(f"Browser case paths: {', '.join('/cases/' + name for name in SCENARIOS)}; native form: /en/builder", flush=True)
        if args.serve:
            server.serve()


if __name__ == "__main__":
    main_guard(main)
