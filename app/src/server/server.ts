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
import { pendingInstructions } from "./workflow.js";
import type { ProgressRun } from "../shared/types.js";
import { MemoryProgressStore, type ProgressStore } from "./store.js";

const uiUri = "ui://progress/tray-v2.0.0.html";
// Continue serving the URI in the previously approved ChatGPT tool descriptor.
const supportedUiUris = ["ui://progress/tray-v0.6.1.html", "ui://progress/tray-v0.6.2.html", uiUri] as const;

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

// Views never reveal ownership tokens or operation receipts.
function publicRun(run: ProgressRun | null) {
  if (!run?.workflow) return run;
  const {lease: _lease, receipts: _receipts, ...workflow} = run.workflow;
  return {...run,workflow};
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
    version: "2.0.0",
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
      const run = runId ? await store.current(runId) : null;
      return toolResult({ run: publicRun(run), selectedRunId: runId ?? null }, summarize(run));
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
      const run = await store.start(input);
      return toolResult({ run: publicRun(run), instructions: run ? pendingInstructions(run) : [] }, summarize(run));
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
      const run = await store.append(runId, input);
      return toolResult({ run: publicRun(run), instructions: run ? pendingInstructions(run) : [] }, summarize(run));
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
      const run = await store.append(runId, {
        kind: "source",
        summary: summary ?? `${label} を参照しました。`,
        detail,
        app,
        source: { kind, label, uri },
      });
      return toolResult({ run: publicRun(run), instructions: run ? pendingInstructions(run) : [] }, summarize(run));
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
      const run = await store.append(runId, {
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
      return toolResult({ run: publicRun(run), instructions: run ? pendingInstructions(run) : [] }, summarize(run));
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
      const run = await store.current(runId);
      return toolResult({ run: publicRun(run), instructions: run ? pendingInstructions(run) : [] }, summarize(run));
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
      const run = await store.finish(runId, {
        status,
        summary,
        detail,
        percent,
        next,
      });
      return toolResult({ run: publicRun(run), instructions: run ? pendingInstructions(run) : [] }, summarize(run));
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
      const runs = await store.list(limit);
      return toolResult({ runs: runs.map(publicRun) }, `${runs.length} progress run(s)`);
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
      const instruction = await store.submitInstruction(runId, clientRequestId, text);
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
      const instructions = await store.instructions(runId);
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
      const instruction = await store.acknowledgeInstruction(runId, instructionId, status, note);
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
      const checkpoint = await store.saveCheckpoint(runId, input);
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
      const checkpoints = await store.checkpoints(runId);
      return toolResult({ checkpoints }, checkpoints.length + " checkpoint(s)");
    },
  );

  // v2 tools: stable run ID, explicit ownership and compact recovery data.
  const uuid = z.string().uuid();
  const stage = z.object({id:z.string().min(1).max(80),title:z.string().min(1).max(200),weight:z.number().int().min(1).max(100)});
  const compact = (run: ProgressRun, includeLease = false) => ({
    id:run.id,title:run.title,status:run.status,percent:run.percent,phase:run.phase,next:run.next,updatedAt:run.updatedAt,
    workflow:run.workflow ? { ...run.workflow, receipts:undefined, lease:includeLease ? run.workflow.lease : undefined } : undefined,
    instructions:pendingInstructions(run),
    checkpoint:run.checkpoints?.at(-1),
    legacyProcesses:run.workflow ? undefined : [...new Map(run.events.filter(e=>e.process).map(e=>[e.process!.requestId,e.process!])).values()].map(({requestId,taskId,status})=>({requestId,taskId,status})),
  });
  server.registerTool("progress.plan.start", {
    title:"Start planned work",description:"Create a v2 run with caller-generated stable UUID and weighted ordered stages. Retry same runId with identical plan. Use Progress step for every boundary. Only save publishable summaries; no credentials or raw transcripts.",
    inputSchema:z.object({runId:uuid,title:z.string().min(1).max(500),goal:z.string().min(1).max(2000),plan:z.array(stage).min(1).max(30),sessionRef:z.string().min(1).max(512).optional()})
  },async input=>{const run=await store.startPlanned(input);return toolResult({run:compact(run,true)},summarize(run))});
  server.registerTool("progress.step", {
    title:"Advance or reconcile work",description:"Atomic v2 transition with expected revision, lease and stable requestId. begin before action, complete only with observed evidence, ack actual instructions, pause with exact nextAction, resume only after external state reconciliation. Always inspect returned instructions before continuing. Stale revision requires sync; never replay an uncertain external write.",
    inputSchema:z.object({runId:uuid,requestId:uuid,revision:z.number().int().nonnegative(),lease:uuid.optional(),action:z.enum(["begin","complete","pause","resume","ack","record","replan"]),
      stageId:z.string().min(1).max(80).optional(),plan:z.array(stage).max(30).optional(),summary:z.string().min(1).max(500),evidence:z.string().min(1).max(2000).optional(),nextAction:z.string().min(1).max(500).optional(),context:z.string().max(2000).optional(),sessionRef:z.string().min(1).max(512).optional(),
      instructionId:uuid.optional(),instructionStatus:z.enum(["received","applied","rejected"]).optional(),
      process:z.object({requestId:z.string().min(1).max(256),taskId:z.string().min(1).max(256).optional(),state:z.enum(["running","completed","failed","unknown"])}).optional()})
  },async ({runId,...input})=>{const run=await store.step(runId,input);return toolResult({run:compact(run,true)},summarize(run))});
  server.registerTool("progress.sync",{title:"Sync owned work",description:"Read current revision and pending instructions for the current owner. A stale lease cannot sync.",inputSchema:z.object({runId:uuid,lease:uuid}),annotations:readonly},async ({runId,lease})=>{const run=await store.current(runId);if(!run?.workflow||run.workflow.lease!==lease)throw new Error("Stale lease; explicit restore required");return toolResult({run:compact(run,true)},summarize(run))});
  registerAppTool(server,"progress.restore.list",{
    title:"Find resumable work",description:"Explicit cross-chat recovery: list resumable runs, not automatically the latest. Match named project or ask to select if ambiguous.",
    inputSchema:z.object({query:z.string().max(200).optional(),limit:z.number().int().min(1).max(50).default(20)}),annotations:readonly,_meta:appMeta,
  },async ({query,limit})=>{const runs=(await store.listResumable(query,limit)).map(r=>({id:r.id,title:r.title,percent:r.percent,phase:r.phase,next:r.next,updatedAt:r.updatedAt,sessionRef:r.workflow?.sessionRef,workflowState:r.workflow?.state??"legacy"}));return toolResult({candidates:runs},runs.length+" resumable run(s)")});
  server.registerTool("progress.restore",{
    title:"Restore selected work",description:"Read one selected run for cross-chat recovery. Re-read current charter, linked session, actual repository and process receipts. Then use step resume with reconciliation evidence to acquire a new lease; do not assume old tasks failed or automatically replay. Legacy runs are read-only recovery context.",
    inputSchema:z.object({runId:uuid}),annotations:readonly
  },async ({runId})=>{const run=await store.current(runId);if(!run)throw new Error("Unknown progress run");return toolResult({run:compact(run)},summarize(run))});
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
