import type { Workflow } from "./workflow.js";
export type ProgressStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type ProgressEventKind =
  | "phase"
  | "source"
  | "process"
  | "action"
  | "finding"
  | "reasoning"
  | "decision"
  | "status";

export type ProgressSourceKind =
  | "web"
  | "github"
  | "workspace"
  | "file"
  | "other";

export type ProgressSource = {
  kind: ProgressSourceKind;
  label: string;
  uri?: string;
};

export type ProgressProcessStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type ProgressProcess = {
  requestId: string;
  taskId?: string;
  pid?: number | null;
  command: string;
  args: string[];
  status: ProgressProcessStatus;
  exitCode?: number | null;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
};

export type ProgressEvent = {
  id: string;
  runId: string;
  timestamp: string;
  kind: ProgressEventKind;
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

export type ProgressRun = {
  id: string;
  title: string;
  status: ProgressStatus;
  percent: number;
  phase: string;
  next?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  events: ProgressEvent[];
  instructions?: ProgressInstruction[];
  checkpoints?: ProgressCheckpoint[];
  workflow?: Workflow;
};
export type ProgressInstructionStatus = "queued" | "received" | "applied" | "rejected";

export type ProgressInstruction = {
  id: string;
  runId: string;
  clientRequestId: string;
  text: string;
  status: ProgressInstructionStatus;
  createdAt: string;
  updatedAt: string;
  note?: string;
};

export type ProgressCheckpoint = {
  id: string;
  runId: string;
  createdAt: string;
  summary: string;
  completed: string[];
  pending: string[];
  nextAction: string;
  context?: string;
};
