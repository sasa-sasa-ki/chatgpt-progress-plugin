import { createWorkflow, deriveProgress, transition } from "./workflow.js";
import type { PlanItem, WorkflowCommand } from "../shared/workflow.js";
import type {
  ProgressEvent,
  ProgressInstruction,
  ProgressInstructionStatus,
  ProgressCheckpoint,
  ProgressProcess,
  ProgressRun,
  ProgressSource,
  ProgressStatus,
} from "../shared/types.js";

export type StartRunInput = {
  title: string;
  phase?: string;
  percent?: number;
  summary?: string;
  detail?: string;
  next?: string;
};

export type AppendEventInput = {
  kind: ProgressEvent["kind"];
  summary: string;
  detail?: string;
  phase?: string;
  percent?: number;
  next?: string;
  status?: ProgressStatus;
  app?: string;
  source?: ProgressSource;
  process?: ProgressProcess;
};

export type PlannedRunInput = { runId: string; title: string; goal: string; plan: PlanItem[]; sessionRef?: string };
export type Awaitable<T> = T | Promise<T>;
export interface ProgressStore {
  startPlanned(input: PlannedRunInput): Awaitable<ProgressRun>;
  step(runId: string, input: WorkflowCommand): Awaitable<ProgressRun>;
  start(input: StartRunInput): Awaitable<ProgressRun>;
  append(runId: string, input: AppendEventInput): Awaitable<ProgressRun>;
  current(runId?: string): Awaitable<ProgressRun | null>;
  finish(
    runId: string,
    input: {
      status: Exclude<ProgressStatus, "running">;
      summary?: string;
      detail?: string;
      percent?: number;
      next?: string;
    },
  ): Awaitable<ProgressRun>;
  list(limit?: number): Awaitable<ProgressRun[]>;
  listResumable(query?: string, limit?: number): Awaitable<ProgressRun[]>;
  submitInstruction(runId: string, clientRequestId: string, text: string): Awaitable<ProgressInstruction>;
  instructions(runId: string): Awaitable<ProgressInstruction[]>;
  acknowledgeInstruction(runId: string, instructionId: string, status: Exclude<ProgressInstructionStatus, "queued">, note?: string): Awaitable<ProgressInstruction>;
  saveCheckpoint(runId: string, input: Omit<ProgressCheckpoint, "id" | "runId" | "createdAt">): Awaitable<ProgressCheckpoint>;
  checkpoints(runId: string): Awaitable<ProgressCheckpoint[]>;
}

const copy = (run: ProgressRun): ProgressRun => structuredClone(run);

export class MemoryProgressStore implements ProgressStore {
  readonly #runs = new Map<string, ProgressRun>();
  #dirty = false;

  /** 永続化対象の変更が発生した場合だけ true。 */
  get hasChanges(): boolean {
    return this.#dirty;
  }

  markPersisted(): void {
    this.#dirty = false;
  }

  constructor(
    private readonly maxRuns = 50,
    private readonly maxEventsPerRun = 500,
    initialRuns: ProgressRun[] = [],
  ) {
    for (const run of initialRuns) {
      this.#runs.set(run.id, copy(run));
    }
    this.#prune();
  }

  snapshot(): ProgressRun[] {
    return [...this.#runs.values()]
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map(copy);
  }

  startPlanned(input: PlannedRunInput): ProgressRun {
    const existing = this.#runs.get(input.runId);
    if (existing) {
      const wf = existing.workflow;
      if (!wf || wf.generation !== 0 || existing.title !== input.title || wf.goal !== input.goal ||
          JSON.stringify(wf.stages.map(({id,title,weight})=>({id,title,weight}))) !== JSON.stringify(input.plan) ||
          (input.sessionRef !== undefined && wf.sessionRef !== input.sessionRef)) throw new Error("Conflicting runId");
      return copy(existing);
    }
    const now = new Date().toISOString();
    const run: ProgressRun = { id: input.runId, title: input.title, status: "running", percent: 0, phase: "開始",
      startedAt: now, updatedAt: now, events: [], workflow: createWorkflow(input.goal, input.plan, input.sessionRef) };
    deriveProgress(run);
    this.#runs.set(run.id, run); this.#dirty = true;
    return copy(run);
  }

  step(runId: string, input: WorkflowCommand): ProgressRun {
    const result = transition(this.#getMutable(runId), input);
    if (!result.duplicate) { this.#runs.set(runId, result.run); this.#dirty = true; }
    return copy(result.run);
  }

  start(input: StartRunInput): ProgressRun {
    const now = new Date().toISOString();
    const run: ProgressRun = {
      id: crypto.randomUUID(),
      title: input.title,
      status: "running",
      percent: input.percent ?? 0,
      phase: input.phase ?? "開始",
      next: input.next ?? "最初の操作を設定",
      startedAt: now,
      updatedAt: now,
      events: [],
    };

    this.#runs.set(run.id, run);
    this.#prune();

    return this.append(run.id, {
      kind: "phase",
      summary: input.summary ?? `${run.phase}を開始しました。`,
      detail: input.detail,
      phase: run.phase,
      percent: run.percent,
      next: run.next,
      status: "running",
    });
  }

  append(runId: string, input: AppendEventInput): ProgressRun {
    const run = this.#getMutable(runId);
    if (run.workflow) throw new Error("Planned run: use progress.step");
    if (run.status !== "running") {
      throw new Error(`Run is already terminal: ${runId}`);
    }

    const timestamp = new Date().toISOString();
    const event: ProgressEvent = {
      id: crypto.randomUUID(),
      runId,
      timestamp,
      kind: input.kind,
      summary: input.summary,
      detail: input.detail,
      phase: input.phase,
      percent: input.percent,
      next: input.next,
      status: input.status,
      app: input.app,
      source: input.source,
      process: input.process,
    };

    run.events.push(event);
    if (run.events.length > this.maxEventsPerRun) {
      run.events.splice(0, run.events.length - this.maxEventsPerRun);
    }

    if (input.phase !== undefined) run.phase = input.phase;
    if (input.percent !== undefined) run.percent = input.percent;
    if (input.next !== undefined) run.next = input.next;
    else if (input.phase !== undefined) run.next = "次の操作を設定";
    if (input.status !== undefined) run.status = input.status;
    run.updatedAt = timestamp;
    this.#dirty = true;

    return copy(run);
  }

  current(runId?: string): ProgressRun | null {
    if (runId) {
      const run = this.#runs.get(runId);
      return run ? copy(run) : null;
    }

    const latest = [...this.#runs.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return latest ? copy(latest) : null;
  }

  finish(
    runId: string,
    input: {
      status: Exclude<ProgressStatus, "running">;
      summary?: string;
      detail?: string;
      percent?: number;
      next?: string;
    },
  ): ProgressRun {
    const existing = this.#getMutable(runId);
    if (existing.status !== "running") return copy(existing);
    if (existing.workflow) throw new Error("Planned run: use progress.step");

    const run = this.append(runId, {
      kind: "status",
      summary:
        input.summary ??
        (input.status === "completed"
          ? "作業が完了しました。"
          : `作業状態を ${input.status} に更新しました。`),
      detail: input.detail,
      percent:
        input.percent ??
        (input.status === "completed" ? 100 : existing.percent),
      next: input.next,
      status: input.status,
    });

    const mutable = this.#getMutable(runId);
    mutable.finishedAt = run.updatedAt;
    return copy(mutable);
  }


  submitInstruction(runId: string, clientRequestId: string, text: string): ProgressInstruction {
    const run = this.#getMutable(runId);
    const duplicate = (run.instructions ?? []).find((item) => item.clientRequestId === clientRequestId);
    if (duplicate) {
      if (duplicate.text !== text) throw new Error("Conflicting clientRequestId");
      return structuredClone(duplicate);
    }
    if (run.status !== "running") throw new Error("Cannot instruct a completed run");
    const now = new Date().toISOString();
    const item: ProgressInstruction = {
      id: crypto.randomUUID(), runId, clientRequestId, text,
      status: "queued", createdAt: now, updatedAt: now,
    };
    run.instructions ??= [];
    if (run.instructions.length >= 100) {
      if (run.workflow) throw new Error("Instruction capacity reached; preserve delivery history and continue in a linked run");
      const removable = run.instructions.findIndex((entry) => entry.status === "applied" || entry.status === "rejected");
      if (removable === -1) throw new Error("Instruction inbox is full");
      run.instructions.splice(removable, 1);
    }
    run.instructions.push(item);
    if (run.workflow) { run.workflow.revision++; deriveProgress(run); }
    run.updatedAt = now;
    this.#dirty = true;
    return structuredClone(item);
  }

  instructions(runId: string): ProgressInstruction[] {
    return structuredClone(this.#getMutable(runId).instructions ?? []);
  }

  acknowledgeInstruction(runId: string, instructionId: string, status: Exclude<ProgressInstructionStatus, "queued">, note?: string): ProgressInstruction {
    const run = this.#getMutable(runId);
    if (run.workflow) throw new Error("Planned run: use progress.step ack");
    const item = (run.instructions ?? []).find((entry) => entry.id === instructionId);
    if (!item) throw new Error("Unknown instruction for this run");
    if (item.status === status) return structuredClone(item);
    if (run.status !== "running" || item.status === "applied" || item.status === "rejected"
      || (item.status === "queued" && status !== "received")
      || (item.status === "received" && status === "received")) {
      throw new Error("Invalid instruction state transition");
    }
    item.status = status;
    item.note = note;
    item.updatedAt = new Date().toISOString();
    run.updatedAt = item.updatedAt;
    this.#dirty = true;
    return structuredClone(item);
  }

  saveCheckpoint(runId: string, input: Omit<ProgressCheckpoint, "id" | "runId" | "createdAt">): ProgressCheckpoint {
    const run = this.#getMutable(runId);
    if (run.workflow) throw new Error("Planned run: use progress.step");
    if (run.status !== "running") throw new Error("Cannot checkpoint a completed run");
    const checkpoint: ProgressCheckpoint = {
      id: crypto.randomUUID(), runId, createdAt: new Date().toISOString(),
      summary: input.summary,
      completed: [...input.completed],
      pending: [...input.pending],
      nextAction: input.nextAction,
      context: input.context,
    };
    run.checkpoints ??= [];
    run.checkpoints.push(checkpoint);
    if (run.checkpoints.length > 20) run.checkpoints.splice(0, run.checkpoints.length - 20);
    run.updatedAt = checkpoint.createdAt;
    this.#dirty = true;
    return structuredClone(checkpoint);
  }

  checkpoints(runId: string): ProgressCheckpoint[] {
    return structuredClone(this.#getMutable(runId).checkpoints ?? []);
  }

  listResumable(query="",limit=20): ProgressRun[] {
    const q=query.toLowerCase();
    return [...this.#runs.values()].filter(r=>r.status==="running" && (!q||[r.title,r.workflow?.goal,r.workflow?.sessionRef].some(v=>v?.toLowerCase().includes(q)))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,Math.max(1,Math.min(50,limit))).map(copy);
  }

  list(limit = 20): ProgressRun[] {
    return [...this.#runs.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, Math.max(1, Math.min(limit, 50)))
      .map(copy);
  }

  #getMutable(runId: string): ProgressRun {
    const run = this.#runs.get(runId);
    if (!run) throw new Error(`Unknown progress run: ${runId}`);
    return run;
  }

  #prune(): void {
    if (this.#runs.size <= this.maxRuns) return;
    const remove = [...this.#runs.values()]
      .filter(run => run.status !== "running" && !run.workflow)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, this.#runs.size - this.maxRuns);
    for (const run of remove) this.#runs.delete(run.id);
    if (remove.length > 0) this.#dirty = true;
  }
}
