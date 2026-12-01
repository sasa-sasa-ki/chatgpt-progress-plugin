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

test("Progress open and explicit recovery list mount the widget; UI-only helpers do not", async (t) => {
  const store = new MemoryProgressStore();
  const server = createProgressServer(store);
  const client = new Client({ name: "progress-widget-tools-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });

  const tools = (await client.listTools()).tools;
  const open = tools.find((tool) => tool.name === "progress.open");
  assert.equal((open?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri, "ui://progress/tray-v2.0.0.html");

  for (const name of ["progress.list", "progress.instruction.submit"]) {
    const helper = tools.find((tool) => tool.name === name);
    assert.ok(helper, name + " must be registered");
    const ui = (helper._meta as { ui?: { resourceUri?: string; visibility?: string[] } })?.ui;
    assert.deepEqual(ui?.visibility, ["app"]);
    assert.equal(ui?.resourceUri, undefined, name + " must not mount its own widget");
  }

  const running = store.start({ title: "Live intervention" });
  const submitted = await client.callTool({
    name: "progress.instruction.submit",
    arguments: { runId: running.id, clientRequestId: crypto.randomUUID(), text: "Continue with tests" },
  });
  assert.equal(submitted.isError, undefined);
  assert.equal(store.instructions(running.id)[0]?.text, "Continue with tests");
});

test("Repeated UI submission with same clientRequestId is idempotent across reconnect", async (t) => {
  const store = new MemoryProgressStore();
  const server = createProgressServer(store);
  const client = new Client({ name: "progress-intervention-retry-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });

  const runA = store.start({ title: "Active Chat" });
  const runB = store.start({ title: "Unrelated Chat" });
  const request = { runId: runA.id, clientRequestId: crypto.randomUUID(), text: "Pause after this file" };
  const first = await client.callTool({ name: "progress.instruction.submit", arguments: request });
  const second = await client.callTool({ name: "progress.instruction.submit", arguments: request });
  assert.equal(first.isError, undefined);
  assert.equal(second.isError, undefined);
  assert.deepEqual(first.structuredContent, second.structuredContent);
  assert.equal(store.instructions(runA.id).length, 1);
  assert.deepEqual(store.instructions(runB.id), []);

  const persisted = await client.callTool({ name: "progress.current", arguments: { runId: runA.id } });
  const saved = contentOf(persisted)?.run?.instructions?.[0];
  assert.equal(saved?.clientRequestId, request.clientRequestId);
  assert.equal(saved?.text, request.text);

  store.finish(runA.id, { status: "completed" });
  // A retry after the run finishes must resolve the existing request, not create another.
  const lateRetry = await client.callTool({ name: "progress.instruction.submit", arguments: request });
  assert.equal(lateRetry.isError, undefined);
  assert.equal(store.instructions(runA.id).length, 1);
  const newRequest = await client.callTool({
    name: "progress.instruction.submit",
    arguments: { ...request, clientRequestId: crypto.randomUUID() },
  });
  assert.equal(newRequest.isError, true);
});


test("Thread Tray metadata uses fullscreen and a versioned resource on a dedicated tool", async (t) => {
  const server = createProgressServer(new MemoryProgressStore());
  const client = new Client({ name: "progress-tray-contract", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const open = (await client.listTools()).tools.find(tool => tool.name === "progress.open");
  assert.ok(open);
  assert.equal((open._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri, "ui://progress/tray-v2.0.0.html");
  assert.deepEqual((open._meta as { "openai/ui"?: { entrypoints?: unknown[] } })["openai/ui"]?.entrypoints, [{ type: "thread" }]);
  const res = await client.readResource({ uri: "ui://progress/tray-v2.0.0.html" });
  const cached = await client.readResource({uri:"ui://progress/tray-v0.6.2.html"});
  assert.equal(cached.contents[0]?.mimeType,res.contents[0]?.mimeType);
  // Previously approved descriptors may still request the 0.6.1 URI.
  const legacy = await client.readResource({ uri: "ui://progress/tray-v0.6.1.html" });
  assert.equal(legacy.contents[0]?.uri, "ui://progress/tray-v0.6.1.html");
  assert.equal(legacy.contents[0]?.mimeType, res.contents[0]?.mimeType);
  assert.equal(
    "text" in legacy.contents[0] && legacy.contents[0].text,
    "text" in res.contents[0] && res.contents[0].text,
  );

  const content = res.contents[0];
  assert.ok(content && "text" in content && typeof content.text === "string");
  const view = (content._meta as { "openai/ui"?: { preferredDisplayMode?: string; availableDisplayModes?: string[] } })?.["openai/ui"];
  assert.equal(view?.preferredDisplayMode, "fullscreen");
  assert.deepEqual(view?.availableDisplayModes, ["fullscreen"]);
});

test("v2 MCP recovery list, hidden lease, sync, instruction gate and takeover", async t=>{
  const server=createProgressServer(new MemoryProgressStore());
  const client=new Client({name:"v2-mcp",version:"1.0.0"});
  const [ct,st]=InMemoryTransport.createLinkedPair();
  await server.connect(st);await client.connect(ct);
  t.after(async()=>{await client.close();await server.close()});
  const runId=crypto.randomUUID();
  const started=await client.callTool({name:"progress.plan.start",arguments:{runId,title:"Virtual Engine",goal:"Optimize",plan:[{id:"a",title:"Inspect",weight:100}]}});
  const owner=contentOf(started)?.run?.workflow;
  assert.ok(owner?.lease);
  const candidates=await client.callTool({name:"progress.restore.list",arguments:{query:"Virtual"}});
  assert.equal((candidates.structuredContent as {candidates:{id:string}[]}).candidates[0].id,runId);
  const viewed=await client.callTool({name:"progress.open",arguments:{runId}});
  assert.equal(contentOf(viewed)?.run?.workflow?.lease,undefined);
  const restore=await client.callTool({name:"progress.restore",arguments:{runId}});
  assert.equal(contentOf(restore)?.run?.workflow?.lease,undefined);
  const takeover=await client.callTool({name:"progress.step",arguments:{runId,revision:owner.revision,requestId:crypto.randomUUID(),action:"resume",summary:"resume",evidence:"actual state checked",nextAction:"inspect"}});
  assert.notEqual(contentOf(takeover)?.run?.workflow?.lease,owner.lease);
  const stale=await client.callTool({name:"progress.sync",arguments:{runId,lease:owner.lease}});
  assert.equal(stale.isError,true);
});
