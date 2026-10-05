import assert from "node:assert/strict";
import test from "node:test";
import { MemoryProgressStore } from "./store.js";

test("start, append, finish preserves one progress timeline", () => {
  const store = new MemoryProgressStore();
  const started = store.start({
    title: "Plugin bootstrap",
    phase: "実装",
    percent: 20,
  });

  const updated = store.append(started.id, {
    kind: "finding",
    summary: "App contract prepared",
    percent: 60,
    next: "validate",
  });

  assert.equal(updated.percent, 60);
  assert.equal(updated.events.length, 2);
  assert.equal(store.current()?.id, started.id);

  const finished = store.finish(started.id, {
    status: "completed",
  });

  assert.equal(finished.status, "completed");
  assert.equal(finished.percent, 100);
  assert.equal(finished.events.length, 3);
});

test("terminal run rejects ordinary append", () => {
  const store = new MemoryProgressStore();
  const run = store.start({ title: "done" });
  store.finish(run.id, { status: "completed" });

  assert.throws(
    () =>
      store.append(run.id, {
        kind: "finding",
        summary: "late event",
      }),
    /terminal/,
  );
});
