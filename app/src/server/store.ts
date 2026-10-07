import type {
  ProgressEvent,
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

export interface ProgressStore {
  start(input: StartRunInput): ProgressRun;
  append(runId: string, input: AppendEventInput): ProgressRun;
  current(runId?: string): ProgressRun | null;
  finish(
    runId: string,
    input: {
      status: Exclude<ProgressStatus, "running">;
      summary?: string;
      detail?: string;
      percent?: number;
      next?: string;
    },
  ): ProgressRun;
  list(limit?: number): ProgressRun[];
}

const copy = (run: ProgressRun): ProgressRun => structuredClone(run);

export class MemoryProgressStore implements ProgressStore {
  readonly #runs = new Map<string, ProgressRun>();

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

  start(input: StartRunInput): ProgressRun {
    const now = new Date().toISOString();
    const run: ProgressRun = {
      id: crypto.randomUUID(),
      title: input.title,
      status: "running",
      percent: input.percent ?? 0,
      phase: input.phase ?? "開始",
      next: input.next,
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
    if (run.status !== "running" && input.status === undefined) {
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
    if (input.status !== undefined) run.status = input.status;
    run.updatedAt = timestamp;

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
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, this.#runs.size - this.maxRuns);
    for (const run of remove) this.#runs.delete(run.id);
  }
}
