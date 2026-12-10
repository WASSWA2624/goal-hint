"""Production-rendered entitlement, checkout and payment-history routes with synthetic services only."""
import re
from argparse import ArgumentParser
from html import unescape
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from lib.rendering import Server, build_fixture, create_fixture, environment, request, visible_html
from lib.runtime import ROOT, main_guard


def checkout_chrome(html, journey):
    """The first server response stays within the automatic checkout and its public chrome."""
    assert 'data-subscribe-layout="stepwise"' in html, journey
    assert all(gone not in html for gone in ("Payment Details", "Review payment", "Receiving number",
        "Copy receiving number", "Submit payment proof", "data-transaction-input", 'type="file"')), journey


def account_reports(origin):
    """Historical records remain accessible from account history, where proofs cannot be edited."""
    for state in ("pending", "rejected", "reversed"):
        response = request(origin, f"/en/account?state={state}&section=payments&payment=00000000-0000-4000-8000-000000000404")
        html = visible_html(response.text)
        assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", ""), state
        assert 'data-account-section="payments"' in html and "PFAKE" in html, state
        assert all(gone not in html for gone in ("Withdraw proof", "Add or correct payment",
            "Submit another payment", "Resubmit", 'type="file"')), state


def account_wallet(origin):
    """Wallet is private, reachable with zero credit, and uses the existing top-up path."""
    for state, balance in [("credit", "UGX 12,000"), ("wallet-empty", "UGX 0")]:
        response = request(origin, f"/en/account?state={state}&section=wallet")
        html = visible_html(response.text)
        text = " ".join(unescape(re.sub(r'<[^>]+>', " ", html)).split())
        assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", ""), state
        assert 'data-account-section="wallet"' in html and "data-account-wallet-balance" in html, state
        for label in ["Wallet balance", balance, "Auto-renewal", "Wallet activity"]:
            assert label in text, (state, label)
        assert re.search(r"cannot be withdrawn|withdrawals? (?:are|is) (?:unavailable|not (?:available|supported|permitted|allowed))", text, re.I), state
        top_up = re.search(r'<a\b(?=[^>]*data-credit-add)[^>]*href="([^"]+)"[^>]*>([\s\S]*?)</a>', html)
        assert top_up and "Top up" in top_up.group(2), state
        destination = urlsplit(unescape(top_up.group(1)))
        assert destination.path == "/en/subscribe" and parse_qs(destination.query).get("add") == ["credit"], state
        for action in re.findall(r'<(?:a|button)\b[^>]*>([\s\S]*?)</(?:a|button)>', html):
            assert "withdraw" not in re.sub(r'<[^>]+>', "", action).lower(), state
        turn_on = re.search(r'<button\b(?=[^>]*data-credit-auto-renew="on")[^>]*>', html)
        if state == "credit":
            assert turn_on and "PCRED" in text, "Funded wallets can enable renewal and show earlier deposits."
        else:
            assert turn_on is None or re.search(r'\bdisabled(?:=|\s|>)', turn_on.group(0)), "An empty wallet cannot enable renewal."
            assert "PCRED" not in text, "An empty wallet has no deposit history."
    guest = visible_html(request(origin, "/en/account?state=signed-out&section=wallet").text)
    assert "data-account-auth" in guest and "data-account-wallet-balance" not in guest, "Sign-in protects the wallet."
    payments = visible_html(request(origin, "/en/account?state=credit&section=payments").text)
    assert 'data-account-section="payments"' in payments and "data-account-wallet-balance" not in payments, "Wallet and Payments are separate Account sections."


def main():
    parser = ArgumentParser(description="Verify production payment rendering.")
    parser.add_argument("--fixture", help="Reuse a built acceptance fixture inside .tmp.")
    parser.add_argument("--serve", action="store_true", help="Keep the fixture available for browser checks.")
    parser.add_argument("--wallet-only", action="store_true", help="Run the Account Wallet acceptance cases.")
    args = parser.parse_args()
    env = environment(GOAL_HINT_DATABASE_ENABLED="false")
    if args.fixture:
        directory = Path(args.fixture).resolve()
        assert directory.is_relative_to(ROOT / ".tmp") and (directory / ".next/BUILD_ID").is_file(), "Reuse a built acceptance fixture inside .tmp."
    else:
        directory = create_fixture("payments")
        config = directory / "next.config.mjs"
        config.write_text(config.read_text(encoding="utf-8").replace("export default {", 'import production from "../../next.config.ts";\nexport default { headers: production.headers,'), encoding="utf-8")
        # Root typecheck validates production source; avoid repeating it inside
        # this isolated acceptance app on memory-constrained hosts.
        config = directory / "next.config.mjs"
        config.write_text(config.read_text().replace("agentRules: false,", "agentRules: false, typescript: { ignoreBuildErrors: true },"))
        build_fixture(directory, env, timeout=240)
    with Server(directory, env, ready="/fixture") as server:
        if args.wallet_only:
            account_wallet(server.origin)
            print("PASS private Account Wallet, funded and empty balances, renewal eligibility, and the top-up entry point.", flush=True)
            if args.serve: server.serve()
            return
        for state in ["signed-in", "active", "approved", "blocked"]:
            response = request(server.origin, f"/en/subscribe?state={state}")
            html = visible_html(response.text)
            assert response.status == 200 and "no-store" in response.headers.get("Cache-Control", "") and "noindex" in response.headers.get("X-Robots-Tag", "")
            checkout_chrome(html, state)
        top_up = request(server.origin, "/en/subscribe?state=credit&add=credit")
        checkout_chrome(visible_html(top_up.text), "wallet top-up")
        account_wallet(server.origin)
        account_reports(server.origin)
        for agent in ["Android Chrome", "iPhone Safari", "Android; wv) Chrome", "Android FBAN", "Android Instagram"]:
            html = visible_html(request(server.origin, "/en/subscribe?state=signed-in", headers={"User-Agent": agent}).text)
            checkout_chrome(html, agent)
        phone = visible_html(request(server.origin, "/en/phone-input").text)
        national_inputs = re.findall(r'<input\b[^>]*data-phone-input[^>]*>', phone)
        assert len(national_inputs) == 4
        for field in national_inputs:
            assert 'autocomplete="tel-national"' in field.lower() and 'inputmode="numeric"' in field.lower()
            assert not re.search(r'\bname=', field), "Visible national inputs must not submit incomplete phone values."
        canonical_inputs = re.findall(r'<input\b[^>]*data-phone-canonical[^>]*>', phone)
        assert canonical_inputs and all('type="hidden"' in field for field in canonical_inputs)
        named_phone = [field for field in canonical_inputs if 'name="phone"' in field]
        assert len(named_phone) == 1, "The native form must submit its canonical phone field exactly once."
        print("PASS private account history, automatic checkout entry, wallet and top-up navigation, phone inputs and absence of manual payment controls. Run preview-checkout.py for browser interactions.", flush=True)
        if args.serve: server.serve()


if __name__ == "__main__": main_guard(main)
