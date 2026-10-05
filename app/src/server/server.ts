import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  sourceInputSchema,
  startInputSchema,
} from "../shared/contracts.js";
import type { ProgressRun } from "../shared/types.js";
import { MemoryProgressStore, type ProgressStore } from "./store.js";

const currentFile = fileURLToPath(import.meta.url);
const uiPath = path.resolve(path.dirname(currentFile), "../../ui/mcp-app.html");
const uiUri = "ui://progress/timeline-v1";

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
): McpServer {
  const server = new McpServer({
    name: "chatgpt-progress",
    title: "Progress",
    version: "0.1.0",
  });

  const appMeta = {
    ui: { resourceUri: uiUri },
    "openai/ui": { entrypoints: [{ type: "thread" }] },
  };

  registerAppTool(
    server,
    "progress.open",
    {
      title: "Open Progress",
      description: "Open the current Progress timeline beside the conversation.",
      inputSchema: currentInputSchema,
      annotations: readonly,
      _meta: appMeta,
    },
    async ({ runId }) => {
      const run = store.current(runId);
      return toolResult({ run }, summarize(run));
    },
  );

  server.registerTool(
    "progress.start",
    {
      title: "Start progress run",
      description: "Start a publishable work-progress run and return its runId.",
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
        "Record a publishable phase, action, finding, decision summary, or status event.",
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
    async ({ runId, kind, label, uri, summary }) => {
      const run = store.append(runId, {
        kind: "source",
        summary: summary ?? `${label} を参照`,
        source: { kind, label, uri },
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
    async ({ runId, status, summary, percent, next }) => {
      const run = store.finish(runId, {
        status,
        summary,
        percent,
        next,
      });
      return toolResult({ run }, summarize(run));
    },
  );

  registerAppTool(
    server,
    "progress.list",
    {
      title: "List progress runs",
      description: "List recent Progress runs for the mounted App.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: readonly,
      _meta: {
        ui: {
          resourceUri: uiUri,
          visibility: ["app"],
        },
      },
    },
    async ({ limit }) => {
      const runs = store.list(limit);
      return toolResult({ runs }, `${runs.length} progress run(s)`);
    },
  );

  registerAppResource(
    server,
    uiUri,
    uiUri,
    { mimeType: RESOURCE_MIME_TYPE },
    async (): Promise<ReadResourceResult> => {
      const html = await fs.readFile(uiPath, "utf8");
      return {
        contents: [
          {
            uri: uiUri,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: true,
                csp: {
                  connectDomains: [],
                  resourceDomains: [],
                },
              },
              "openai/ui": {
                preferredDisplayMode: "inline",
                availableDisplayModes: ["inline", "fullscreen"],
              },
            },
          },
        ],
      };
    },
  );

  return server;
}
