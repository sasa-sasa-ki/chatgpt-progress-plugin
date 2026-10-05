export type ProgressStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type ProgressEventKind =
  | "phase"
  | "source"
  | "action"
  | "finding"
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

export type ProgressEvent = {
  id: string;
  runId: string;
  timestamp: string;
  kind: ProgressEventKind;
  summary: string;
  phase?: string;
  percent?: number;
  next?: string;
  status?: ProgressStatus;
  source?: ProgressSource;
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
};
