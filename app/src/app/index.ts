import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/client";
import type { ProgressEvent, ProgressRun } from "../shared/types.js";
import "./style.css";

const app = new App(
  { name: "Progress", version: "0.2.2" },
  { availableDisplayModes: ["inline", "pip"] },
);

const titleEl = document.getElementById("title")!;
const connectionEl = document.getElementById("connection")!;
const statusEl = document.getElementById("status")!;
const percentEl = document.getElementById("percent")!;
const phaseEl = document.getElementById("phase")!;
const fillEl = document.getElementById("bar-fill") as HTMLElement;
const nextEl = document.getElementById("next")!;
const eventsEl = document.getElementById("events")!;
const nextDecisionEl = document.getElementById("next-decision")!;
const nextDecisionTextEl = document.getElementById("next-decision-text")!;
const emptyEl = document.getElementById("empty")!;
const refreshEl = document.getElementById("refresh") as HTMLButtonElement;

let activeRunId: string | undefined;
let pollHandle: number | undefined;
let renderedRunId: string | undefined;
let knownEventIds = new Set<string>();
let consecutiveHeartbeatFailures = 0;
let lastHeartbeatSuccess: Date | undefined;

function extractRun(result: CallToolResult): ProgressRun | null {
  const data = result.structuredContent as { run?: ProgressRun | null } | undefined;
  return data?.run ?? null;
}

function time(event: ProgressEvent): string {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(event.timestamp));
}

function heartbeatTime(value: Date): string {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(value);
}

function updateConnectionIndicator(): void {
  connectionEl.classList.remove("is-connected", "is-reconnecting", "is-disconnected", "is-connecting");

  if (consecutiveHeartbeatFailures === 0 && lastHeartbeatSuccess) {
    connectionEl.classList.add("is-connected");
    connectionEl.textContent = `接続中 · ${heartbeatTime(lastHeartbeatSuccess)}`;
    return;
  }

  if (consecutiveHeartbeatFailures >= 3) {
    connectionEl.classList.add("is-disconnected");
    connectionEl.textContent = lastHeartbeatSuccess
      ? `切断 · 最終 ${heartbeatTime(lastHeartbeatSuccess)}`
      : "切断";
    return;
  }

  if (consecutiveHeartbeatFailures > 0) {
    connectionEl.classList.add("is-reconnecting");
    connectionEl.textContent = lastHeartbeatSuccess
      ? `再接続中 · 最終 ${heartbeatTime(lastHeartbeatSuccess)}`
      : "再接続中";
    return;
  }

  connectionEl.classList.add("is-connecting");
  connectionEl.textContent = "接続確認中";
}

function markHeartbeatSuccess(): number {
  const recoveredFailures = consecutiveHeartbeatFailures;
  consecutiveHeartbeatFailures = 0;
  lastHeartbeatSuccess = new Date();
  updateConnectionIndicator();
  return recoveredFailures;
}

function markHeartbeatFailure(): void {
  consecutiveHeartbeatFailures += 1;
  updateConnectionIndicator();
}

function typewrite(element: HTMLElement, text: string): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    element.textContent = text;
    return;
  }

  const characters = Array.from(text);
  let index = 0;
  element.textContent = "";
  element.classList.add("typewriter-active");

  const step = (): void => {
    if (!element.isConnected) return;
    index += 1;
    element.textContent = characters.slice(0, index).join("");
    if (index < characters.length) {
      window.setTimeout(step, 16);
      return;
    }
    element.classList.remove("typewriter-active");
  };

  window.setTimeout(step, 20);
}

function render(run: ProgressRun | null): void {
  if (!run) {
    titleEl.textContent = "現在の作業";
    statusEl.textContent = "idle";
    percentEl.textContent = "0%";
    phaseEl.textContent = "待機中";
    fillEl.style.width = "0%";
    nextEl.textContent = "Progress run が開始されるとここに表示されます。";
    nextDecisionTextEl.textContent = "次の判断を待っています。";
    nextDecisionEl.classList.remove("is-active");
    eventsEl.replaceChildren();
    emptyEl.hidden = false;
    activeRunId = undefined;
    renderedRunId = undefined;
    knownEventIds.clear();
    return;
  }

  const firstRenderForRun = renderedRunId !== run.id;
  if (firstRenderForRun) {
    renderedRunId = run.id;
    knownEventIds = new Set(run.events.map((event) => event.id));
  }

  activeRunId = run.id;
  emptyEl.hidden = true;
  titleEl.textContent = run.title;
  statusEl.textContent = run.status;
  percentEl.textContent = `${run.percent}%`;
  phaseEl.textContent = run.phase;
  fillEl.style.width = `${run.percent}%`;
  nextEl.textContent = run.next ? `次: ${run.next}` : "次工程は未設定です。";
  if (run.status === "running") {
    nextDecisionTextEl.textContent = run.next ?? "次の判断を待っています。";
    nextDecisionEl.classList.add("is-active");
  } else {
    nextDecisionTextEl.textContent = "この作業は完了しました。";
    nextDecisionEl.classList.remove("is-active");
  }

  const fragment = document.createDocumentFragment();
  for (const event of [...run.events].reverse()) {
    const item = document.createElement("li");
    item.className = event.kind === "decision" ? "event event-decision" : "event";

    const meta = document.createElement("div");
    meta.className = "event-meta";
    meta.textContent = `${time(event)} · ${event.kind}`;

    const summary = document.createElement(event.kind === "decision" ? "h3" : "p");
    summary.className = event.kind === "decision" ? "event-summary event-summary-decision" : "event-summary";
    const shouldTypewrite = !firstRenderForRun && !knownEventIds.has(event.id);
    if (shouldTypewrite) {
      typewrite(summary, event.summary);
    } else {
      summary.textContent = event.summary;
    }

    item.append(meta, summary);

    if (event.detail) {
      if (event.kind === "decision") {
        const disclosure = document.createElement("details");
        disclosure.className = "decision-detail";

        const disclosureSummary = document.createElement("summary");
        disclosureSummary.textContent = "判断理由を表示";

        const detail = document.createElement("p");
        detail.className = "event-detail";
        detail.textContent = event.detail;

        disclosure.append(disclosureSummary, detail);
        item.append(disclosure);
      } else {
        const detail = document.createElement("p");
        detail.className = "event-detail";
        detail.textContent = event.detail;
        item.append(detail);
      }
    }

    if (event.source?.uri) {
      const source = document.createElement("button");
      source.type = "button";
      source.className = "source-link";
      source.textContent = event.source.label;
      source.addEventListener("click", () => {
        app.openLink({ url: event.source!.uri! }).catch(console.error);
      });
      item.append(source);
    } else if (event.source) {
      const source = document.createElement("span");
      source.className = "source-label";
      source.textContent = event.source.label;
      item.append(source);
    }

    if (event.process) {
      const process = document.createElement("pre");
      process.className = "process-detail";
      const parts = [
        `requestId: ${event.process.requestId}`,
        event.process.taskId ? `taskId: ${event.process.taskId}` : undefined,
        event.process.pid !== undefined ? `pid: ${event.process.pid ?? "n/a"}` : undefined,
        `status: ${event.process.status}`,
        `command: ${event.process.command}${event.process.args.length > 0 ? ` ${event.process.args.join(" ")}` : ""}`,
        event.process.exitCode !== undefined ? `exitCode: ${event.process.exitCode ?? "n/a"}` : undefined,
        event.process.signal !== undefined ? `signal: ${event.process.signal ?? "n/a"}` : undefined,
        event.process.stdout ? `stdout:\n${event.process.stdout}` : undefined,
        event.process.stderr ? `stderr:\n${event.process.stderr}` : undefined,
      ].filter((value): value is string => Boolean(value));
      process.textContent = parts.join("\n");
      item.append(process);
    }

    fragment.append(item);
  }
  for (const event of run.events) knownEventIds.add(event.id);
  eventsEl.replaceChildren(fragment);
}

async function refresh(): Promise<void> {
  try {
    const result = await app.callServerTool({
      name: "progress.current",
      arguments: activeRunId ? { runId: activeRunId } : {},
    });
    const run = extractRun(result);
    const recoveredFailures = markHeartbeatSuccess();
    render(run);

    if (recoveredFailures > 0 && run?.status === "running") {
      void app.callServerTool({
        name: "progress.event",
        arguments: {
          runId: run.id,
          kind: "status",
          summary: "Progress 接続が回復しました。",
          detail: `${recoveredFailures} 回のheartbeat失敗後に接続が復旧しました。`,
          phase: run.phase,
          percent: run.percent,
          next: run.next,
          status: run.status,
        },
      }).catch((error) => console.warn("Failed to record Progress recovery event.", error));
    }
  } catch (error) {
    markHeartbeatFailure();
    if (consecutiveHeartbeatFailures === 1 || consecutiveHeartbeatFailures === 3) {
      console.warn("Progress heartbeat failed.", error);
    }
  }
}

function applyHostContext(context: McpUiHostContext): void {
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}

async function requestPreferredDisplayMode(
  context: McpUiHostContext | undefined,
): Promise<void> {
  if (!context?.availableDisplayModes?.includes("pip")) return;

  try {
    await app.requestDisplayMode({ mode: "pip" });
  } catch (error) {
    console.warn("Progress host did not accept pip display mode.", error);
  }
}

app.ontoolresult = (result) => {
  markHeartbeatSuccess();
  const run = extractRun(result);
  if (run) render(run);
};
app.onhostcontextchanged = applyHostContext;
app.onerror = console.error;
app.onteardown = async () => {
  if (pollHandle !== undefined) window.clearInterval(pollHandle);
  return {};
};

refreshEl.addEventListener("click", () => {
  void refresh();
});

window.addEventListener("offline", () => {
  consecutiveHeartbeatFailures = Math.max(consecutiveHeartbeatFailures, 3);
  updateConnectionIndicator();
});

window.addEventListener("online", () => {
  if (consecutiveHeartbeatFailures > 0) {
    consecutiveHeartbeatFailures = 1;
    updateConnectionIndicator();
  }
  void refresh();
});

async function start(): Promise<void> {
  updateConnectionIndicator();
  await app.connect();
  const context = app.getHostContext();
  if (context) applyHostContext(context);
  await requestPreferredDisplayMode(context);
  await refresh();
  pollHandle = window.setInterval(() => {
    void refresh();
  }, 2000);
}

start().catch((error) => {
  consecutiveHeartbeatFailures = 3;
  updateConnectionIndicator();
  console.error(error);
});
