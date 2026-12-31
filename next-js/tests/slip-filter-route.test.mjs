import assert from "node:assert/strict";
import test from "node:test";
import { defaultSlipKickoffInterval } from "../src/domain/slip-filter-window.ts";
import { registerServerRouteTestLoader, stubRouteComponents as empty } from "./helpers/server-route-loader.mjs";

registerServerRouteTestLoader({ source: new URL("../src/", import.meta.url).href, modules: {
  "@/components/slips/tipster-slips": empty(["TipsterSlips"]),
  "./public-shell": 'export const getShellInstant = async () => Date.parse("2026-12-29T22:00:00Z"); export function PublicShell() { return null; }',
} });
const { createBestSlipsRoute } = await import("../src/app/_components/best-slips-route.tsx");
const props = search => ({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve(search) });
const view = async query => (await createBestSlipsRoute().Page(props(query))).props.children.props;

test("the unified route initializes the Kampala match-day range", async () => {
  const initial = await view({});
  assert.equal(initial.today, "2026-12-30");
  assert.equal(initial.initialOperationalDay, "2026-12-29");
  assert.equal(initial.initialPeriod, "today");
  assert.equal((await view({ period: "today" })).initialPeriod, "today");
  assert.deepEqual(defaultSlipKickoffInterval(initial.initialOperationalDay), { from: "2026-12-29T03:00", to: "2026-12-30T02:59" });
});

test("saved date-only and explicit minute ranges retain their scope", async () => {
  const dateOnly = await view({ from: "2026-11-02" });
  assert.equal(dateOnly.initialPeriod, "custom");
  assert.deepEqual(dateOnly.initial.dates, { from: "2026-11-02", to: "2026-11-02" });
  assert.equal(dateOnly.initialInterval, undefined);
  const timed = await view({ period: "custom", from: "2026-12-29", to: "2026-12-30",
    start: "2026-12-29T04:15", end: "2026-12-30T02:59", status: "won" });
  assert.deepEqual(timed.initialInterval, { from: "2026-12-29T04:15", to: "2026-12-30T02:59" });
  assert.equal(timed.initial.status, "won");
});
