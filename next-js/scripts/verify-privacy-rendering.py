"""Verify a local production privacy page without live provider calls."""
from lib.policy_rendering import acceptance_origin, notices, policy_document
from lib.rendering import match
from lib.runtime import main_guard


def main() -> None:
    origin = acceptance_origin(__doc__)
    notice = notices()["privacyNotice"]
    assert notice["releaseReady"] and notice["publication"] == "published" and notice["effectiveOn"] == "2026-11-22"
    for path in ["/en/privacy", "/en/privacy?q=%3Cscript%3Euntrusted-query%3C%2Fscript%3E"]:
        visible = policy_document(origin, path, page="privacy", title="Privacy and data handling",
            notice=notice, sections=["access", "payments", "requests", "search", "storage", "tracking", "images", "football", "retention", "choices", "review"],
            patterns=[r'<time[^>]*date[Tt]ime="2026-11-22"[^>]*data-notice-effective[^>]*>Effective from Sunday, November 22, 2026',
                r'<time[^>]*date[Tt]ime="2026-12-16"[^>]*>Last updated Wednesday, December 16, 2026',
                "Privacy topics", "finished-match predictions with their probabilities can be browsed without an account",
                "provider-managed copies remain unverified", "Goal Hint handles privacy requests through the email on the Contact page",
                "first-party analytics only if you allow it in the consent banner", "Global Privacy Control or Do Not Track",
                "approximate country and city derived from your browser's time zone",
                "Rejected and superseded screenshots are deleted after 7 days", "Accounts without a password, payment report or access period",
                "Jurisdiction-specific privacy review", "confirm whether applicable laws where Goal Hint is offered require additional privacy disclosures",
                "This page does not select a regulator or state a jurisdiction-specific legal position", "Back to top"],
            forbidden=r'prelaunch data-handling summary|id="privacy-release"|Wilson Wasswa|Hoima Road, Wakiso, Uganda|Uganda|Kampala|East Africa|UGX|Flutterwave|MTN|Airtel|PDPO|pdpo\.go\.ug|TODO|TBD|Lorem ipsum|example\.com|mailto:|untrusted-query|\{(?:date|minutes|seconds|hours|entries|operator|country|audience|minimumAge|requestsOwner)\}',
            forms=r"<form|<iframe|<input")
        match(r'href="/en/help"', visible)
        match(r'<nav[^>]*aria-label="Privacy topics"', visible)
        match(r'<div\b[^>]*id="privacy-top"[^>]*tabindex="-1"', visible)
        match(r'<section[^>]*id="privacy-access"[^>]*tabindex="-1"', visible)
        match(r'href="#privacy-top"', visible)
        print(f"PASS production privacy HTML: {path}")
    print("PASS published privacy content, review date, global wording, navigation and anonymous metadata.")


if __name__ == "__main__":
    main_guard(main)
