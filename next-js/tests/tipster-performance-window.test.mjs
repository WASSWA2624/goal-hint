import test from 'node:test';
import assert from 'node:assert/strict';
import { CalendarValidationError, getReportingDayBounds } from '../src/domain/calendar.ts';
import { tipsterPerformanceDateWindow } from '../src/domain/tipster-performance-window.ts';

test('Tipster performance dates include both complete reporting days', () => {
  const from = '2026-12-10', to = '2026-12-15';
  const window = tipsterPerformanceDateWindow(from, to);
  assert.deepEqual(window, {
    startInclusive: getReportingDayBounds(from).startInclusive,
    endExclusive: getReportingDayBounds(to).endExclusive,
  });
});

test('a single Tipster performance date resolves to that reporting day', () => {
  const date = '2026-12-17';
  assert.deepEqual(tipsterPerformanceDateWindow(date, date), getReportingDayBounds(date));
});

test('an omitted Tipster performance range preserves the legacy period filter', () => {
  assert.equal(tipsterPerformanceDateWindow(), null);
});

test('Tipster performance date ranges reject incomplete, inverted and oversized input', () => {
  assert.throws(() => tipsterPerformanceDateWindow('2026-12-10'), CalendarValidationError);
  assert.throws(() => tipsterPerformanceDateWindow('2026-12-16', '2026-12-10'), CalendarValidationError);
  assert.doesNotThrow(() => tipsterPerformanceDateWindow('2025-12-17', '2026-12-17'));
  assert.throws(() => tipsterPerformanceDateWindow('2025-12-16', '2026-12-17'), CalendarValidationError);
  assert.throws(() => tipsterPerformanceDateWindow('invalid', '2026-12-17'), CalendarValidationError);
});
