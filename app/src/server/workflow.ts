import type { ProgressRun } from "../shared/types.js";
import type { PlanItem, Workflow, WorkflowCommand } from "../shared/workflow.js";

export function createWorkflow(goal: string, plan: PlanItem[], sessionRef?: string): Workflow {
  if (!goal.trim() || !plan.length || plan.length > 30) throw new Error("Invalid plan");
  if (new Set(plan.map(s => s.id)).size !== plan.length ||
      plan.some(s => !s.id.trim() || !s.title.trim() || !Number.isInteger(s.weight) || s.weight < 1 || s.weight > 100))
    throw new Error("Invalid stage identity or weight");
  return { schema: 2, goal, stages: plan.map(s => ({ ...s, state: "pending" })),
    state: "ready", revision: 0, lease: crypto.randomUUID(), generation: 0, sessionRef, processes: [], receipts: [] };
}

export function pendingInstructions(run: ProgressRun) {
  return (run.instructions ?? []).filter(i => i.status === "queued" || i.status === "received");
}

export function deriveProgress(run: ProgressRun): void {
  const w = run.workflow!;
  const active = w.stages.find(s => s.state === "running");
  const pending = w.stages.find(s => s.state === "pending");
  const total = w.stages.reduce((a,s) => a+s.weight, 0);
  run.percent = Math.floor(100*w.stages.filter(s => s.state === "completed").reduce((a,s) => a+s.weight,0)/total);
  run.phase = active?.title ?? pending?.title ?? "完了";
  run.next = w.state === "paused" ? w.checkpoint?.nextAction ?? "復元情報を確認"
    : pendingInstructions(run).length ? "追加指示の確認・反映"
    : active ? (w.checkpoint?.nextAction ?? active.title + "：結果を確認")
    : pending ? pending.title + "：開始" : "作業完了";
}

/** Pure copy-on-write transition. A retry within the same ownership returns current state without another mutation. */
export function transition(original: ProgressRun, input: WorkflowCommand): { run: ProgressRun; duplicate: boolean } {
  const run = structuredClone(original);
  const w = run.workflow;
  if (!w) throw new Error("Legacy run: use legacy tools; no automatic plan inference");
  // Canonicalize the validated command including keys in a fixed order.
  const fingerprint = JSON.stringify([input.action,input.revision,input.lease,input.stageId,input.evidence,
    input.summary,input.nextAction,input.context,input.sessionRef,input.instructionId,input.instructionStatus,
    input.process && [input.process.requestId,input.process.taskId,input.process.state], input.plan?.map(s=>[s.id,s.title,s.weight])]);
  const receipt = w.receipts.find(r => r.requestId === input.requestId);
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) throw new Error("Conflicting requestId");
    if (receipt.lease !== w.lease) throw new Error("Stale receipt from previous owner; restore explicitly");
    return { run, duplicate: true };
  }
  if (input.revision !== w.revision) throw new Error("Stale revision; sync before retry");
  if (w.receipts.length >= 400) throw new Error("Receipt capacity reached; create linked follow-up run");
  if (w.state === "completed") throw new Error("Completed run");
  if (input.action !== "resume" && input.lease !== w.lease) throw new Error("Stale lease; restore first");
  const active = w.stages.find(s => s.state === "running");
  const next = w.stages.find(s => s.state === "pending");
  const unresolved = pendingInstructions(run);
  const now = new Date().toISOString();
  if (input.action === "resume") {
    if (!input.evidence?.trim() || !input.nextAction?.trim()) throw new Error("Reconciliation evidence and next action required");
    if (input.lease !== undefined && input.lease !== w.lease) throw new Error("Stale lease");
    w.lease = crypto.randomUUID();
    w.generation++;
    w.state = active ? "running" : "ready";
  } else if (input.action === "pause") {
    if (!input.nextAction?.trim()) throw new Error("Resume action required");
    w.state = "paused";
  } else if (input.action === "ack") {
    const item = (run.instructions ?? []).find(i => i.id === input.instructionId);
    const status = input.instructionStatus;
    if (!item || !status) throw new Error("Instruction and status required");
    if (item.status !== status) {
      if (item.status === "queued" && status === "received" || item.status === "received" && (status === "applied" || status === "rejected")) {
        if (status !== "received" && !input.evidence?.trim()) throw new Error("Application/rejection evidence required");
        item.status = status; item.note = input.evidence; item.updatedAt = now;
      } else throw new Error("Invalid instruction transition");
    }
  } else if (input.action === "record") {
    if (input.process) {
      const existing = w.processes.findIndex(p => p.requestId === input.process!.requestId);
      if (existing >= 0) {
        const previous = w.processes[existing];
        if (previous.taskId && input.process.taskId && previous.taskId !== input.process.taskId) throw new Error("Conflicting task identity");
        if ((previous.state === "completed" || previous.state === "failed") && previous.state !== input.process.state) throw new Error("Terminal process state cannot be replayed");
        w.processes[existing] = { ...input.process, taskId: input.process.taskId ?? previous.taskId };
      }
      else {
        if (w.processes.length >= 100) throw new Error("Process capacity reached");
        w.processes.push(input.process);
      }
    }
  } else if (input.action === "replan") {
    if (!input.evidence?.trim() || !input.plan) throw new Error("Replan requires reason and remaining plan");
    const retained = w.stages.filter(s=>s.state !== "pending");
    const combined = [...retained.map(({id,title,weight})=>({id,title,weight})), ...input.plan];
    createWorkflow(w.goal,combined);
    if (!input.plan.length && !active) throw new Error("At least one remaining stage required");
    w.stages = [...retained, ...input.plan.map(s=>({...s,state:"pending" as const}))];
  } else {
    if (w.state === "paused") throw new Error("Paused run; reconcile and resume");
    if (unresolved.length) throw new Error("Resolve pending instructions before advancing");
    if (input.action === "begin") {
      if (active || !next || next.id !== input.stageId || !input.nextAction?.trim()) throw new Error("Begin next planned stage with checkpoint");
      next.state = "running"; w.state = "running";
    } else if (input.action === "complete") {
      if (!active || active.id !== input.stageId || !input.evidence?.trim()) throw new Error("Complete active stage with evidence");
      if (w.processes.some(p => p.state === "running" || p.state === "unknown")) throw new Error("Reconcile outstanding delegated processes");
      active.state = "completed"; active.evidence = input.evidence;
      w.state = w.stages.every(s => s.state === "completed") ? "completed" : "ready";
    }
  }
  if (input.sessionRef !== undefined) {
    if (w.sessionRef && w.sessionRef !== input.sessionRef) throw new Error("Session identity is immutable");
    w.sessionRef = input.sessionRef;
  }
  w.revision++;
  w.receipts.push({ requestId: input.requestId, fingerprint, revision: w.revision, lease: w.lease });
  const prior = w.checkpoint;
  if (input.nextAction) w.checkpoint = { summary: input.summary, nextAction: input.nextAction, context: input.context ?? prior?.context };
  if (input.action === "complete" || input.action === "replan" && !active) w.checkpoint = undefined;
  deriveProgress(run);
  w.checkpoint = { summary: input.summary, nextAction: input.nextAction ?? w.checkpoint?.nextAction ?? run.next!, context: input.context ?? prior?.context };
  if (w.state === "paused") run.next = w.checkpoint.nextAction;
  if (w.state === "completed") { run.status = "completed"; run.finishedAt = now; }
  run.updatedAt = now;
  run.events.push({ id: crypto.randomUUID(), runId: run.id, timestamp: now,
    kind: input.action === "record" ? "finding" : "phase", summary: input.summary,
    detail: input.evidence, phase: run.phase, percent: run.percent, next: run.next, status: run.status });
  return { run, duplicate: false };
}
