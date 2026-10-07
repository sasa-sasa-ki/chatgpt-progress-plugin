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
