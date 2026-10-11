import assert from "node:assert/strict";
import test from "node:test";
import { diagnoseProgress, type DiagnosticInput } from "../shared/diagnostics.js";
import type { ProgressRun, ProgressEvent } from "../shared/types.js";

const now = Date.parse("2026-10-12T06:00:00.000Z");
const base = (events: ProgressEvent[] = []): ProgressRun => ({
  id: "test-run", title: "Process diagnostics", status: "running",
  percent: 50, phase: "検証", startedAt: new Date(now - 10_000).toISOString(),
  updatedAt: new Date(now).toISOString(), events,
});
const processEvent = (status: "running" | "completed" | "failed" | "cancelled", ageMs: number, requestId = "req-1"): ProgressEvent => ({
  id: crypto.randomUUID(), runId: "test-run", timestamp: new Date(now - ageMs).toISOString(),
  kind: "process", summary: status, app: "Workspace App",
  process: { requestId, command: "node", args: ["job.js"], status },
});
const input = (override: Partial<DiagnosticInput> = {}): DiagnosticInput => ({
  now, run: base(), browserOnline: true, consecutiveFailures: 0,
  lastProgressReadAt: now - 1000, ...override,
});
test("connection failures never imply external process stopped", () => {
  const diag = diagnoseProgress(input({ consecutiveFailures: 3, run: base([processEvent("running", 5000)]) }));
  assert.equal(diag.connection.state, "disconnected");
  assert.equal(diag.processes[0]?.evidence, "reported-running");
  assert.notEqual(diag.processes[0]?.evidence, "failed");
});
test("browser offline, unknown response, reconnecting and connected are distinct", () => {
  assert.equal(diagnoseProgress(input({ browserOnline: false })).connection.state, "offline");
  assert.equal(diagnoseProgress(input({ lastProgressReadAt: now - 20000 })).connection.state, "unknown");
  assert.equal(diagnoseProgress(input({ consecutiveFailures: 1 })).connection.state, "reconnecting");
  assert.equal(diagnoseProgress(input()).connection.state, "connected");
  assert.equal(diagnoseProgress(input({ lastProgressReadAt: undefined })).connection.state, "checking");
});
test("stale telemetry is not treated as evidence that execution stopped", () => {
  const diag = diagnoseProgress(input({ run: base([processEvent("running", 95_000)]) }));
  assert.equal(diag.connection.state, "connected");
  assert.equal(diag.activity.state, "stale");
  assert.equal(diag.processes[0]?.evidence, "unverified-running");
  assert.match(diag.processes[0]!.label, /未確認/);
});
test("only explicit process failure or cancellation is reported as such", () => {
  const run = base([processEvent("running", 100_000, "A"), processEvent("failed", 1000, "A"),
    processEvent("cancelled", 1000, "B"), processEvent("completed", 1000, "C")]);
  const diag = diagnoseProgress(input({ run }));
  assert.deepEqual(diag.processes.map(p => p.evidence), ["completed", "cancelled", "failed"]);
});
test("Progress's own recovery events cannot mask a stale work feed", () => {
  const work = processEvent("running", 105_000);
  const recovery: ProgressEvent = {
    id: crypto.randomUUID(), runId: "test-run", timestamp: new Date(now - 200).toISOString(),
    kind: "status", summary: "Progress 接続が回復しました。", app: "Progress Plugin",
  };
  const diag = diagnoseProgress(input({ run: base([work, recovery]) }));
  assert.equal(diag.activity.state, "stale");
});
test("terminal progress run and absent run are not confused with connection state", () => {
  const complete = base();
  complete.status = "completed";
  const a = diagnoseProgress(input({ run: complete }));
  assert.equal(a.activity.state, "terminal");
  assert.equal(a.connection.state, "connected");
  const b = diagnoseProgress(input({ run: null }));
  assert.equal(b.activity.state, "unselected");
});
