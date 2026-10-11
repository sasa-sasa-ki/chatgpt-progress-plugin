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
