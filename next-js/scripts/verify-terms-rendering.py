"""Verify the actual production terms response and linked policy anchors."""
from urllib.parse import urlsplit

from lib.policy_rendering import acceptance_origin, notices, policy_document
from lib.rendering import match, request, visible_html
from lib.runtime import main_guard


def main() -> None:
    origin = acceptance_origin(__doc__)
    notice = notices()["termsNotice"]
    assert notice["releaseReady"] and notice["publication"] == "published" and notice["effectiveOn"] == "2026-11-22"
    policy_links = ["/en/help#predictions", "/en/help#updates", "/en/help#results", "/en/privacy", "/en/contact"]
    for path in ["/en/terms", "/en/terms?q=%3Cscript%3Euntrusted-query%3C%2Fscript%3E"]:
        visible = policy_document(origin, path, page="terms", title="Terms of use", notice=notice,
            sections=["service", "access", "estimates", "updates", "outcomes", "use", "sources", "privacy", "review"],
            patterns=[r'<time[^>]*date[Tt]ime="2026-11-22"[^>]*data-notice-effective[^>]*>Effective from Sunday, November 22, 2026',
                r'<time[^>]*date[Tt]ime="2026-12-16"[^>]*>Last updated Wednesday, December 16, 2026',
                "Terms topics", "Goal Hint provides this service", "does not offer betting or accept stakes",
                "payments buy access to information", "Available plans, prices, currency and payment methods are shown in checkout",
                "Plans differ only by duration and provide the same full access", "registration starts a one-time free trial",
                "A plan renews only from account credit", "you authorize payment on the provider's page",
                "expected reference, amount and currency before granting access", "No approval turnaround is guaranteed",
                "Renewals appear in Account", "personal and non-transferable", "go back to make changes or leave before you pay",
                "cancellation, refund and other consumer rights provided by applicable law", "fixtures and scores without an account",
                "Saved slips become public after all their matches have finished", "saving a slip does not place a bet",
                "does not guarantee wins, prediction accuracy", "if you are 18 or older", "Jurisdiction-specific terms review",
                "confirm whether applicable laws where Goal Hint is offered require additional consumer",
                "This page does not select a governing law or state a licensing position", "Back to top"],
            forbidden=r'prelaunch terms draft|id="terms-release"|Wilson Wasswa|Hoima Road, Wakiso, Uganda|Uganda|Kampala|East Africa|UGX|Flutterwave|MTN|Airtel|TODO|TBD|Lorem ipsum|example\.com|mailto:|untrusted-query|\{(?:date|operator|businessAddress|country|audience|minimumAge|requestsOwner)\}', forms=r"<form|<iframe|<input")
        match(r'<nav[^>]*aria-label="Terms topics"', visible)
        match(r'<div\b[^>]*id="terms-top"[^>]*tabindex="-1"', visible)
        match(r'<section[^>]*id="terms-service"[^>]*tabindex="-1"', visible)
        match(r'href="#terms-top"', visible)
        for link in policy_links:
            assert f'href="{link}"' in visible, link
        print(f"PASS initial terms HTML: {path}")
    documents = {}
    for link in policy_links:
        target = urlsplit(link)
        if target.path not in documents:
            response = request(origin, target.path, redirect=True)
            assert response.status == 200, f"Published destination: {link}"
            documents[target.path] = visible_html(response.text, comments=False)
        if target.fragment:
            assert f'id="{target.fragment}"' in documents[target.path], f"Existing section: {link}"
    print("PASS terms references, help anchors, privacy and contact destinations.")


if __name__ == "__main__":
    main_guard(main)
