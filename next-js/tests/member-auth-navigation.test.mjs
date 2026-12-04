import assert from "node:assert/strict";
import test from "node:test";
import { matchReturnPath, memberAuthPath, memberHomePath, memberLandingPath, memberLoginPath, memberReturnPath, signedOutPath, subscriptionReturnPath } from "../src/domain/member-navigation.ts";
import { subscriptionHref } from "../src/domain/subscription-navigation.ts";

const sharedSlip = `/s/${"a".repeat(32)}`;
const paymentReview = "/admin/payments?paymentId=7d444840-9dc0-4f60-9b18-050fc43b8813";

test("a signed-in match unlock carries a canonical local match into and back from Subscribe", () => {
  const target = "/en/matches/a-17/sample-home-away";
  const url = new URL(subscriptionHref(true, target), "https://goal-hint.test");
  assert.equal(url.pathname, "/en/subscribe");
  assert.equal(matchReturnPath(memberReturnPath(url.searchParams.get("return"))), target);
  for (const path of ["/en/matches", "//other.test/en/matches/1/home-away", "https://other.test/en/matches/1/home-away",
    "/en/matches/1/../admin", "/en/matches/1/home-away?next=external", "/en/matches/1/%2f", paymentReview, [target]]) {
    assert.equal(matchReturnPath(path), null);
  }
});

test("authentication links keep a validated journey separate from the requested auth view", () => {
  assert.equal(memberAuthPath(), memberLoginPath);
  for (const view of ["login", "register", "forgot", "verify", "new-password"]) {
    for (const returnTo of ["/en/matches", "/en/builder", "/en/slips", "/en/slips/2026-11-30/1234", sharedSlip, paymentReview]) {
      const url = new URL(memberAuthPath(view, returnTo), "https://goal-hint.test");
      assert.equal(url.pathname, "/en/account");
      assert.equal(url.searchParams.get("view"), view);
      assert.equal(url.searchParams.get("return"), returnTo);
    }
    for (const unsafe of ["https://other.test", "//other.test", "/en/account?view=register", "/en/matches#secret", [sharedSlip]]) {
      const url = new URL(memberAuthPath(view, unsafe), "https://goal-hint.test");
      assert.equal(url.searchParams.has("return"), false);
      assert.equal(url.searchParams.get("view"), view);
    }
  }
});

test("checkout carries filtered list URLs through both auth and signed-in entry", () => {
  for (const target of ["/en/matches?when=last-7-days&status=finished&page=2&groupBy=league", "/en/predictions/2026-11-30?result=all",
    "/en/slips?period=yesterday&status=all&oddsBand=5-10&page=2"]) {
    assert.equal(subscriptionReturnPath(target), target);
    for (const signedIn of [true, false]) {
      const url = new URL(subscriptionHref(signedIn, target), "https://goal-hint.test");
      assert.equal(url.searchParams.get("return"), target);
      assert.equal(url.searchParams.get("checkout"), "1");
    }
  }
  for (const invalid of ["//outside.test/en/matches", "/en/matches/../account", "/en/matches?return=https%3A%2F%2Foutside.test",
    "/en/slips?oddsBand=made-up", "/en/matches?q=%0a", "/en/matches#private", "/fr/matches", "/en/predictions/2026-02-30"])
    assert.equal(subscriptionReturnPath(invalid), null);
});

test("authentication and logout land on Matches while role-specific deep links stay constrained", () => {
  assert.equal(memberHomePath, "/en/matches");
  assert.equal(signedOutPath, memberHomePath);
  assert.equal(memberReturnPath("/en/best-slips"), "/en/slips");
  assert.equal(memberReturnPath("/en/best-slips/2026-11-30/1234"), "/en/slips/2026-11-30/1234");
  for (const invalid of ["/en/slips/2026-02-29/1234", "/en/slips/2026-11-30/01234", "/en/slips/2026-11-30/1234?checkout=1"]) {
    assert.equal(memberReturnPath(invalid), null);
  }
  for (const destination of [undefined, "/en", "/en/best-slips", "/en/subscribe", "https://other.test", "//other.test"]) {
    assert.equal(memberLandingPath(false, destination), "/en/matches");
    assert.equal(memberLandingPath(true, destination), "/admin");
  }
  assert.equal(memberLandingPath(false, sharedSlip), sharedSlip);
  assert.equal(memberLandingPath(true, sharedSlip), "/admin");
  assert.equal(memberLandingPath(true, paymentReview), paymentReview);
  assert.equal(memberLandingPath(false, paymentReview), "/en/matches");
  assert.equal(memberLandingPath(true, `${paymentReview}&action=approve`), "/admin");
});
