import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import {
  McpServer,
  type CallToolResult,
  type ReadResourceResult,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  currentInputSchema,
  eventInputSchema,
  finishInputSchema,
  processInputSchema,
  sourceInputSchema,
  startInputSchema,
  instructionSubmitSchema,
  instructionsSchema,
  instructionAckSchema,
  checkpointSaveSchema,
  checkpointsSchema,
} from "../shared/contracts.js";
import type { ProgressRun } from "../shared/types.js";
import { MemoryProgressStore, type ProgressStore } from "./store.js";

const uiUri = "ui://progress/tray-v0.6.2.html";
// Continue serving the URI in the previously approved ChatGPT tool descriptor.
const supportedUiUris = ["ui://progress/tray-v0.6.1.html", uiUri] as const;

const readonly = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};

function toolResult(
  data: Record<string, unknown>,
  fallback: string,
): CallToolResult {
  return {
    content: [{ type: "text", text: fallback }],
    structuredContent: data,
  };
}

function summarize(run: ProgressRun | null): string {
  if (!run) return "No progress run is available.";
  return `${run.percent}% · ${run.phase} · ${run.status} · ${run.title}`;
}

export function createProgressServer(
  store: ProgressStore = new MemoryProgressStore(),
  uiHtml = "<!doctype html><title>Progress</title>",
): McpServer {
  const server = new McpServer({
    name: "chatgpt-progress",
    title: "Progress",
    version: "0.6.2",
  });

  const appMeta = {
    ui: { resourceUri: uiUri },
    "openai/ui": { entrypoints: [{ type: "thread" }] },
  };

  // Widget-only helpers must not advertise a UI resource. Only progress.open
  // mounts the timeline; the UI invokes these helpers through callServerTool.
  const widgetOnlyMeta = { ui: { visibility: ["app"] } };

  registerAppTool(
    server,
    "progress.open",
    {
      title: "Open Progress",
      description: "Open the explicitly selected run. Without runId, do not show another chat's latest run.",
      inputSchema: currentInputSchema,
      annotations: readonly,
      _meta: appMeta,
    },
    async ({ runId }) => {
      const run = runId ? store.current(runId) : null;
      return toolResult({ run, selectedRunId: runId ?? null }, summarize(run));
    },
  );

  server.registerTool(
    "progress.start",
    {
      title: "Start progress run",
      description: "Start a publishable work-progress run. summary is a short user-facing sentence; detail may contain concise technical context.",
      inputSchema: startInputSchema,
    },
    async (input) => {
      const run = store.start(input);
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.event",
    {
      title: "Record progress event",
      description:
        "Record a publishable phase, action, finding, reasoning summary, decision, or status event. Keep summary natural for direct display; use detail for explainable context and app for the application used.",
      inputSchema: eventInputSchema,
    },
    async ({ runId, ...input }) => {
      const run = store.append(runId, input);
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.source",
    {
      title: "Record progress source",
      description:
        "Record a Web, GitHub, Workspace, file, or other source that materially informed the work.",
      inputSchema: sourceInputSchema,
    },
    async ({ runId, kind, label, uri, app, summary, detail }) => {
      const run = store.append(runId, {
        kind: "source",
        summary: summary ?? `${label} を参照しました。`,
        detail,
        app,
        source: { kind, label, uri },
      });
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.process",
    {
      title: "Record process state",
      description:
        "Record a Workspace/Development Toolkit process snapshot linked by requestId/taskId.",
      inputSchema: processInputSchema,
    },
    async ({
      runId,
      requestId,
      taskId,
      pid,
      command,
      args,
      status,
      exitCode,
      signal,
      stdout,
      stderr,
      app,
      summary,
      detail,
    }) => {
      const run = store.append(runId, {
        kind: "process",
        summary:
          summary ?? `${command} の状態を ${status} として記録しました。`,
        detail,
        app,
        process: {
          requestId,
          taskId,
          pid,
          command,
          args,
          status,
          exitCode,
          signal,
          stdout,
          stderr,
        },
      });
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.current",
    {
      title: "Read current progress",
      description: "Read one progress run or the most recently updated run.",
      inputSchema: currentInputSchema,
      annotations: readonly,
    },
    async ({ runId }) => {
      const run = store.current(runId);
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.finish",
    {
      title: "Finish progress run",
      description: "Mark a progress run completed, failed, or cancelled.",
      inputSchema: finishInputSchema,
    },
    async ({ runId, status, summary, detail, percent, next }) => {
      const run = store.finish(runId, {
        status,
        summary,
        detail,
        percent,
        next,
      });
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.list",
    {
      title: "List progress runs",
      description: "List recent Progress runs for the mounted App.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: readonly,
      _meta: widgetOnlyMeta,
    },
    async ({ limit }) => {
      const runs = store.list(limit);
      return toolResult({ runs }, `${runs.length} progress run(s)`);
    },
  );


  server.registerTool(
    "progress.instruction.submit",
    {
      title: "Add instruction from Progress UI",
      description: "Queue an additional instruction for the selected run without cancelling the ongoing conversation.",
      inputSchema: instructionSubmitSchema,
      _meta: widgetOnlyMeta,
    },
    async ({ runId, clientRequestId, text }) => {
      const instruction = store.submitInstruction(runId, clientRequestId, text);
      return toolResult({ instruction }, "Instruction queued; not yet received by the assistant.");
    },
  );

  server.registerTool(
    "progress.instructions",
    {
      title: "Read supplementary UI instructions",
      description: "Read instructions queued by the user in Progress UI for this specific run. Call at natural tool boundaries during a long task.",
      inputSchema: instructionsSchema,
      annotations: readonly,
    },
    async ({ runId }) => {
      const instructions = store.instructions(runId);
      return toolResult({ instructions }, instructions.filter((item) => item.status === "queued").length + " queued instruction(s)");
    },
  );

  server.registerTool(
    "progress.instruction.ack",
    {
      title: "Acknowledge a UI instruction",
      description: "Record when an instruction has actually been received, applied, or rejected. Never mark an instruction applied before executing it.",
      inputSchema: instructionAckSchema,
    },
    async ({ runId, instructionId, status, note }) => {
      const instruction = store.acknowledgeInstruction(runId, instructionId, status, note);
      return toolResult({ instruction }, "Instruction " + status);
    },
  );

  server.registerTool(
    "progress.checkpoint.save",
    {
      title: "Save resumable checkpoint",
      description: "Save a compact, explicit checkpoint for this run; include completed work, pending work, and exact next action.",
      inputSchema: checkpointSaveSchema,
    },
    async ({ runId, ...input }) => {
      const checkpoint = store.saveCheckpoint(runId, input);
      return toolResult({ checkpoint }, "Checkpoint saved");
    },
  );

  server.registerTool(
    "progress.checkpoint.list",
    {
      title: "Read checkpoints",
      description: "Retrieve checkpoints for an explicitly selected run to resume without mixing conversations.",
      inputSchema: checkpointsSchema,
      annotations: readonly,
    },
    async ({ runId }) => {
      const checkpoints = store.checkpoints(runId);
      return toolResult({ checkpoints }, checkpoints.length + " checkpoint(s)");
    },
  );

  for (const resourceUri of supportedUiUris) {
    registerAppResource(
      server,
      resourceUri,
      resourceUri,
      { mimeType: RESOURCE_MIME_TYPE },
      async (): Promise<ReadResourceResult> => ({
        contents: [{
          uri: resourceUri,
          mimeType: RESOURCE_MIME_TYPE,
          text: uiHtml,
          _meta: {
            ui: {
              prefersBorder: true,
              csp: {
                connectDomains: [],
                resourceDomains: [],
              },
            },
            "openai/ui": {
              preferredDisplayMode: "fullscreen",
              availableDisplayModes: ["fullscreen"],
            },
          },
        }],
      }),
    );
  }

  return server;
}
