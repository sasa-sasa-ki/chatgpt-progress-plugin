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

const app = new App({ name: "Progress", version: "0.1.0" });

const titleEl = document.getElementById("title")!;
const statusEl = document.getElementById("status")!;
const percentEl = document.getElementById("percent")!;
const phaseEl = document.getElementById("phase")!;
const fillEl = document.getElementById("bar-fill") as HTMLElement;
const nextEl = document.getElementById("next")!;
const eventsEl = document.getElementById("events")!;
const emptyEl = document.getElementById("empty")!;
const refreshEl = document.getElementById("refresh") as HTMLButtonElement;

let activeRunId: string | undefined;
let pollHandle: number | undefined;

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

function render(run: ProgressRun | null): void {
  if (!run) {
    titleEl.textContent = "現在の作業";
    statusEl.textContent = "idle";
    percentEl.textContent = "0%";
    phaseEl.textContent = "待機中";
    fillEl.style.width = "0%";
    nextEl.textContent = "Progress run が開始されるとここに表示されます。";
    eventsEl.replaceChildren();
    emptyEl.hidden = false;
    activeRunId = undefined;
    return;
  }

  activeRunId = run.id;
  emptyEl.hidden = true;
  titleEl.textContent = run.title;
  statusEl.textContent = run.status;
  percentEl.textContent = `${run.percent}%`;
  phaseEl.textContent = run.phase;
  fillEl.style.width = `${run.percent}%`;
  nextEl.textContent = run.next ? `次: ${run.next}` : "次工程は未設定です。";

  const fragment = document.createDocumentFragment();
  for (const event of [...run.events].reverse()) {
    const item = document.createElement("li");
    item.className = "event";

    const meta = document.createElement("div");
    meta.className = "event-meta";
    meta.textContent = `${time(event)} · ${event.kind}`;

    const summary = document.createElement("p");
    summary.textContent = event.summary;

    item.append(meta, summary);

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

    fragment.append(item);
  }
  eventsEl.replaceChildren(fragment);
}

async function refresh(): Promise<void> {
  const result = await app.callServerTool({
    name: "progress.current",
    arguments: activeRunId ? { runId: activeRunId } : {},
  });
  render(extractRun(result));
}

function applyHostContext(context: McpUiHostContext): void {
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}

app.ontoolresult = (result) => {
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
  refresh().catch(console.error);
});

async function start(): Promise<void> {
  await app.connect();
  const context = app.getHostContext();
  if (context) applyHostContext(context);
  await refresh().catch(console.error);
  pollHandle = window.setInterval(() => {
    refresh().catch(console.error);
  }, 2000);
}

start().catch(console.error);
