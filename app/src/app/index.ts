import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/client";
import type { ProgressEvent, ProgressRun, ProgressInstruction } from "../shared/types.js";
import { diagnoseProgress } from "../shared/diagnostics.js";
import { progressPollDelayMs } from "../shared/polling.js";
import "./style.css";

const app = new App(
  { name: "Progress", version: "2.0.0" },
  { availableDisplayModes: ["fullscreen"] },
);

const titleEl = document.getElementById("title")!;
const connectionEl = document.getElementById("connection")!;
const statusEl = document.getElementById("status")!;
const percentEl = document.getElementById("percent")!;
const phaseEl = document.getElementById("phase")!;
const fillEl = document.getElementById("bar-fill") as HTMLElement;
const nextEl = document.getElementById("next")!;
const activeStepEl = document.getElementById("active-step")!;
const compactThoughtEl = document.getElementById("compact-thought")!;
const viewModeToggleEl = document.getElementById("view-mode-toggle") as HTMLButtonElement;
const timelineToggleEl = document.getElementById("timeline-toggle") as HTMLButtonElement;
const timelineBodyEl = document.getElementById("timeline-body")!;
const sessionStartEl = document.getElementById("session-start") as HTMLButtonElement;
const sessionFeedbackEl = document.getElementById("session-feedback")!;
const eventsEl = document.getElementById("events")!;
const appsEl = document.getElementById("apps")!;
const nextDecisionEl = document.getElementById("next-decision")!;
const nextDecisionTextEl = document.getElementById("next-decision-text")!;
const emptyEl = document.getElementById("empty")!;
const refreshEl = document.getElementById("refresh") as HTMLButtonElement;
const liveAgeEl = document.getElementById("live-age")!;
const liveStateEl = document.getElementById("live-state")!;
const liveProcessesEl = document.getElementById("live-processes")!;
const diagnosticConnectionEl = document.getElementById("diagnostic-connection")!;
const diagnosticActivityEl = document.getElementById("diagnostic-activity")!;
const diagnosticProcessEl = document.getElementById("diagnostic-process")!;
const diagnosticExplanationEl = document.getElementById("diagnostic-explanation")!;
const diagnosticRecheckEl = document.getElementById("diagnostic-recheck") as HTMLButtonElement;
const refreshModeEl = document.getElementById("refresh-mode") as HTMLSelectElement;
const instructionsEl = document.getElementById("instructions")!;
const instructionSummaryEl = document.getElementById("instruction-summary")!;
const instructionFormEl = document.getElementById("instruction-form") as HTMLFormElement;
const instructionTextEl = document.getElementById("instruction-text") as HTMLTextAreaElement;
const instructionSubmitEl = document.getElementById("instruction-submit") as HTMLButtonElement;
const instructionFeedbackEl = document.getElementById("instruction-feedback")!;
const checkpointEl = document.getElementById("checkpoint-current")!;
const restorePanel = document.getElementById("restore-candidates")!;
const restoreList = document.getElementById("restore-list")!;
const restoreFeedback = document.getElementById("restore-feedback")!;
const workflowPlan = document.getElementById("workflow-plan")!;
const checkpointSaveEl = document.getElementById("checkpoint-save") as HTMLButtonElement;
const checkpointFeedbackEl = document.getElementById("checkpoint-feedback")!;
let visibleRun: ProgressRun | null = null;
let isCompact = true;
let timelineExpanded = true;
let sessionRequestInFlight = false;
const sessionRequestPrefix = "【正本session開始依頼 / Progress UI】";
let pendingSessionRequest: { runId: string; text: string; clientRequestId: string } | null = null;

function updateViewMode(): void {
  document.body.classList.toggle("is-compact", isCompact);
  viewModeToggleEl.textContent = isCompact ? "詳細を開く" : "コンパクト";
  viewModeToggleEl.setAttribute("aria-expanded", String(!isCompact));
}

function updateTimelineVisibility(): void {
  timelineBodyEl.hidden = !timelineExpanded;
  timelineToggleEl.textContent = timelineExpanded ? "閉じる" : "開く";
  timelineToggleEl.setAttribute("aria-expanded", String(timelineExpanded));
}

function renderCurrentActivity(run: ProgressRun | null): void {
  if (!run) {
    activeStepEl.textContent = "作業の開始を確認しています。";
    compactThoughtEl.textContent = "作業報告はまだありません。";
    return;
  }
  const recent = [...run.events].reverse();
  const activity = recent.find((event) => ["action", "reasoning", "source", "phase"].includes(event.kind));
  const insight = recent.find((event) => ["reasoning", "decision", "finding"].includes(event.kind));
  activeStepEl.textContent = run.status === "running"
    ? `最新の作業報告: ${activity?.summary ?? run.phase} / 次: ${run.next ?? "未設定"}`
    : `作業状態: ${run.status} / 最終報告: ${activity?.summary ?? run.phase}`;
  compactThoughtEl.textContent = insight?.summary ?? activity?.summary ?? run.phase;
}

function renderSessionRequest(run: ProgressRun | null): void {
  const prior = [...(run?.instructions ?? [])].reverse().find((item) => item.text.startsWith(sessionRequestPrefix));
  if (run?.workflow?.sessionRef) { sessionStartEl.disabled=true; sessionFeedbackEl.textContent="正本session連携済み: "+run.workflow.sessionRef; return; }
  sessionStartEl.disabled = sessionRequestInFlight || !run || run.status !== "running"
    || prior?.status === "queued" || prior?.status === "received" || prior?.status === "applied";
  sessionFeedbackEl.textContent = !run ? "進捗未選択"
    : prior?.status === "queued" ? "依頼保存済み・AI確認待ち"
      : prior?.status === "received" ? "確認済み・正本反映待ち"
      : prior?.status === "applied" ? "正本への反映が報告されました"
      : prior?.status === "rejected" ? "反映不可: " + (prior.note ?? "再依頼できます")
      : run.status !== "running" ? "終了した作業です" : "チェックポイントとは別に開始を依頼します";
}

async function requestCanonicalSession(): Promise<void> {
  const run = visibleRun;
  if (!run || run.id !== pinnedRunId || run.status !== "running" || sessionRequestInFlight) return;
  const text = sessionRequestPrefix +
    ` 「${run.title}」の作業sessionをmemorizer-dataの現行規約で開始してください。現行正本の確認後に保存し、実際の保存完了を確認してからこの指示をappliedにしてください。runId: ${run.id}。現在の工程: ${run.phase}。次工程: ${run.next ?? "未設定"}。`;
  const request = pendingSessionRequest?.runId === run.id
    ? pendingSessionRequest
    : { runId: run.id, clientRequestId: crypto.randomUUID(), text };
  pendingSessionRequest = request;
  sessionRequestInFlight = true;
  sessionStartEl.disabled = true;
  sessionFeedbackEl.textContent = "開始依頼を保存中…";
  try {
    const result = await app.callServerTool({ name: "progress.instruction.submit", arguments: request });
    const saved = (result.structuredContent as { instruction?: ProgressInstruction } | undefined)?.instruction;
    if (result.isError || saved?.clientRequestId !== request.clientRequestId) {
      throw new Error("Session request not confirmed");
    }
    pendingSessionRequest = null;
    sessionFeedbackEl.textContent = "依頼を保存しました。正本への書込はAI確認後です。";
    await refresh();
  } catch (error) {
    sessionFeedbackEl.textContent = "保存確認ができません。再クリックで同じ依頼IDを再試行します。";
    console.warn("Canonical session request not confirmed", error);
  } finally {
    sessionRequestInFlight = false;
    renderSessionRequest(visibleRun);
  }
}
type InstructionRequest = { runId: string; text: string; clientRequestId: string };
let retryInstruction: InstructionRequest | null = null;
let instructionInFlight = false;

let pinnedRunId: string | undefined;
let refreshMode: "economy" | "responsive" = "economy";
let pollHandle: number | undefined;
let uiClockHandle: number | undefined;
let lastObservedChangeAt = Date.now();
let renderedRunId: string | undefined;
let lastRenderedUpdatedAt: string | undefined;
let knownEventIds = new Set<string>();
const eventElements = new Map<string, HTMLLIElement>();
let consecutiveHeartbeatFailures = 0;
let lastHeartbeatSuccess: Date | undefined;
let refreshInFlight = false;
let lastNextDecisionText: string | undefined;
let refreshSequence = 0;
let lastAppliedRefreshSequence = 0;

function extractRun(result: CallToolResult): ProgressRun | null {
  const data = result.structuredContent as { run?: ProgressRun | null } | undefined;
  return Array.isArray(data?.run?.events) ? data.run : null;
}

function time(event: ProgressEvent): string {
  return new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(event.timestamp));
}

function kindLabel(kind: ProgressEvent["kind"]): string {
  switch (kind) {
    case "phase": return "工程";
    case "source": return "参照";
    case "process": return "処理";
    case "action": return "操作";
    case "finding": return "発見";
    case "reasoning": return "思考要約";
    case "decision": return "決定";
    case "status": return "状態";
  }
}

function inferredApp(event: ProgressEvent): string | undefined {
  if (event.app) return event.app;

  if (event.source) {
    switch (event.source.kind) {
      case "web": return "Web";
      case "github": return "GitHub";
      case "workspace": return "Workspace App";
      case "file": return "Files";
      case "other": return "外部アプリ";
    }
  }

  if (event.process) return "Workspace / Toolkit";
  return undefined;
}

const diagnostics = () => diagnoseProgress({
  run: visibleRun,
  browserOnline: navigator.onLine,
  consecutiveFailures: consecutiveHeartbeatFailures,
  lastProgressReadAt: lastHeartbeatSuccess?.getTime(),
  connectionStaleAfterMs: refreshMode === "economy" ? 210_000 : 90_000,
  now: Date.now(),
});

function updateConnectionIndicator(): void {
  const connection = diagnostics().connection;
  connectionEl.classList.remove("is-connected", "is-reconnecting", "is-disconnected", "is-connecting");
  const className = connection.state === "connected" ? "is-connected"
    : connection.state === "offline" || connection.state === "disconnected" ? "is-disconnected"
      : connection.state === "checking" ? "is-connecting" : "is-reconnecting";
  connectionEl.classList.add(className);
  connectionEl.textContent = connection.label;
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
  if (characters.length === 0) {
    element.textContent = "";
    return;
  }

  const delay = Math.max(10, Math.min(24, Math.round(650 / characters.length)));
  let index = 0;
  element.textContent = "";
  element.classList.add("typewriter-active");

  const step = (): void => {
    if (!element.isConnected) return;
    index += 1;
    element.textContent = characters.slice(0, index).join("");
    if (index < characters.length) {
      window.setTimeout(step, delay);
      return;
    }
    element.classList.remove("typewriter-active");
  };

  window.setTimeout(step, 24);
}

function animateDecisionSurface(): void {
  nextDecisionEl.classList.remove("decision-update");
  window.requestAnimationFrame(() => {
    nextDecisionEl.classList.add("decision-update");
  });
}

function renderApps(run: ProgressRun): void {
  const names: string[] = [];
  const seen = new Set<string>();

  for (const event of [...run.events].reverse()) {
    const name = inferredApp(event);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
    if (names.length >= 6) break;
  }

  if (names.length === 0) {
    const empty = document.createElement("span");
    empty.className = "app-empty";
    empty.textContent = "未記録";
    appsEl.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const name of names) {
    const chip = document.createElement("span");
    chip.className = "app-chip";
    chip.textContent = name;
    fragment.append(chip);
  }
  appsEl.replaceChildren(fragment);
}

function render(run: ProgressRun | null): void {
  // Ignore an out-of-order response before updating any UI sections.
  if (run && renderedRunId === run.id && lastRenderedUpdatedAt && run.updatedAt < lastRenderedUpdatedAt) return;
  if (run?.workflow && visibleRun?.id === run.id && visibleRun.workflow && run.workflow.revision < visibleRun.workflow.revision) return;
  visibleRun = run;
  workflowPlan.replaceChildren();
  workflowPlan.hidden = !run?.workflow;
  for (const stage of run?.workflow?.stages ?? []) {
    const item=document.createElement("li");
    item.textContent=(stage.state==="completed"?"✓ ":stage.state==="running"?"● ":"○ ")+stage.title;
    item.dataset.state=stage.state; workflowPlan.append(item);
  }
  renderLive();
  renderInstructions(run);
  renderCurrentActivity(run);
  renderSessionRequest(run);
  if (!run) {
    titleEl.textContent = "現在の作業";
    statusEl.textContent = "idle";
    percentEl.textContent = "0%";
    phaseEl.textContent = "待機中";
    fillEl.style.width = "0%";
    nextEl.textContent = "Progress run が開始されるとここに表示されます。";
    nextDecisionTextEl.textContent = "次の判断を待っています。";
    nextDecisionEl.classList.remove("is-active", "decision-update");
    appsEl.textContent = "未記録";
    eventsEl.replaceChildren();
    emptyEl.hidden = false;
    renderedRunId = undefined;
    lastRenderedUpdatedAt = undefined;
    knownEventIds.clear();
    eventElements.clear();
    lastNextDecisionText = undefined;
    return;
  }

  // Discard an older polling response if a newer tool event was already rendered.
  if (renderedRunId === run.id && lastRenderedUpdatedAt && run.updatedAt < lastRenderedUpdatedAt) {
    return;
  }

  const firstRenderForRun = renderedRunId !== run.id;
  if (firstRenderForRun || lastRenderedUpdatedAt !== run.updatedAt) {
    lastObservedChangeAt = Date.now();
  }
  if (firstRenderForRun) {
    renderedRunId = run.id;
    eventsEl.replaceChildren();
    eventElements.clear();
    knownEventIds.clear();
    lastNextDecisionText = undefined;
  }
  lastRenderedUpdatedAt = run.updatedAt;
  emptyEl.hidden = true;
  titleEl.textContent = run.title;
  statusEl.textContent = run.workflow?.state === "paused" ? "中断" : run.status;
  percentEl.textContent = `${run.percent}%`;
  phaseEl.textContent = run.phase;
  fillEl.style.width = `${run.percent}%`;
  nextEl.textContent = run.next ? `次: ${run.next}` : "次工程は未設定です。";
  renderApps(run);

  const nextDecisionText = run.status === "running"
    ? run.next ?? "次の判断を待っています。"
    : "この作業は完了しました。";

  if (run.status === "running") {
    nextDecisionEl.classList.add("is-active");
  } else {
    nextDecisionEl.classList.remove("is-active");
  }

  if (nextDecisionText !== lastNextDecisionText) {
    typewrite(nextDecisionTextEl, nextDecisionText);
    animateDecisionSurface();
    lastNextDecisionText = nextDecisionText;
  } else {
    nextDecisionTextEl.textContent = nextDecisionText;
  }

  const latestEventId = run.events.at(-1)?.id;
  const followedLatest = eventsEl.scrollHeight - eventsEl.scrollTop - eventsEl.clientHeight < 50;
  const presentIds = new Set(run.events.map((event) => event.id));

  for (const [id, element] of eventElements) {
    if (presentIds.has(id)) continue;
    element.remove();
    eventElements.delete(id);
    knownEventIds.delete(id);
  }

  // Preserve existing nodes so an expanded <details> stays open during polling.
  const fragment = document.createDocumentFragment();
  for (const event of run.events) {
    if (eventElements.has(event.id)) continue;
    const isDecision = event.kind === "decision";
    const isReasoning = event.kind === "reasoning";
    const isNewEvent = !knownEventIds.has(event.id);
    const shouldAnimate = isNewEvent && (!firstRenderForRun || event.id === latestEventId);

    const item = document.createElement("li");
    item.className = [
      "event",
      isDecision ? "event-decision" : "",
      isReasoning ? "event-reasoning" : "",
      shouldAnimate ? "event-enter" : "",
    ].filter(Boolean).join(" ");

    const meta = document.createElement("div");
    meta.className = "event-meta";

    const metaText = document.createElement("span");
    metaText.textContent = `${time(event)} · ${kindLabel(event.kind)}`;
    meta.append(metaText);

    const appName = inferredApp(event);
    if (appName) {
      const appBadge = document.createElement("span");
      appBadge.className = "event-app";
      appBadge.textContent = appName;
      meta.append(appBadge);
    }

    const summary = document.createElement(isDecision || isReasoning ? "h3" : "p");
    summary.className = [
      "event-summary",
      isDecision ? "event-summary-decision" : "",
      isReasoning ? "event-summary-reasoning" : "",
    ].filter(Boolean).join(" ");

    if (shouldAnimate) {
      typewrite(summary, event.summary);
    } else {
      summary.textContent = event.summary;
    }

    item.append(meta, summary);

    if (event.detail) {
      if (isDecision || isReasoning) {
        const disclosure = document.createElement("details");
        disclosure.className = isDecision ? "decision-detail" : "reasoning-detail";

        const disclosureSummary = document.createElement("summary");
        disclosureSummary.textContent = isDecision ? "判断理由を表示" : "思考要約の詳細を表示";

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
    eventElements.set(event.id, item);
  }

  for (const event of run.events) knownEventIds.add(event.id);
  eventsEl.append(fragment);
  if (firstRenderForRun || followedLatest) eventsEl.scrollTop = eventsEl.scrollHeight;
}


const instructionLabels: Record<ProgressInstruction["status"], string> = {
  queued: "送信済み・未受信",
  received: "受信済み・未適用",
  applied: "適用済み",
  rejected: "対応不可",
};

function ageLabel(iso: string): string {
  const age = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (age < 60) return age + "秒前";
  if (age < 3600) return Math.floor(age / 60) + "分前";
  return Math.floor(age / 3600) + "時間前";
}

function renderLive(): void {
  const diagnostic = diagnostics();
  diagnosticConnectionEl.textContent = diagnostic.connection.label;
  diagnosticActivityEl.textContent = diagnostic.activity.label;
  const failed = diagnostic.processes.filter((process) => process.evidence === "failed" || process.evidence === "cancelled").length;
  const uncertain = diagnostic.processes.filter((process) => process.evidence === "unverified-running").length;
  diagnosticProcessEl.textContent = diagnostic.processes.length === 0
    ? "外部処理の状態報告なし"
    : failed > 0
      ? `失敗・キャンセル報告 ${failed}件（個別処理）`
      : uncertain > 0
        ? `稼働状態の再確認が必要 ${uncertain}件`
        : `最終状態の報告 ${diagnostic.processes.length}件`;
  diagnosticExplanationEl.textContent = diagnostic.connection.detail + " " + diagnostic.activity.detail;
  updateConnectionIndicator();

  const run = visibleRun;
  liveAgeEl.textContent = diagnostic.activity.lastEventAt
    ? "最終活動 " + ageLabel(diagnostic.activity.lastEventAt)
    : "記録なし";
  liveStateEl.textContent = !run
    ? "このチャットの作業はまだ選択されていません。"
    : run.status !== "running"
      ? "作業状態: " + run.status
      : diagnostic.activity.state === "stale"
        ? "新しい作業報告がありません。実処理の停止は確認できていません。"
        : "現在の工程: " + run.phase + " (" + run.percent + "%)";
  const fragment = document.createDocumentFragment();
  for (const process of diagnostic.processes.slice(0, 5)) {
    const node = document.createElement("p");
    node.className = "live-process";
    node.textContent = process.command + " · " + process.label + " / 最終報告 " + ageLabel(process.observedAt);
    fragment.append(node);
  }
  if (diagnostic.processes.length === 0) {
    const node = document.createElement("p");
    node.className = "muted";
    node.textContent = "外部処理の実行状態は未報告です。";
    fragment.append(node);
  }
  liveProcessesEl.replaceChildren(fragment);
}

function renderInstructions(run: ProgressRun | null): void {
  const acceptsInstruction = run != null && run.id === pinnedRunId && run.status === "running";
  // Keep the composer editable for drafts even if this run is no longer active.
  // Disabling the textarea made it look as though intervention was unavailable.
  instructionTextEl.disabled = false;
  instructionTextEl.placeholder = acceptsInstruction
    ? "進行中の作業への追加指示を入力"
    : "ここに下書きできます。送信には進行中のProgress runが必要です";
  instructionSubmitEl.disabled = !acceptsInstruction || instructionInFlight;
  checkpointSaveEl.disabled = !acceptsInstruction || Boolean(run?.workflow);
  if (!acceptsInstruction) {
    instructionFeedbackEl.textContent = run
      ? "この進捗は終了しています。進行中のrunを選択すると送信できます。"
      : "進捗が未選択です。progress.openで現在のrunを開くと送信できます。";
  } else if (instructionFeedbackEl.textContent.startsWith("進捗が未選択") || instructionFeedbackEl.textContent.startsWith("この進捗は終了")) {
    instructionFeedbackEl.textContent = "";
  }
  const allInstructions = run?.instructions ?? [];
  const queued = allInstructions.filter((item) => item.status === "queued");
  const received = allInstructions.filter((item) => item.status === "received");
  const oldestPending = queued[0];
  instructionSummaryEl.textContent = queued.length === 0 && received.length === 0
    ? "対応待ちの追加指示はありません。"
    : `AI確認待ち ${queued.length}件 · 適用待ち ${received.length}件` +
      (oldestPending && Date.now() - new Date(oldestPending.createdAt).getTime() >= 5 * 60_000
        ? " · 確認待ちが5分以上続いています。処理中の作業が中断されたとは限りません。"
        : "");
  const fragment = document.createDocumentFragment();
  for (const instruction of [...allInstructions].reverse().slice(0, 20)) {
    const item = document.createElement("li");
    item.className = "instruction";
    const state = document.createElement("span");
    state.className = "instruction-state instruction-" + instruction.status;
    state.textContent = instructionLabels[instruction.status];
    const text = document.createElement("p");
    text.textContent = instruction.text;
    item.append(state, text);
    if (instruction.note) {
      const note = document.createElement("small");
      note.textContent = instruction.note;
      item.append(note);
    }
    fragment.append(item);
  }
  instructionsEl.replaceChildren(fragment);
  const latest = run?.checkpoints?.at(-1);
  checkpointEl.textContent = run?.workflow ? (run.workflow.checkpoint ? run.workflow.checkpoint.summary + " / 次: " + run.workflow.checkpoint.nextAction + "（自動保存）" : "工程境界で自動保存します。") : latest
    ? latest.summary + " / 次: " + latest.nextAction + " (" + ageLabel(latest.createdAt) + ")"
    : "まだ保存されていません。";
}

// Verify that a request reached the durable inbox before clearing the draft.
// The same clientRequestId is reused on retry to avoid creating duplicates.
async function findSavedInstruction(request: InstructionRequest): Promise<boolean> {
  const result = await app.callServerTool({
    name: "progress.current",
    arguments: { runId: request.runId },
  });
  if (result.isError) return false;
  const run = extractRun(result);
  if (run?.id !== request.runId) return false;
  if (pinnedRunId === request.runId) render(run);
  return Boolean(run.instructions?.some((item) =>
    item.runId === request.runId && item.clientRequestId === request.clientRequestId && item.text === request.text));
}

async function submitInstruction(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (instructionInFlight) return;
  const runId = pinnedRunId;
  const text = instructionTextEl.value.trim();
  if (!runId || !text || visibleRun?.id !== runId || visibleRun.status !== "running") return;
  const request = retryInstruction?.runId === runId && retryInstruction.text === text
    ? retryInstruction
    : { runId, text, clientRequestId: crypto.randomUUID() };
  retryInstruction = request;
  instructionInFlight = true;
  instructionSubmitEl.disabled = true;
  instructionFeedbackEl.textContent = "送信中…";
  let persisted = false;
  try {
    const response = await app.callServerTool({
      name: "progress.instruction.submit",
      arguments: request,
    });
    const item = (response.structuredContent as { instruction?: ProgressInstruction } | undefined)?.instruction;
    persisted = !response.isError &&
      item?.runId === runId &&
      item?.clientRequestId === request.clientRequestId &&
      item?.text === text;
    if (!persisted) persisted = await findSavedInstruction(request);
  } catch (error) {
    console.warn("Instruction submission could not be confirmed", error);
    // A timeout can occur after the server has already persisted the request.
    try {
      persisted = await findSavedInstruction(request);
    } catch (readError) {
      console.warn("Instruction readback failed", readError);
    }
  } finally {
    instructionInFlight = false;
  }

  if (pinnedRunId !== runId) {
    // The user moved to another chat; do not clear its draft or status.
    return;
  }
  if (persisted) {
    retryInstruction = null;
    if (instructionTextEl.value.trim() === text) instructionTextEl.value = "";
    instructionFeedbackEl.textContent = "保存を確認しました。AIの受信待ちです。";
    void refresh();
  } else {
    instructionFeedbackEl.textContent = "送信を確認できません。入力は保持しました。同じ指示IDで再試行できます。";
  }
  renderInstructions(visibleRun);
}

async function saveCheckpoint(): Promise<void> {
  const run = visibleRun;
  if (!run || run.id !== pinnedRunId || run.status !== "running" || run.workflow) return;
  checkpointSaveEl.disabled = true;
  checkpointFeedbackEl.textContent = "保存中…";
  try {
    const result = await app.callServerTool({
      name: "progress.checkpoint.save",
      arguments: {
        runId: run.id,
        summary: run.phase + " / " + run.percent + "%",
        completed: run.events.slice(-6).map((event) => event.summary),
        pending: run.next ? [run.next] : [],
        nextAction: run.next ?? "次の具体的な作業を再確認する",
        context: "Progress UIの観測情報から保存。再開時は実際の作業・Git状態を再照合すること。",
      },
    });
    if (result.isError) throw new Error("Checkpoint not saved");
    checkpointFeedbackEl.textContent = "チェックポイントを保存しました。";
    await refresh();
  } catch (error) {
    checkpointFeedbackEl.textContent = "保存できませんでした。";
    console.warn("Checkpoint save failed", error);
  } finally {
    checkpointSaveEl.disabled = !visibleRun || visibleRun.status !== "running";
  }
}

type RefreshOptions = {
  manual?: boolean;
};

/** 一度に一つだけ予約し、画面非表示・完了時には自動照会を停止する。 */
function scheduleNextRefresh(): void {
  if (pollHandle !== undefined) window.clearTimeout(pollHandle);
  pollHandle = undefined;
  if (refreshInFlight) return;

  const delayMs = progressPollDelayMs({
    visible: !document.hidden,
    selected: Boolean(pinnedRunId),
    running: visibleRun?.status === "running" && visibleRun.workflow?.state !== "paused",
    unchangedMs: Math.max(0, Date.now() - lastObservedChangeAt),
    failures: consecutiveHeartbeatFailures,
    mode: refreshMode,
  });
  if (delayMs === null) return;
  // While collapsed, prefer tool-result updates and sharply reduce read-only polling.
  const effectiveDelayMs = isCompact ? Math.max(delayMs, 180_000) : delayMs;
  pollHandle = window.setTimeout(() => {
    pollHandle = undefined;
    void refresh();
  }, effectiveDelayMs);
}

async function refresh(options: RefreshOptions = {}): Promise<void> {
  const runId = pinnedRunId;
  if (!runId || refreshInFlight) return;
  refreshInFlight = true;
  const sequence = ++refreshSequence;
  const manual = options.manual ?? false;
  if (manual) {
    refreshEl.disabled = true;
    diagnosticRecheckEl.disabled = true;
    refreshEl.setAttribute("aria-busy", "true");
    refreshEl.textContent = "更新中…";
  }

  let deadlineHandle: number | undefined;
  try {
    // A stuck MCP call must not make the widget display "connected" indefinitely.
    // Timeout is observational only; it cannot cancel an underlying execution.
    const result = await Promise.race([
      app.callServerTool({ name: "progress.current", arguments: { runId } }),
      new Promise<never>((_, reject) => {
        deadlineHandle = window.setTimeout(() => reject(new Error("Progress read exceeded 10 seconds")), 10_000);
      }),
    ]);
    const run = extractRun(result);
    if (result.isError || !run || run.id !== runId) throw new Error("Progress current readback failed");
    if (runId !== pinnedRunId || sequence < lastAppliedRefreshSequence) return;
    const recoveredFailures = markHeartbeatSuccess();
    lastAppliedRefreshSequence = sequence;
    render(run);
    if (recoveredFailures > 0 && run.status === "running" && !run.workflow) {
      void app.callServerTool({
        name: "progress.event",
        arguments: {
          runId: run.id,
          kind: "status",
          summary: "Progress 接続が回復しました。",
          detail: `${recoveredFailures} 回のread失敗後にProgress APIへの接続が復旧しました。外部実行の継続状態は未検証です。`,
          phase: run.phase,
          percent: run.percent,
          next: run.next,
          status: run.status,
          app: "Progress Plugin",
        },
      }).catch((error) => console.warn("Failed to record Progress recovery event.", error));
    }
  } catch (error) {
    if (runId === pinnedRunId && sequence >= lastAppliedRefreshSequence) markHeartbeatFailure();
    if (consecutiveHeartbeatFailures === 1 || consecutiveHeartbeatFailures === 3) {
      console.warn("Progress read failed; external execution state remains unknown.", error);
    }
  } finally {
    if (deadlineHandle !== undefined) window.clearTimeout(deadlineHandle);
    refreshInFlight = false;
    renderLive();
    scheduleNextRefresh();
    if (manual) {
      refreshEl.disabled = false;
      diagnosticRecheckEl.disabled = false;
      refreshEl.removeAttribute("aria-busy");
      refreshEl.textContent = "更新";
    }
  }
}

function applyHostContext(context: McpUiHostContext): void {
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}

type RestoreCandidate = {id:string; title:string; percent:number; phase:string; next?:string};
function showRestoreCandidates(candidates: RestoreCandidate[]): void {
  restorePanel.hidden=false; restoreList.replaceChildren();
  restoreFeedback.textContent=candidates.length ? "再開する案件を選択してください。" : "継続可能な案件はありません。";
  for(const item of candidates){
    const button=document.createElement("button");button.type="button";button.className="restore-choice";
    button.textContent=item.title+" · "+item.percent+"% / "+item.phase;
    button.addEventListener("click",async()=>{
      for(const el of restoreList.querySelectorAll("button"))el.disabled=true;
      restoreFeedback.textContent="再開依頼を送信しています…";
      try {const response=await app.sendMessage({role:"user",content:[{type:"text",text:"Progress の案件 "+item.id+" を復元し、正本・実状態を照合してから作業を継続してください。"}]});
        if(response.isError)throw Error("Host rejected message");restoreFeedback.textContent="再開依頼を送信しました。復元完了はチャットで確認してください。";
      } catch {restoreFeedback.textContent="送信を確認できません。チャットで案件ID "+item.id+" を指定してください。";for(const el of restoreList.querySelectorAll("button"))el.disabled=false;}
    });restoreList.append(button);
  }
}
app.ontoolresult = (result) => {
  const data = result.structuredContent as {
    run?: ProgressRun | null;
    selectedRunId?: string | null;
    candidates?: RestoreCandidate[];
  } | undefined;
  if (Array.isArray(data?.candidates)) {showRestoreCandidates(data.candidates);return;}

  // Only progress.open explicitly chooses this conversation's run.
  if (data && Object.prototype.hasOwnProperty.call(data, "selectedRunId")) {
    restorePanel.hidden=true;
    pinnedRunId = data.selectedRunId ?? undefined;
    lastAppliedRefreshSequence = ++refreshSequence;
    render(data.run?.id === pinnedRunId ? (data.run ?? null) : null);
    scheduleNextRefresh();
    return;
  }

  const run = extractRun(result);
  if (!run && data?.run?.id === pinnedRunId && pinnedRunId) {void refresh();return;}
  if (run && run.id === pinnedRunId) {
    render(run);
    scheduleNextRefresh();
  }
};
app.onhostcontextchanged = applyHostContext;
app.onerror = console.error;
app.onteardown = async () => {
  if (pollHandle !== undefined) window.clearTimeout(pollHandle);
  if (uiClockHandle !== undefined) window.clearInterval(uiClockHandle);
  return {};
};

instructionFormEl.addEventListener("submit", (event) => { void submitInstruction(event); });
instructionTextEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault();
    instructionFormEl.requestSubmit();
  }
});
checkpointSaveEl.addEventListener("click", () => { void saveCheckpoint(); });
sessionStartEl.addEventListener("click", () => { void requestCanonicalSession(); });
viewModeToggleEl.addEventListener("click", () => {
  isCompact = !isCompact;
  updateViewMode();
  if (isCompact) scheduleNextRefresh();
  else void refresh();
});
timelineToggleEl.addEventListener("click", () => {
  timelineExpanded = !timelineExpanded;
  updateTimelineVisibility();
});
updateViewMode();
updateTimelineVisibility();

refreshEl.addEventListener("click", () => {
  void refresh({ manual: true });
});
diagnosticRecheckEl.addEventListener("click", () => {
  void refresh({ manual: true });
});
refreshModeEl.addEventListener("change", () => {
  refreshMode = refreshModeEl.value === "responsive" ? "responsive" : "economy";
  renderLive();
  scheduleNextRefresh();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    scheduleNextRefresh();
  } else {
    void refresh();
  }
});

window.addEventListener("offline", () => {
  consecutiveHeartbeatFailures = Math.max(consecutiveHeartbeatFailures, 3);
  renderLive();
});

window.addEventListener("online", () => {
  if (consecutiveHeartbeatFailures > 0) {
    consecutiveHeartbeatFailures = 1;
    updateConnectionIndicator();
  }
  renderLive();
  void refresh();
});

async function start(): Promise<void> {
  updateConnectionIndicator();
  await app.connect();
  const context = app.getHostContext();
  if (context) applyHostContext(context);
  await refresh();
  // 時計の表示だけはローカル更新。ネットワーク照会と切り離す。
  uiClockHandle = window.setInterval(renderLive, 2000);
  scheduleNextRefresh();
}

start().catch((error) => {
  consecutiveHeartbeatFailures = 3;
  renderLive();
  console.error(error);
});
