import assert from "node:assert/strict";
import test from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createProgressServer } from "./server.js";
import { MemoryProgressStore } from "./store.js";
import type { ProgressRun } from "../shared/types.js";

const contentOf = (result: { structuredContent?: unknown }) =>
  result.structuredContent as { selectedRunId?: string | null; run?: ProgressRun | null } | undefined;

test("Progress App only selects an explicitly specified run in its UI", async (t) => {
  const store = new MemoryProgressStore();
  const server = createProgressServer(store);
  const client = new Client({ name: "progress-isolation-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const chatA = store.start({ title: "Chat A", percent: 15 });
  // updatedAt is millisecond precision; give each chat a distinct timestamp.
  await new Promise((resolve) => setTimeout(resolve, 10));
  const chatB = store.start({ title: "Chat B", percent: 40 });
  store.append(chatB.id, {
    kind: "action",
    summary: "Chat B updated",
    percent: 60,
  });

  const unselected = await client.callTool({
    name: "progress.open",
    arguments: {},
  });
  assert.equal(contentOf(unselected)?.selectedRunId, null);
  assert.equal(contentOf(unselected)?.run, null);

  const selectedA = await client.callTool({
    name: "progress.open",
    arguments: { runId: chatA.id },
  });
  assert.equal(contentOf(selectedA)?.selectedRunId, chatA.id);
  assert.deepEqual(contentOf(selectedA)?.run, store.current(chatA.id));

  const refreshedA = await client.callTool({
    name: "progress.current",
    arguments: { runId: chatA.id },
  });
  assert.deepEqual(contentOf(refreshedA)?.run, store.current(chatA.id));

  // The old global-latest diagnostic contract remains backward compatible,
  // but the chat UI must never use it to choose an active run.
  const latest = await client.callTool({
    name: "progress.current",
    arguments: {},
  });
  assert.equal(contentOf(latest)?.run?.id, chatB.id);
});


test("UI can queue instructions without taking over the conversation and MCP can acknowledge them", async (t) => {
  const store = new MemoryProgressStore();
  const server = createProgressServer(store);
  const client = new Client({ name: "progress-inbox-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const run = store.start({ title: "Continue coding" });
  const submitted = await client.callTool({
    name: "progress.instruction.submit",
    arguments: { runId: run.id, clientRequestId: crypto.randomUUID(), text: "Add one more test" },
  });
  assert.equal(submitted.isError, undefined);
  const message = (submitted.structuredContent as { instruction: { id: string; status: string } }).instruction;
  assert.equal(message.status, "queued");

  const polled = await client.callTool({ name: "progress.instructions", arguments: { runId: run.id } });
  assert.equal((polled.structuredContent as { instructions: unknown[] }).instructions.length, 1);
  const received = await client.callTool({
    name: "progress.instruction.ack",
    arguments: { runId: run.id, instructionId: message.id, status: "received" },
  });
  assert.equal((received.structuredContent as { instruction: { status: string } }).instruction.status, "received");
  const applied = await client.callTool({
    name: "progress.instruction.ack",
    arguments: { runId: run.id, instructionId: message.id, status: "applied", note: "Test added" },
  });
  assert.equal((applied.structuredContent as { instruction: { status: string } }).instruction.status, "applied");
  const saved = await client.callTool({
    name: "progress.checkpoint.save",
    arguments: { runId: run.id, summary: "Tests passed", nextAction: "Deploy", completed: ["tests"], pending: ["deploy"] },
  });
  assert.equal((saved.structuredContent as { checkpoint: { summary: string } }).checkpoint.summary, "Tests passed");
  const refreshed = await client.callTool({ name: "progress.current", arguments: { runId: run.id } });
  assert.equal(contentOf(refreshed)?.run?.instructions?.[0]?.status, "applied");
  assert.equal(contentOf(refreshed)?.run?.checkpoints?.length, 1);
});
