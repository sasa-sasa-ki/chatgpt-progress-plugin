/** Progress 2.0: durable, explicit work state; no chat transcripts or private reasoning. */
export type PlanItem = { id: string; title: string; weight: number };
export type WorkflowStage = PlanItem & { state: "pending" | "running" | "completed"; evidence?: string };
export type WorkflowReceipt = { requestId: string; fingerprint: string; revision: number; lease: string };
export type Workflow = {
  schema: 2;
  goal: string;
  stages: WorkflowStage[];
  state: "ready" | "running" | "paused" | "completed";
  revision: number;
  lease: string;
  generation: number;
  sessionRef?: string;
  checkpoint?: { summary: string; nextAction: string; context?: string };
  processes: { requestId: string; taskId?: string; state: "running" | "completed" | "failed" | "unknown" }[];
  receipts: WorkflowReceipt[];
};
export type WorkflowCommand = {
  requestId: string;
  revision: number;
  lease?: string;
  action: "begin" | "complete" | "pause" | "resume" | "ack" | "record" | "replan";
  stageId?: string;
  plan?: PlanItem[];
  evidence?: string;
  summary: string;
  nextAction?: string;
  context?: string;
  sessionRef?: string;
  instructionId?: string;
  instructionStatus?: "received" | "applied" | "rejected";
  process?: Workflow["processes"][number];
};
