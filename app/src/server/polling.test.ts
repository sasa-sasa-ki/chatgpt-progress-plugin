import assert from "node:assert/strict";
import test from "node:test";
import { progressPollDelayMs } from "../shared/polling.js";

const active = { visible: true, selected: true, running: true, failures: 0 };

test("economy is the default: 15s / 60s / 180s after inactivity", () => {
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0 }), 15_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 59_999 }), 15_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 60_000 }), 60_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 5 * 60_000 }), 180_000);
});

test("user can opt in to previous high-response polling without affecting manual refresh", () => {
  const responsive = { ...active, mode: "responsive" as const };
  assert.equal(progressPollDelayMs({ ...responsive, unchangedMs: 0 }), 5_000);
  assert.equal(progressPollDelayMs({ ...responsive, unchangedMs: 60_000 }), 15_000);
  assert.equal(progressPollDelayMs({ ...responsive, unchangedMs: 5 * 60_000 }), 60_000);
});

test("hidden, unselected, terminal runs never auto-poll", () => {
  for (const state of [
    { ...active, visible: false },
    { ...active, selected: false },
    { ...active, running: false },
  ]) assert.equal(progressPollDelayMs({ ...state, unchangedMs: 0 }), null);
});

test("network failures back off to at most 180s", () => {
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 1 }), 30_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 2 }), 60_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 3 }), 120_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 20 }), 180_000);
});
