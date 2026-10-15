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
    summary: "App contract の準備ができました。",
    detail: "shared ASDK gateway から Progress backend へ接続する前提を確認しました。",
    percent: 60,
    next: "validate",
  });

  assert.equal(updated.percent, 60);
  assert.equal(updated.events.length, 2);
  assert.equal(updated.events.at(-1)?.summary, "App contract の準備ができました。");
  assert.equal(
    updated.events.at(-1)?.detail,
    "shared ASDK gateway から Progress backend へ接続する前提を確認しました。",
  );
  assert.equal(store.current()?.id, started.id);

  const finished = store.finish(started.id, {
    status: "completed",
  });

  assert.equal(finished.status, "completed");
  assert.equal(finished.percent, 100);
  assert.equal(finished.events.length, 3);
});


test("process event preserves Workspace execution correlation", () => {
  const store = new MemoryProgressStore();
  const run = store.start({ title: "Process integration" });

  const updated = store.append(run.id, {
    kind: "process",
    summary: "node completed",
    process: {
      requestId: "req-process-1",
      taskId: "task-process-1",
      pid: 1234,
      command: "node",
      args: ["-e", "console.log('ok')"],
      status: "completed",
      exitCode: 0,
      signal: null,
      stdout: "ok\n",
      stderr: "",
    },
  });

  const event = updated.events.at(-1);
  assert.equal(event?.kind, "process");
  assert.equal(event?.process?.requestId, "req-process-1");
  assert.equal(event?.process?.command, "node");
  assert.deepEqual(event?.process?.args, ["-e", "console.log('ok')"]);
  assert.equal(event?.process?.exitCode, 0);
});

test("reasoning event preserves app attribution and detail", () => {
  const store = new MemoryProgressStore();
  const run = store.start({ title: "Reasoning visibility" });

  const updated = store.append(run.id, {
    kind: "reasoning",
    summary: "更新方法を比較しています。",
    detail: "現在run追跡と最新run取得を分離する方針を比較しました。",
    app: "Workspace App",
  });

  const event = updated.events.at(-1);
  assert.equal(event?.kind, "reasoning");
  assert.equal(event?.app, "Workspace App");
  assert.equal(
    event?.detail,
    "現在run追跡と最新run取得を分離する方針を比較しました。",
  );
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


test("independent instruction inboxes persist and enforce acknowledgement order", () => {
  const store = new MemoryProgressStore();
  const a = store.start({ title: "chat-a" });
  const b = store.start({ title: "chat-b" });
  const requestId = crypto.randomUUID();
  const item = store.submitInstruction(a.id, requestId, "Please prioritize the UI");
  assert.equal(item.status, "queued");
  assert.deepEqual(store.instructions(b.id), []);
  assert.equal(store.submitInstruction(a.id, requestId, item.text).id, item.id);
  assert.throws(() => store.submitInstruction(a.id, requestId, "conflicting"), /Conflicting/);
  assert.throws(() => store.acknowledgeInstruction(b.id, item.id, "received"), /Unknown/);
  assert.throws(() => store.acknowledgeInstruction(a.id, item.id, "applied"), /Invalid/);
  assert.equal(store.acknowledgeInstruction(a.id, item.id, "received").status, "received");
  assert.equal(store.acknowledgeInstruction(a.id, item.id, "applied", "Implemented").note, "Implemented");
  assert.throws(() => store.acknowledgeInstruction(a.id, item.id, "rejected"), /Invalid/);

  // Old production snapshots have neither the instructions nor checkpoints field.
  const restored = new MemoryProgressStore(50, 500, store.snapshot());
  assert.equal(restored.instructions(a.id)[0]?.status, "applied");
  assert.deepEqual(restored.instructions(b.id), []);

  store.finish(b.id, { status: "completed" });
  assert.throws(() => store.submitInstruction(b.id, crypto.randomUUID(), "late"), /completed/);
});

test("checkpoint survives snapshot restore and remains scoped to its run", () => {
  const store = new MemoryProgressStore();
  const a = store.start({ title: "A" });
  const b = store.start({ title: "B" });
  const checkpoint = store.saveCheckpoint(a.id, {
    summary: "Unit tests passed",
    completed: ["TypeScript build"],
    pending: ["Deploy Worker"],
    nextAction: "Run targeted CI",
    context: "Commit abc",
  });
  assert.equal(checkpoint.runId, a.id);
  assert.deepEqual(store.checkpoints(b.id), []);
  const restored = new MemoryProgressStore(50, 500, store.snapshot());
  assert.deepEqual(restored.checkpoints(a.id), [checkpoint]);
  assert.deepEqual(restored.checkpoints(b.id), []);
  store.finish(a.id, { status: "cancelled" });
  assert.throws(() => store.saveCheckpoint(a.id, {
    summary: "late", completed: [], pending: [], nextAction: "none",
  }), /completed/);
});

test("UI intervention can rebaseline progress down or up without erasing prior milestones", () => {
  const store = new MemoryProgressStore();
  const run = store.start({ title: "Changing scope", phase: "Final validation", percent: 90 });
  const reduced = store.append(run.id, {
    kind: "decision",
    summary: "Expanded scope after user instruction",
    detail: "New UI behavior requires validation.",
    phase: "Replanned",
    percent: 70,
    next: "Validate new behavior",
  });
  assert.equal(reduced.percent, 70);
  assert.equal(reduced.events[0]?.percent, 90);
  assert.equal(reduced.events.at(-1)?.percent, 70);
  const increased = store.append(run.id, {
    kind: "status",
    summary: "Removed unnecessary work",
    percent: 85,
    next: "Finish the remaining tests",
  });
  assert.equal(increased.percent, 85);
  assert.equal(increased.events.length, 3);
  assert.equal(increased.next, "Finish the remaining tests");
  assert.equal(store.current(run.id)?.events[1]?.summary, "Expanded scope after user instruction");
});


test("read-only operations never mark restored state for persistence", () => {
  const original = new MemoryProgressStore();
  const run = original.start({ title: "Read-only" });
  original.markPersisted();
  const restored = new MemoryProgressStore(50, 500, original.snapshot());
  assert.equal(restored.hasChanges, false);

  assert.equal(restored.current(run.id)?.id, run.id);
  assert.equal(restored.list().length, 1);
  assert.deepEqual(restored.instructions(run.id), []);
  assert.deepEqual(restored.checkpoints(run.id), []);
  restored.snapshot();
  assert.equal(restored.hasChanges, false);
});

test("state is persisted only after mutation and duplicate requests stay clean", () => {
  const store = new MemoryProgressStore();
  const run = store.start({ title: "Persist when changed" });
  assert.equal(store.hasChanges, true);
  store.markPersisted();
  assert.equal(store.hasChanges, false);
  store.append(run.id, { kind: "action", summary: "Changed" });
  assert.equal(store.hasChanges, true);
  store.markPersisted();

  const item = store.submitInstruction(run.id, "stable-id", "Review UI");
  assert.equal(store.hasChanges, true);
  store.markPersisted();
  assert.equal(store.submitInstruction(run.id, "stable-id", "Review UI").id, item.id);
  assert.equal(store.hasChanges, false);

  store.acknowledgeInstruction(run.id, item.id, "received");
  assert.equal(store.hasChanges, true);
  store.markPersisted();
  store.acknowledgeInstruction(run.id, item.id, "received");
  assert.equal(store.hasChanges, false);

  store.saveCheckpoint(run.id, { summary: "Stable", completed: [], pending: [], nextAction: "Continue" });
  assert.equal(store.hasChanges, true);
  store.markPersisted();
  store.finish(run.id, { status: "completed" });
  assert.equal(store.hasChanges, true);
  store.markPersisted();
  store.finish(run.id, { status: "completed" });
  assert.equal(store.hasChanges, false);
  assert.throws(() => store.append(run.id, { kind: "finding", summary: "late" }));
  assert.equal(store.hasChanges, false);
});
