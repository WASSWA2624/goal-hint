import assert from "node:assert/strict";
import test from "node:test";
import { adminLandingPath, adminSectionForPath, adminSections, isRecordAdminSection } from "../src/domain/admin-navigation.ts";

test("administrator entry opens Overview while record tools keep their dedicated routes", () => {
  assert.equal(adminLandingPath, "/admin");
  assert.equal(adminSections.find(item => item.key === "payments").href, "/admin/payments");
  assert.deepEqual(adminSections.map(item => item.key), ["overview", "payments", "codes", "users", "password-requests", "communications", "referrals", "tipsters", "bookmakers", "plans", "audit", "settings", "analytics"]);
  assert.equal(new Set(adminSections.map(item => item.href)).size, adminSections.length);
});

test("record screens and Settings use the fixed list/detail workspace", () => {
  assert.deepEqual(adminSections.filter(item => isRecordAdminSection(item.key)).map(item => item.key), ["payments", "codes", "users", "password-requests", "communications", "referrals", "tipsters", "bookmakers", "plans", "audit", "settings"]);
  assert.equal(adminSectionForPath("/admin/communications/edit"), "communications");
  assert.equal(adminSectionForPath("/admin/communications-copy"), undefined);
  for (const key of ["overview", "analytics"]) assert.equal(isRecordAdminSection(key), false);
});
