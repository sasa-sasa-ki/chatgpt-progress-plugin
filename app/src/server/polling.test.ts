import assert from "node:assert/strict";
import test from "node:test";
import { progressPollDelayMs } from "../shared/polling.js";

const active = { visible: true, selected: true, running: true, failures: 0 };

test("a selected active run remains responsive after an update", () => {
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0 }), 5_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 59_999 }), 5_000);
});

test("idle runs progressively reduce requests without losing manual refresh", () => {
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 60_000 }), 15_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 5 * 60_000 }), 60_000);
});

test("hidden, unselected and terminal runs never auto-poll", () => {
  for (const state of [
    { ...active, visible: false },
    { ...active, selected: false },
    { ...active, running: false },
  ]) {
    assert.equal(progressPollDelayMs({ ...state, unchangedMs: 0 }), null);
  }
});

test("connection failures back off instead of retrying at full speed", () => {
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 1 }), 15_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 2 }), 30_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 3 }), 60_000);
  assert.equal(progressPollDelayMs({ ...active, unchangedMs: 0, failures: 20 }), 60_000);
});
