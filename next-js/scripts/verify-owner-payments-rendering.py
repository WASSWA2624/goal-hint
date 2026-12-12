"""Manual owner payments and access in the production chrome with synthetic services only."""
import json
import re
from datetime import datetime, timedelta
from html import unescape
from pathlib import Path
from runpy import run_path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request as HttpRequest, urlopen
from lib.rendering import Server, build_fixture, create_fixture, environment, match, no_match, parse_args, request as raw_request, run_node, visible_html
from lib.runtime import ROOT, main_guard

FIXTURE_COOKIE = "goal-hint-member=" + "z" * 43


def Request(url, *, headers=None, **kwargs):
    return HttpRequest(url, headers={"Cookie": FIXTURE_COOKIE, **(headers or {})}, **kwargs)


def request(origin, path="/", *, headers=None, **kwargs):
    return raw_request(origin, path, headers={"Cookie": FIXTURE_COOKIE, **(headers or {})}, **kwargs)


def fixture_json(origin, path, body=None, method=None, headers=None):
    outgoing = Request(origin + path, data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", **(headers or {})}, method=method or ("GET" if body is None else "POST"))
    try:
        response = urlopen(outgoing, timeout=20)
    except HTTPError as error:
        response = error
    with response:
        assert response.headers.get("Cache-Control") == "no-store"
        return response.status, json.loads(response.read())


def user_directory(origin):
    run_path(str(ROOT / "scripts/verify-user-directory-rendering.py"),
        run_name="user_directory_acceptance")["verify"](origin)


def user_mutations(origin):
    account_id = "00000000-0000-4000-8000-000000000100"
    endpoint = "/api/admin/users/" + account_id
    state_path = "/api/fixture/users"
    def snapshot():
        status, state = fixture_json(origin, state_path)
        assert status == 200
        return state
    def account(state, target=account_id):
        return next(row for row in state["accounts"] if row["id"] == target)
    def action(body, expected=200, path=endpoint):
        status, reply = fixture_json(origin, path, body)
        assert status == expected, (body.get("action"), status, reply)
        return reply
    fixture_json(origin, state_path, {})
    baseline = snapshot()
    try:
        action({"action": "note", "value": "x" * 501}, 400)
        action({"action": "note", "value": "Synthetic updated private note"}, 400)
        assert account(snapshot())["ownerNote"] == account(baseline)["ownerNote"]
        action({"action": "block", "value": "Verified synthetic restriction"})
        assert account(snapshot())["status"] == "blocked" and account(snapshot())["devices"] == 0
        action({"action": "unblock", "value": "Verified synthetic caller"})
        assert account(snapshot())["status"] == "open"
        fixture_json(origin, state_path, {})
        for confirmed in [False, True]:
            action({"action": "temporary-password", "confirmed": confirmed}, 400)
        assert snapshot() == baseline, "Retired password actions cannot change accounts or sessions."
        fixture_json(origin, state_path, {})
        action({"action": "sign-out-all"})
        assert account(snapshot())["devices"] == 0
        fixture_json(origin, state_path, {})
        action({"action": "manual", "phone": "0700000101", "amount": 0, "days": 7}, 400, "/api/admin/codes")
        grant = action({"action": "manual", "phone": "0700000101", "amount": 0, "days": 7, "note": "Synthetic grant"}, 201, "/api/admin/codes")
        assert grant["status"] == "granted" and grant["devicesUnlocked"] == 2 and grant["endsAt"]
        assert not {"code", "delivery", "sms", "whatsapp"}.intersection(grant)
        code = next(row for row in snapshot()["codes"] if row["source"] == "manual")
        action({"action": "extend", "id": code["id"], "days": 2}, path="/api/admin/codes")
        assert next(row for row in snapshot()["codes"] if row["id"] == code["id"])["endsAt"] != code["endsAt"]
        action({"action": "revoke", "id": code["id"], "reason": "owner-revoked"}, path="/api/admin/codes")
        assert next(row for row in snapshot()["codes"] if row["id"] == code["id"])["status"] == "revoked"
        action({"action": "manual", "phone": "256700000999", "amount": 0, "days": 3, "note": "Synthetic new account"}, 201, "/api/admin/codes")
        assert len(fixture_json(origin, "/api/admin/users", {"search": "256700000999"})[1]["accounts"]) == 1
        # The historical baseline expires; transfer checks need their own live period.
        action({"action": "manual", "phone": "0700000101", "amount": 0, "days": 7, "note": "Synthetic transferable access"}, 201, "/api/admin/codes")
        transfer = {"action": "change-number", "newPhone": "256700000777", "verifiedBy": "payment-details"}
        action({**transfer, "confirmed": False}, 400)
        action({**transfer, "confirmed": True}, 201)
        assert account(snapshot())["devices"] == 0
        assert any(row["source"] == "number-change" and row["phone"] == "256700000777" for row in snapshot()["codes"])
        action({"action": "erase", "confirmed": False}, 400)
        codes_before = [row for row in snapshot()["codes"] if row["accountId"] == account_id]
        action({"action": "erase", "confirmed": True})
        erased = snapshot()
        assert account(erased)["status"] == "erased" and account(erased)["phone"] is None and account(erased)["ownerNote"] is None
        assert len([row for row in erased["codes"] if row["accountId"] == account_id]) == len(codes_before)
        action({"action": "delete", "confirmed": False}, 400)
        # A number change keeps both accounts for accounting: they can be erased, never deleted.
        refused = action({"action": "delete", "confirmed": True}, 409)
        assert "can't be deleted" in refused["message"]
        assert account(snapshot())["status"] == "erased"
        fresh_id = fixture_json(origin, "/api/admin/users", {"search": "256700000999"})[1]["accounts"][0]["id"]
        fresh_endpoint = "/api/admin/users/" + fresh_id
        action({"action": "delete", "confirmed": True}, path=fresh_endpoint)
        deleted = snapshot()
        for table in ["accounts", "codes", "payments", "audits"]:
            assert not any(row.get("accountId", row.get("id")) == fresh_id for row in deleted[table]), table
        other_id = "00000000-0000-4000-8000-000000000102"
        assert account(deleted, other_id) == account(baseline, other_id) and deleted["plans"] == baseline["plans"]
        action({"action": "note", "value": "Missing account"}, 409, fresh_endpoint)
    finally:
        fixture_json(origin, state_path, {})


def settings_api(origin):
    scenarios = ["writable", "managed", "missing", "save-failed", "saved-without-checkout-readiness"]
    def api(scenario, body=None, path="/api/admin/settings"):
        return fixture_json(origin, path, body, headers={"X-Settings-Fixture-Scenario": scenario})
    def snapshot(scenario):
        status, reply = api(scenario, path="/api/fixture/settings")
        assert status == 200
        return reply
    def reset(scenario):
        status, _ = api(scenario, {}, "/api/fixture/settings")
        assert status == 200
    for scenario in scenarios:
        reset(scenario)
    try:
        status, baseline = api("writable")
        assert status == 200 and baseline["environmentFields"] == [] and baseline["checkoutReadiness"] == []
        assert baseline["businessReceiptEmailConfigured"] is False and baseline["businessReceiptEmail"] is None
        status, saved = api("writable", {"action": "save", "changes": {"paymentNote": "Synthetic saved note", "reviewTime": "Within 20 minutes", "trialDays": 3, "screenshotRetentionDays": 30}})
        assert status == 200 and saved["settings"]["trialDays"] == 3 and saved["settings"]["paymentNote"] == "Synthetic saved note"
        assert snapshot("writable")["auditCount"] == 1
        status, invalid = api("writable", {"action": "save", "changes": {"screenshotRetentionDays": 6}})
        assert status == 400 and "screenshotRetentionDays" in invalid["errors"]
        assert snapshot("writable")["settings"]["screenshotRetentionDays"] == 30
        status, normalized = api("writable", {"action": "save", "changes": {"mtnNumber": "+256 700 000 905"}})
        assert status == 200 and normalized["settings"]["mtnNumber"] == "256700000905"
        assert normalized["cleared"] == ["mtnMenuShortcut"] and normalized["settings"]["mtnMenuShortcut"] is None
        for mode in ["on", "off"]:
            status, changed = api("writable", {"action": "mode", "mode": mode})
            assert status == 200 and changed["settings"]["paywallMode"] == mode
        before = snapshot("writable")
        status, obsolete = api("writable", {"action": "mode", "mode": "test"})
        assert status == 400 and "mode" in obsolete["errors"] and snapshot("writable") == before
        status, changed = api("writable", {"action": "save", "changes": {"mtnNumber": None, "airtelNumber": None, "contactPhone": None, "whatsappPhone": None}})
        assert status == 200 and {row["key"] for row in changed["checkoutReadiness"]} == {"payment-number", "contact"}
        status, managed = api("managed")
        assert status == 200 and managed["environmentFields"] == ["contactPhone", "whatsappPhone"]
        before = snapshot("managed")
        status, refused = api("managed", {"action": "save", "changes": {"contactPhone": "256700000905"}})
        assert status == 400 and "contactPhone" in refused["errors"] and snapshot("managed") == before
        status, saved = api("managed", {"action": "save", "changes": {"mtnEnabled": False}})
        assert status == 200 and saved["settings"]["mtnEnabled"] is False and saved["settings"]["airtelEnabled"] is True
        status, missing = api("missing")
        assert status == 200 and {item["key"] for item in missing["checkoutReadiness"]} == {"plan", "payment-number", "contact", "privacy", "terms"}
        status, changed = api("missing", {"action": "mode", "mode": "on"})
        assert status == 200 and changed["checkoutReadiness"] == missing["checkoutReadiness"]
        assert snapshot("missing")["settings"]["paywallMode"] == "on"
        before = snapshot("save-failed")
        status, failed = api("save-failed", {"action": "save", "changes": {"trialDays": 3}})
        assert status == 503 and "Synthetic settings storage failure" not in json.dumps(failed) and snapshot("save-failed") == before
        receipt = "business-receipts@example.test"
        status, committed = api("saved-without-checkout-readiness", {"action": "save", "changes": {"trialDays": 4, "businessReceiptEmail": f" {receipt} "}})
        assert status == 200 and committed["settings"]["trialDays"] == 4
        assert committed["businessReceiptEmailConfigured"] is True and committed["businessReceiptEmail"] == receipt
        assert receipt not in json.dumps(committed["settings"])
        assert "source" not in committed and "checkoutReadiness" not in committed
        assert snapshot("saved-without-checkout-readiness")["settings"]["trialDays"] == 4
        _, reloaded = api("saved-without-checkout-readiness")
        assert reloaded["checkoutReadiness"] == [] and reloaded["businessReceiptEmailConfigured"] is True
        assert reloaded["businessReceiptEmail"] == receipt and receipt not in json.dumps(snapshot("saved-without-checkout-readiness"))
        status, invalid = api("saved-without-checkout-readiness", {"action": "save", "changes": {"businessReceiptEmail": "invalid"}})
        assert status == 400 and "businessReceiptEmail" in invalid["errors"]
        status, committed_mode = api("saved-without-checkout-readiness", {"action": "mode", "mode": "on"})
        assert status == 200 and committed_mode["settings"]["paywallMode"] == "on" and "checkoutReadiness" not in committed_mode
        for headers, expected in [({"Cookie": "synthetic-owner=legacy-token"}, 401), ({"Sec-Fetch-Site": "cross-site"}, 403)]:
            status, _ = fixture_json(origin, "/api/admin/settings", {"action": "save", "changes": {"businessReceiptEmail": receipt}}, headers=headers)
            assert status == expected
    finally:
        for scenario in scenarios:
            reset(scenario)


def settings_rendering(origin):
    for scenario in ["writable", "managed", "missing"]:
        response = request(origin, "/admin/settings?fixture=" + scenario)
        html = visible_html(response.text)
        assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", "")
        match(r'<form\b(?=[^>]*data-record-form)[^>]*data-settings-editor', html)
        match(r'<h2 id="settings-section-heading">Payments</h2>', html)
        navigation = match(r'<ol\b[^>]*data-settings-nav[^>]*>([\s\S]*?)</ol>', html).group(1)
        assert re.findall(r'id="settings-tab-([^"]+)"', navigation) == ["payments", "support", "community", "access", "display", "messages"]
        assert len(re.findall(r'aria-current="true"', navigation)) == 1
        assert re.findall(r'data-settings-section="([^"]+)"', html) == ["payments"]
        assert len(re.findall(r'<button\b(?=[^>]*data-settings-save)', html)) == 1
        save = match(r'<button\b(?=[^>]*data-settings-save)[^>]*>', html).group(0)
        match(r'\bdisabled(?:=""|\s|>)', save)
        no_match(r'type="password"', html)
        text = unescape(re.sub(r'<[^>]+>', " ", html))
        no_match(r'GOAL_HINT_|X-Forwarded-For|X-Real-IP|settingsRules|screenshotRetentionDays|paymentNumbersChangedAt|synthetic-administrator', text)
        for name in ["mtnEnabled", "mtnName", "airtelEnabled", "airtelName", "businessReceiptEmail"]:
            control = match(r'<(?:input|select)\b(?=[^>]*id="setting-' + name + r'")[^>]*>', html).group(0)
            no_match(r'\b(?:disabled|readonly)(?:=""|\s|>)', control)
        assert "Business receipt email" in text and "Not configured" in text


def audit_rendering(origin):
    expected = ["8", "7", "2", "5", "4", "13", "9", "3", "6", "10", "16", "14", "11", "15", "12", "1", "17"]
    for action, ids in [("", expected), ("payment_approved", ["2"]), ("member_blocked", ["3"]), ("code_created", ["1"]),
            ("owner_signed_out", []), ("future_feature_event", expected)]:
        path = "/admin/audit" + ("?action=" + action if action else "")
        response = request(origin, path)
        html = visible_html(response.text)
        assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", "")
        match(r'data-audit-report', html)
        for marker in ["data-record-workspace", "data-record-list-scroll", "data-record-detail-scroll"]:
            match(marker, html)
        for control in ["audit-search"]:
            match(rf'id="{control}"', html)
        match(r'data-search-filters', html)
        export = match(r'<button\b(?=[^>]*data-audit-export)[^>]*>', html).group(0)
        assert len(re.findall(r'<button\b(?=[^>]*data-audit-export)', html)) == 1, "One shared export control covers all matching events."
        toolbar = match(r'<header\b(?=[^>]*data-admin-toolbar)[^>]*>([\s\S]*?)</header>', html).group(1)
        match(r'data-audit-export', toolbar)
        found = re.findall(r'<button\b[^>]*data-audit-event="([^"]+)"', html)
        assert found == ids, (action, found)
        no_match(r'data-record-list-footer|data-audit-count|Up to 100 recent', html, "A single page needs no pager or result summary.")
        no_match(r'data-audit-inline-details', html, "The inspector is the only event detail view.")
        if not ids:
            match(r'data-audit-empty', html)
            match(r'\bdisabled(?:=""|\s|>)', export)
        else:
            assert re.findall(r'data-audit-detail="([^"]+)"', html) == [ids[0]], "The latest matching event starts in the read-only inspector."
        main = match(r'<main\b[^>]*>([\s\S]*?)</main>', html).group(1)
        no_match(r'<form\b|data-payment-approval|Approve payment|Reject payment', main, "Audit is a read-only inspector.")
        summaries = re.findall(r'<button\b[^>]*data-audit-event="([^"]+)"[^>]*>([\s\S]*?)</button>', html)
        summary_text = {key: unescape(re.sub(r'<[^>]+>', " ", summary)) for key, summary in summaries}
        for value in summary_text.values():
            no_match(r'member-admin:|code_created|payment_approved|member_blocked|future_feature_event|owner_signed_in|owner_sign_in_refused|member-session|access-code', value)
            no_match(r'\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b', value, flags=re.IGNORECASE)
        text = unescape(re.sub(r'<[^>]+>', " ", html))
        no_match("f" * 64, text, "Device/session hashes must not appear in the audit interface.")
        if not action:
            match(r'payment[\s\S]*approv|approv[\s\S]*payment', summary_text["2"], flags=re.IGNORECASE)
            match(r'\bAdmin(?:istrator)?\b', summary_text["7"], flags=re.IGNORECASE)
            match(r'\bSystem\b', summary_text["12"], flags=re.IGNORECASE)


def plans_api(origin):
    """Exercise the production plan service, including its owner and same-origin guards."""
    endpoint = "/api/admin/plans"
    state_path = "/api/fixture/users"
    def action(body, expected=200):
        status, reply = fixture_json(origin, endpoint, body)
        assert status == expected, (body.get("action"), status, reply)
        return reply
    fixture_json(origin, state_path, {})
    try:
        status, baseline = fixture_json(origin, endpoint)
        assert status == 200 and len(baseline["plans"]) == 1
        original = baseline["plans"][0]
        action({"action": "create", "plan": {"name": "", "durationDays": 0, "priceUgx": -1}}, 400)
        created = action({"action": "create", "plan": {"name": "Synthetic plan", "durationDays": 3, "priceUgx": 3000}})
        custom = next(row for row in created["plans"] if row["id"] != original["id"])
        assert custom["active"] and custom["sortOrder"] > original["sortOrder"]
        edited = action({"action": "edit", "id": original["id"], "plan": {"name": "Synthetic edited weekly", "durationDays": 8, "priceUgx": 6000}})
        changed = next(row for row in edited["plans"] if row["id"] == original["id"])
        assert (changed["name"], changed["durationDays"], changed["priceUgx"]) == ("Synthetic edited weekly", 8, 6000)
        payment = fixture_json(origin, "/api/admin/payments?tab=pending")[1]["payments"][0]
        assert (payment["planName"], payment["durationDays"], payment["price"]) == ("Weekly", 7, 5000), "Plan edits must preserve submitted payment snapshots."
        ids = [custom["id"], original["id"]]
        assert [row["id"] for row in action({"action": "reorder", "ids": ids})["plans"]] == ids
        action({"action": "reorder", "ids": [custom["id"], custom["id"]]}, 400)
        assert next(row for row in action({"action": "deactivate", "id": custom["id"]})["plans"] if row["id"] == custom["id"])["active"] is False
        assert next(row for row in action({"action": "activate", "id": custom["id"]})["plans"] if row["id"] == custom["id"])["active"] is True
        action({"action": "delete", "id": custom["id"]}, 400)
        assert action({"action": "usage", "id": custom["id"]})["usage"] == {"payments": 0, "accessCodes": 0, "autoRenewals": 0}
        assert action({"action": "usage", "id": original["id"]})["usage"] == {"payments": 1, "accessCodes": 1, "autoRenewals": 0}
        assert action({"action": "delete", "id": original["id"], "confirmed": True}, 409)["error"] == "in-use"
        remaining = action({"action": "delete", "id": custom["id"], "confirmed": True})["plans"]
        assert [row["id"] for row in remaining] == [original["id"]]
        action({"action": "usage", "id": custom["id"]}, 404)
        action({"action": "delete", "id": custom["id"], "confirmed": True}, 404)
        action({"action": "edit", "id": "00000000-0000-4000-8000-000000000999", "plan": {"name": "Missing"}}, 404)
        audits = fixture_json(origin, state_path)[1]["audits"]
        for event in ["plan_created", "plan_updated", "plans_reordered", "plan_deactivated", "plan_activated", "plan_deleted"]:
            assert any(row["action"] == event for row in audits), event
        assert fixture_json(origin, endpoint, headers={"Cookie": ""})[0] == 401
        for headers, expected in [({"Cookie": ""}, 401), ({"Sec-Fetch-Site": "cross-site"}, 403)]:
            assert fixture_json(origin, endpoint, {"action": "deactivate", "id": original["id"]}, headers=headers)[0] == expected
    finally:
        fixture_json(origin, state_path, {})


def record_workspaces_rendering(origin):
    """Shared desktop geometry is identified server-side; panes are checked after browser hydration."""
    for path in ["/admin/payments", "/admin/codes", "/admin/users", "/admin/password-requests", "/admin/plans", "/admin/audit"]:
        html = visible_html(request(origin, path).text)
        assert len(re.findall(r'data-record-workspace=', html)) == 1, path
    sidebar = match(r'<(?:nav|aside)\b(?=[^>]*data-admin-sidebar)[^>]*>([\s\S]*?)</(?:nav|aside)>', visible_html(request(origin, "/admin/payments").text)).group(1)
    expected = ["/admin", "/admin/payments", "/admin/codes", "/admin/users", "/admin/password-requests", "/admin/referrals", "/admin/plans", "/admin/audit", "/admin/settings", "/analytics"]
    assert re.findall(r'href="([^"]+)"', sidebar) == expected


def password_requests_api(origin):
    endpoint = "/api/admin/password-requests"
    request_id = "00000000-0000-4000-8000-000000000601"
    detail_url = endpoint + "?id=" + request_id

    def act(action, **data):
        return fixture_json(origin, endpoint, {"id": request_id, "action": action, **data})

    try:
        assert fixture_json(origin, endpoint + "?count=1") == (200, {"pendingCount": 1})
        status, page = fixture_json(origin, endpoint + "?" + urlencode({"q": "+256 700 000 101", "limit": 1}))
        assert status == 200 and page["pendingCount"] == 1 and page["next"] is None
        assert [row["id"] for row in page["requests"]] == [request_id]
        assert fixture_json(origin, endpoint + "?status=link-generated")[1]["requests"] == []
        assert fixture_json(origin, endpoint + "?limit=101")[0] == 400
        assert fixture_json(origin, detail_url, headers={"Cookie": ""})[0] == 401
        assert fixture_json(origin, endpoint, {"id": request_id, "action": "generate-link", "generation": 0}, headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
        assert act("generate-link", generation=0)[0] == 409
        assert act("verify-ownership", method="call", confirmed=False)[0] == 400
        status, result = act("verify-ownership", method="call", confirmed=True)
        assert status == 200 and result["request"]["ownershipMethod"] == "call"
        status, result = act("generate-link", generation=0)
        assert status == 200, result
        first = result["request"]
        assert first["status"] == "link-generated" and re.fullmatch(r"https?://[^/]+/en/account/reset-password#[A-Za-z0-9_-]{43}", first["link"])
        assert datetime.fromisoformat(first["expiresAt"]) - datetime.fromisoformat(first["generatedAt"]) == timedelta(hours=24)
        assert fixture_json(origin, endpoint + "?count=1") == (200, {"pendingCount": 0})
        assert fixture_json(origin, detail_url)[1]["request"]["link"] == first["link"]
        assert set(fixture_json(origin, endpoint)[1]["requests"][0]) == {"id", "phone", "requestedAt", "status"}
        assert [row["id"] for row in fixture_json(origin, endpoint + "?status=link-generated")[1]["requests"]] == [request_id]
        assert fixture_json(origin, endpoint + "?status=expired")[1]["requests"] == []
        assert act("mark-sent", generation=1, channel="sms", confirmed=False)[0] == 400
        status, result = act("mark-sent", generation=1, channel="whatsapp", confirmed=True)
        assert status == 200 and result["request"]["markedSentChannel"] == "whatsapp" and result["request"]["markedSentAt"]
        assert result["request"]["status"] == "link-generated"
        assert act("generate-link", generation=0)[0] == 409
        status, result = act("generate-link", generation=1)
        assert status == 200 and result["request"]["link"] != first["link"] and result["request"]["markedSentAt"] is None
        assert act("mark-sent", generation=1, channel="whatsapp", confirmed=True)[0] == 409
    finally:
        fixture_json(origin, "/api/fixture/payments", {"scenario": "baseline"})


def payments_api(origin):
    endpoint = "/api/fixture/payments"
    payment = lambda suffix: "00000000-0000-4000-8000-0000000002" + suffix
    def queue(tab="pending"):
        status, result = fixture_json(origin, "/api/admin/payments?tab=" + tab)
        assert status == 200, result
        return result
    def decide(suffix, body, expected):
        status, result = fixture_json(origin, "/api/admin/payments/" + payment(suffix), body)
        assert status == expected, (status, result)
        return result
    fixture_json(origin, endpoint, {"scenario": "review"})
    try:
        expected = {"pending": [payment("00"), payment("01"), payment("02")],
            "approved": [payment("06"), payment("03")], "rejected": [payment("04")], "superseded": [payment("05")]}
        for tab, ids in expected.items():
            result = queue(tab)
            assert [row["id"] for row in result["payments"]] == ids, (tab, result)
            assert result["pendingCount"] == 3
            assert set(result) == {"pendingCount", "payments", "page", "pageSize", "search", "total"}, "The queue contains payment results and pagination only."
            assert (result["page"], result["total"]) == (1, len(ids))
        assert [row["id"] for row in queue("invalid")["payments"]] == expected["pending"]
        pending = queue()["payments"]
        assert [(row["amount"], row["durationDays"]) for row in pending] == [(4500, 7), (15000, 30), (1000, 1)]
        assert [row["hasImage"] for row in pending] == [False, True, False]
        status, summary = fixture_json(origin, "/api/admin/payments?count")
        assert status == 200 and summary["pendingCount"] == 3 and summary["reviewAlerts"]["events"] == []
        screenshot = "/api/admin/payments/" + payment("01") + "/screenshot"
        with urlopen(Request(origin + screenshot), timeout=20) as response:
            image = response.read()
            assert response.headers.get("Content-Type") == "image/jpeg" and image[:2] == b"\xff\xd8" and image[-2:] == b"\xff\xd9"
            assert response.headers.get("Cache-Control") == "no-store"
            assert response.headers.get("X-Content-Type-Options") == "nosniff"
            assert "frame-ancestors 'none'" in response.headers.get("Content-Security-Policy", "")
            assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"
        assert fixture_json(origin, screenshot, headers={"Cookie": ""})[0] == 401
        decision = {"action": "approve", "network": "airtel", "transactionId": "AIR2026102301", "amount": 15000,
            "planId": "00000000-0000-4000-8000-000000000003"}
        assert decide("01", {**decision, "transactionId": ""}, 400)["status"] == "invalid"
        assert queue()["pendingCount"] == 3
        reply = decide("01", decision, 201)
        assert reply["status"] == "approved" and reply["reference"] == "PDEMO01" and reply["endsAt"]
        assert not {"code", "password", "sms", "whatsapp", "delivery"}.intersection(reply)
        assert queue()["pendingCount"] == 2 and payment("01") not in [row["id"] for row in queue()["payments"]]
        assert any(row["id"] == payment("01") and row["final"]["amount"] == 15000 for row in queue("approved")["payments"])
        duplicate = decide("00", decision, 409)
        assert duplicate["status"] == "duplicate" and duplicate["submissionId"] == payment("01")
        decide("01", {"action": "reverse", "reason": "network-reversal"}, 200)
        assert any(row["id"] == payment("01") and row["status"] == "reversed" for row in queue("approved")["payments"])
        granted = [row for row in fixture_json(origin, endpoint)[1]["codes"]
            if row["accountId"] == "00000000-0000-4000-8000-000000000102" and row["source"] == "payment"]
        assert len(granted) == 1 and granted[0]["status"] == "revoked"
        decide("02", {"action": "reject", "reason": "not-received", "text": "No matching synthetic receipt.", "deleteImage": False}, 200)
        assert queue()["pendingCount"] == 1 and payment("02") in [row["id"] for row in queue("rejected")["payments"]]
        decide("02", decision, 409)
        fixture_json(origin, endpoint, {"scenario": "review"})
        decide("01", {"action": "reject", "reason": "unreadable", "text": "", "deleteImage": True}, 200)
        assert fixture_json(origin, screenshot)[0] == 404
        assert fixture_json(origin, "/api/admin/payments/" + payment("00"), decision, headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
        decide("00", {"action": "reject", "reason": "not-received", "text": "", "deleteImage": False}, 200)
        missing_id = visible_html(request(origin, "/admin/payments").text)
        payment_transaction_rendering(missing_id, editable=True, empty=True)
        decide("02", {"action": "reject", "reason": "not-received", "text": "", "deleteImage": False}, 200)
        empty = visible_html(request(origin, "/admin/payments").text)
        match(r'data-payment-empty', empty)
        no_match(r'data-payment-row=|data-payment-approval|aria-label="Copy transaction ID"', empty)
    finally:
        fixture_json(origin, endpoint, {"scenario": "baseline"})


def payment_transaction_rendering(html, *, editable, empty=False):
    """One explicit copy action accompanies the selected transaction without submitting its form."""
    buttons = re.findall(r'<button\b(?=[^>]*aria-label="Copy transaction ID")[^>]*>', html)
    assert len(buttons) == 1, "The selected payment has one transaction-copy button."
    match(r'\btype="button"', buttons[0], "Copying a transaction must not submit a payment decision.")
    if empty:
        match(r'\bdisabled(?:=""|\s|>)', buttons[0], "A missing transaction ID cannot be copied.")
    else:
        no_match(r'\bdisabled(?:=""|\s|>)', buttons[0], "A reported or confirmed transaction can be copied.")
    inputs = re.findall(r'<input\b(?=[^>]*name="transactionId")[^>]*>', html)
    assert len(inputs) <= 1, "The selected transaction has no duplicate inputs."
    if editable:
        assert len(inputs) == 1, "A reviewable report has one editable transaction ID."
        if empty:
            match(r'\bvalue=""', inputs[0], "A legacy missing ID remains empty until entered.")


def payments_rendering(origin):
    fixture_json(origin, "/api/fixture/payments", {"scenario": "review"})
    try:
        session_status, session = fixture_json(origin, "/api/account/session")
        assert session_status == 200 and session["administrator"] is True
        assert session["subscription"]["canSubscribe"] is False
        for tab, suffixes in [("pending", ["00", "01", "02"]), ("approved", ["06", "03"]), ("rejected", ["04"]), ("superseded", ["05"]), ("invalid", ["00", "01", "02"])]:
            response = request(origin, "/admin/payments?tab=" + tab)
            html = visible_html(response.text)
            assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", "")
            match(r'data-payments-editor', html)
            badge = match(r'<a\b(?=[^>]*data-admin-payments-link)[^>]*>', html).group(0)
            match(r'href="/admin/payments\?tab=pending"', badge)
            match(r'id="payment-search"', html)
            no_match("Refresh queue", html)
            no_match(r'aria-label="Payment status"', html)
            toolbar = html.split('data-admin-toolbar', 1)[1]
            assert toolbar.index('id="payment-search"') < toolbar.index('data-search-filters') < toolbar.index('aria-label="Sort by: Queue order"')
            no_match(r'data-payment-summary-count|Ready for manual review|Review the checks and confirm the received transfer|data-payment-step', html,
                     "The removed summary banner and review stepper must not reappear.")
            expected = ["00000000-0000-4000-8000-0000000002" + suffix for suffix in suffixes]
            assert re.findall(r'data-payment-row="([^"]+)"', html) == expected, tab
            rows = re.findall(r'<button\b[^>]*data-payment-row="[^"]+"[^>]*>([\s\S]*?)</button>', html)
            for row in rows:
                for field in ["ref", "phone", "amount", "time", "plan"]:
                    assert len(re.findall(rf'\bdata-ticket-{field}(?:="[^"]*")?(?=[\s>])', row)) == 1, f"Queue row has one {field} field."
                row_text = unescape(re.sub(r'<[^>]+>', " ", row))
                match(r'\+\d|Payer not provided', row_text, "Queue rows identify the payer or a missing payer.")
                match(r'UGX\s+[\d,]+', row_text)
                match(r'\bP(?:TEST|DEMO\d+)\b', row_text, "Queue entries retain their payment reference.")
                match(r'data-payment-logo="(?:mtn|airtel)"', row, "Queue entries identify the payment provider with its artwork.")
                match(r'\b(?:Weekly|Monthly|Daily)\b', row_text, "The purchased package stays visible in the queue.")
                match(r'\b\d{1,2}\s+Oct\b', row_text, "Queue entries include the submission date.")
                match(r'\b\d{2}:\d{2}\b', row_text, "Queue entries include the submission time.")
                match(r'\bEAT\b', row_text, "Queue timestamps name the dashboard timezone.")
                match(r'Submitted', row_text, "Legacy rows identify the fallback submission timestamp.")
                assert row.index("data-ticket-ref") < row.index("data-ticket-phone") < row.index("data-ticket-amount") < row.index("data-ticket-plan") < row.index("data-ticket-time")
                no_match(r'data-ticket-chevron', row)
                no_match(r'Expected|No screenshot', row)
            assert re.findall(r'data-payment-review="([^"]+)"', html) == expected[:1], "Only one review should mount."
            assert len(re.findall(r'<form\b[^>]*data-payment-approval', html)) == (1 if tab in ["pending", "superseded", "invalid"] else 0)
            payment_transaction_rendering(html, editable=tab in ["pending", "superseded", "invalid"])
            if tab == "superseded":
                match("AIR2026102301", html, "The replaced report's review prefills its reported transaction ID.")
            if tab in ["pending", "invalid"]:
                for value in ["Purchased days", "TEST1234", "Amount deposited", "Package price", "UGX 5,000"]:
                    match(value, html)
                no_match(r'Expected payment|Reported amount:', html, "The receipt form shows the deposit only once.")
                first_row = unescape(re.sub(r'<[^>]+>', " ", rows[0]))
                assert "256 700 000 118" in first_row and "4,500" in first_row
                assert "256 700 000 101" not in first_row, "Queue identifies the payer, not the user account."
                approve = match(r'<button\b(?=[^>]*data-payment-approve)[^>]*>', html).group(0)
                match(r'\bdisabled(?:=""|\s|>)', approve, "Approval requires checking the incoming transfer and covering the package price.")
                for field, value in [("payment-confirmed-id", "TEST1234"), ("payment-confirmed-amount", "4500")]:
                    control = match(rf'<input\b(?=[^>]*id="{field}")[^>]*>', html).group(0)
                    match(rf'value="{value}"', control, "Reported values prefill the editable approval fields.")
                    match(r'\brequired(?:=""|\s|>)', control)
                no_match(r'payment-wallet-confirmed|Verify in your wallet|Received in my wallet', html)
                for label in ["Paste wallet SMS", "Edit provider or package"]:
                    disclosure = match(rf'<details\b([^>]*)>\s*<summary[^>]*>(?:(?!</summary>)[\s\S])*{label}', html)
                    no_match(r'\bopen(?:=""|\s|$)', disclosure.group(1))
                assert html.count('aria-label="Payment warnings"') == 1, "Warnings have one visible region."
                match(r'<button\b(?=[^>]*aria-haspopup="dialog")[^>]*>(?:(?!</button>)[\s\S])*Reject with reason', html)
                no_match(r'No screenshot available', html)
            no_match(r'data-payment-trials|Free trial requests|Grant free trial', html)
            no_match(r'<img\b[^>]*src="/api/admin/payments/', html, "The first report in these tab fixtures has no image.")
    finally:
        fixture_json(origin, "/api/fixture/payments", {"scenario": "baseline"})


def payments_queue_rendering(origin):
    """The opt-in long queue mounts actual reports in the shared desktop scroll regions."""
    fixture_json(origin, "/api/fixture/payments", {"scenario": "queue"})
    try:
        response = request(origin, "/admin/payments?fixture=queue")
        html = visible_html(response.text)
        assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", "")
        editor = match(r'<div\b(?=[^>]*data-payments-editor)[^>]*>', html).group(0)
        match(r'data-layout="balanced"', editor)
        no_match(r'data-payment-count|data-show-more', html, "A single batch has no summary or append button.")
        assert html.count("data-payment-queue-scroll") == 1
        assert html.count("data-payment-review-scroll") == 1
        no_match(r'data-payment-summary-count|Ready for manual review', html)
        rows = re.findall(r'data-payment-row="([^"]+)"', html)
        assert len(rows) == 30 and len(set(rows)) == 30
        assert len(re.findall(r'data-payment-review="([^"]+)"', html)) == 1
        status, queue = fixture_json(origin, "/api/admin/payments?tab=pending")
        assert status == 200 and queue["pendingCount"] == 30
        assert [row["id"] for row in queue["payments"]] == rows
        assert len([row for row in queue["payments"] if row["reference"].startswith("PQUEUE")]) == 27
        assert {row["planName"] for row in queue["payments"]} == {"Weekly", "Monthly", "Daily"}
        match(r'href="/admin/payments\?tab=pending"', html)
        assert request(origin, "/admin/payments?fixture=queue", headers={"Cookie": ""}).status == 307
    finally:
        fixture_json(origin, "/api/fixture/payments", {"scenario": "baseline"})


def payment_filters_rendering(origin):
    assert fixture_json(origin, "/api/fixture/payments", {"scenario": "filters"})[0] == 200
    try:
        def queue(query=""):
            html = visible_html(request(origin, "/admin/payments" + query).text)
            return html, re.findall(r'data-payment-row="([^"]+)"', html)
        first, first_ids = queue()
        second, second_ids = queue("?page=2")
        assert len(first_ids) == 30 and len(second_ids) == 2 and not set(first_ids) & set(second_ids)
        no_match(r'data-payment-count|30 of 32 requests', first)
        match(r'<button\b[^>]*data-show-more[^>]*>[\s\S]*?Load More', first)
        no_match(r'data-show-more|data-numbered-pagination', second)
        assert first.index("data-payment-queue-scroll") < first.index('data-show-more') < first.index('id="payment-review"')
        legacy = [payment for page in (1, 2) for payment in fixture_json(origin, f"/api/admin/payments?tab=pending&page={page}")[1]["payments"]]
        anchor = next(payment for payment in legacy if payment["id"] == first_ids[-1])
        append = "/api/admin/payments?" + urlencode({"afterId": anchor["id"], "afterAt": anchor["submittedAt"]})
        status, batch = fixture_json(origin, append)
        assert status == 200 and batch["continuation"] is None
        assert [payment["id"] for payment in batch["payments"]] == second_ids
        assert fixture_json(origin, append, headers={"Cookie": ""})[0] == 401
        assert fixture_json(origin, "/api/admin/payments?afterId=invalid&afterAt=invalid")[0] == 400
        assert queue("?page=99")[1] == second_ids, "Out-of-range pages show the last available results."
        focused, focused_ids = queue("?focus=" + second_ids[1])
        assert focused_ids == second_ids
        no_match(r'data-show-more', focused)
        match(r'data-payment-review="' + re.escape(second_ids[1]) + r'"', focused)
        criteria = "status=pending%2Capproved&provider=mtn%2Cairtel&sort=amount&search=256700000118"
        criteria_html, criteria_ids = queue("?" + criteria)
        next_html, next_ids = queue("?" + criteria + "&page=2")
        assert len(criteria_ids) == 30 and len(next_ids) == 3 and not set(criteria_ids) & set(next_ids)
        match(r'data-show-more', criteria_html)
        no_match(r'data-show-more', next_html)
        filtered, filtered_ids = queue("?status=remaining,approved&provider=airtel&search=PFILTER0")
        assert filtered_ids == ["00000000-0000-4000-8000-000000000800"]
        match(r'data-ticket-amount[^>]*>UGX 2,000', filtered)
        match(r'dateTime="2026-10-20T08:27:00.000Z"[^>]*>20 Oct, 11:27 EAT', filtered)
        assert queue("?status=reconciliation")[1] == filtered_ids
        assert queue("?status=all&provider=airtel&search=PFILTER")[1] == [
            f"00000000-0000-4000-8000-00000000080{index}" for index in range(5)]
        direct, _ = queue("?paymentId=00000000-0000-4000-8000-000000000801")
        match(r'data-checkout-review', direct)
        match(r'PFILTER1', direct)
        assert direct.index('data-admin-section-menu') < direct.index('data-review-back') < direct.index('data-payment-account-summary')
        match(r'Back to payments', direct)
        no_match(r'data-payment-step|Previous report|Next report', direct)
    finally:
        fixture_json(origin, "/api/fixture/payments", {"scenario": "baseline"})


def overview_notices(origin):
    """The overview shows a count without exposing the payment queue or notice records."""
    def verify(count):
        response = request(origin, "/admin")
        assert response.status == 200
        html = visible_html(response.text)
        match(r'Message notices to check</dt><dd>' + str(count) + r'</dd>', html)
        match(r'<a\b[^>]*href="/admin/payments"[^>]*>Pending payments<', html)
        match(r'<a\b[^>]*href="/admin/audit\?action=uploads_busy&amp;period=custom'
              r'&amp;startDate=\d{4}-\d{2}-\d{2}&amp;endDate=\d{4}-\d{2}-\d{2}"[^>]*>Upload alerts this week<', html)
        for removed in ["Payment queue", "data-payment-notices", "View user", "Send again", "Payment numbers updated",
                        "How totals are calculated", "PTEST", "Your account has been updated", "Log in to view"]:
            assert removed not in html, removed

    verify(0)
    fixture_json(origin, "/api/fixture/payments", {"scenario": "notices"})
    try:
        verify(1)
    finally:
        fixture_json(origin, "/api/fixture/payments", {"scenario": "baseline"})


def overview_subscription_summary(html):
    table = match(r'<table\b[^>]*aria-labelledby="subscription-summary-heading"[^>]*>(.*?)</table>', html, flags=re.S).group(1)
    assert re.findall(r'<th scope="col">([^<]+)</th>', table) == ["Period", "Paid subscribers", "Cash revenue"]
    assert re.findall(r'<th scope="row">([^<]+)</th><td>([^<]+)</td><td>([^<]+)</td>', table) == [
        ("Today", "0", "UGX 5,000"),
        ("This week", "12", "UGX 28,000"),
        ("This month", "1,234", "UGX 9,876,500"),
    ]
    no_match(r"Revenue this (week|month)", html)


def owner_navigation(origin):
    """All owner routes share regular navigation and preserve the production private gate."""
    routes = ["/admin", "/admin/payments", "/admin/codes", "/admin/users", "/admin/password-requests",
        "/admin/plans", "/admin/settings", "/admin/audit", "/analytics"]
    for path in routes:
        response = request(origin, path)
        assert response.status == 200, (path, response.status)
        html = visible_html(response.text)
        no_match(r"/admin/password-resets|Set temporary password", html)
        assert html.count('href="#main-content"') == 1, f"{path}: one shared shell"
        assert len(re.findall(r"<main(?:\s|>)", html)) == 1, path
        assert len(re.findall(r"<h1(?:\s|>)", html)) == 1, path
        for layout in ["desktop", "mobile"]:
            match(rf'data-responsive-navigation="{layout}"', html, path)
        for destination in ["/en/slips", "/en/matches", "/en/builder", "/en/help",
                "/en/privacy", "/en/terms", "/en/contact", "/admin/payments"]:
            match(rf'href="{re.escape(destination)}"', html, f"{path}: regular destination {destination}")
        for destination in routes:
            match(rf'href="{re.escape(destination)}"', html, f"{path}: owner destination {destination}")
        signed_out = request(origin, path, headers={"Cookie": ""})
        assert signed_out.status == 307 and "/en/account" in signed_out.headers.get("Location", ""), path
    for removed in ["/admin/password-resets", "/admin/forecasts"]:
        assert request(origin, removed).status == 404, removed
    for path in ["/api/analytics/report?from=2026-10-19&to=2026-10-25", "/api/analytics/live"]:
        status, report = fixture_json(origin, path)
        assert status == 200 and report["generatedAt"]
        assert fixture_json(origin, path, headers={"Cookie": ""})[0] == 401
    assert fixture_json(origin, "/api/analytics/settings")[1]["retention"]["retentionDays"] == 395
    assert fixture_json(origin, "/api/analytics/settings", headers={"Cookie": ""})[0] == 401


def main():
    args=parse_args("owner payments",extra=("--fixture", "--playwright-module"))
    env=environment(GOAL_HINT_DATABASE_ENABLED="false", GOAL_HINT_ADMIN_PHONES='["256700000991"]',
        GOAL_HINT_ADMIN_PASSWORD="Synthetic owner fixture password")
    if args.fixture:
        directory=Path(args.fixture).resolve()
        assert directory.is_relative_to(ROOT/".tmp") and (directory/".next/BUILD_ID").is_file(), "Reuse a built acceptance fixture inside .tmp."
    else:
        directory=create_fixture("owner-payments")
        config=directory/"next.config.mjs"
        config.write_text(config.read_text(encoding="utf-8").replace("export default {",'import production from "../../next.config.ts";\nexport default { headers: production.headers,'),encoding="utf-8")
        print(f"Building owner acceptance fixture: {directory}",flush=True)
        build_fixture(directory,env,timeout=300)
    with Server(directory,env,ready="/api/fixture/health") as server:
        owner_navigation(server.origin)
        record_workspaces_rendering(server.origin)
        password_requests_api(server.origin)
        overview_notices(server.origin)
        user_directory(server.origin)
        for path,labels in [("/admin/payments",["Payments"]),("/admin/codes",["Grant access manually","Extend","Revoke","Phone or reference"]),("/admin",["Users with active paid access","Subscriptions and revenue","Pending payments","Trials this week",
            "Upload alerts this week","Credit held by members","Message notices to check"]),("/admin/users?accountId=00000000-0000-4000-8000-000000000100",["Search users","Add User","Edit Login","Delete or Erase"]),("/admin/audit",["Audit"])]:
            response=request(server.origin,path);html=visible_html(response.text)
            assert response.status==200,(path,response.status)
            for label in labels:assert label in html,(path,label)
            assert "no-store" in response.headers.get("Cache-Control","")
            assert "data-analytics-ignore" in html
            for removed in ["#code=", 'href="sms:', 'href="https://wa.me/', "Reissue"]:
                assert removed not in html, (path, removed)
            if path == "/admin": overview_subscription_summary(html)
            if path=="/admin/payments":assert "(1) Payments" in response.text
        note = request(server.origin, "/admin/users?accountId=00000000-0000-4000-8000-000000000100&action=note")
        assert note.status == 200 and "Save note" not in visible_html(note.text)
        for action in ["approve", "manual"]:
            endpoint = "/api/admin/payments/00000000-0000-4000-8000-000000000200" if action == "approve" else "/api/admin/codes"
            body = {"action": action, "id": "00000000-0000-4000-8000-000000000100", "phone": "256700000101", "planId": "00000000-0000-4000-8000-000000000001", "amount": 0, "note": "Synthetic acceptance grant"}
            if action == "approve":
                body.update(network="mtn", transactionId="TEST1234", amount=5000)
            outgoing = Request(server.origin + endpoint, data=json.dumps(body).encode(),
                headers={"Content-Type": "application/json", "Sec-Fetch-Site": "same-origin"}, method="POST")
            with urlopen(outgoing, timeout=20) as reply:
                payload = json.loads(reply.read())
                assert reply.status == 201
                assert reply.headers.get("Cache-Control") == "no-store"
                assert payload["status"] == ("approved" if action == "approve" else "granted")
                assert payload["devicesUnlocked"] >= 0 and payload["endsAt"]
                assert not {"delivery", "code", "sms", "whatsapp"}.intersection(payload)
        for action in ["trial", "dismiss-trial"]:
            status, _ = fixture_json(server.origin, "/api/admin/codes", {"action": action, "id": "00000000-0000-4000-8000-000000000100"})
            assert status == 400, "Former manual trial actions must not grant or dismiss access."
        user_mutations(server.origin)
        settings_api(server.origin)
        settings_rendering(server.origin)
        audit_rendering(server.origin)
        plans_api(server.origin)
        payments_rendering(server.origin)
        payments_queue_rendering(server.origin)
        payment_filters_rendering(server.origin)
        payments_api(server.origin)
        print("PASS all eight owner routes and regular navigation; five shared record workspaces; removed admin password workflow; user actions, Plans create/edit/order/activation, Settings saves/modes, read-only audit filters, payment queue/history decisions, private attachments and confirmation guards.",flush=True)
        if args.playwright_module:
            for check in ("receipt-settings", "user-details", "dropdowns"):
                result = run_node([f"scripts/verify-admin-{check}-browser.mjs", "--origin", server.origin,
                    "--playwright-module", str(Path(args.playwright_module).resolve())], logfile=directory / f"{check}-browser.log")
                print(result.stdout.strip(), flush=True)
        if args.serve:
            print(f"Synthetic administrator browser entry: {server.origin}/api/fixture/session", flush=True)
            print(f"Settings browser entry: {server.origin}/api/fixture/session?page=settings&scenario=writable", flush=True)
            print(f"Audit browser entry: {server.origin}/api/fixture/session?page=audit", flush=True)
            print(f"Plans browser entry: {server.origin}/api/fixture/session?page=plans", flush=True)
            print(f"Payments browser entry: {server.origin}/api/fixture/session?page=payments", flush=True)
            print(f"Password Requests browser entry: {server.origin}/api/fixture/session?page=password-requests", flush=True)
            print(f"Long payment queue browser entry: {server.origin}/api/fixture/session?page=payments&scenario=queue", flush=True)
            server.serve()
if __name__=="__main__":main_guard(main)
