---
name: progress-ui-intervention
description: Receive and reconcile additional Progress instructions and preserve checkpoints across interruptions.
---

# Progress 2.0 追加指示

- Planned run: retain explicit runId and current lease; use progress.sync at safe work boundaries. An instruction's arrival changes revision. A stale revision must be reconciled, not retried blindly.
- Acknowledge queued instructions with progress.step action=ack, instructionStatus=received; only after actually applying the instruction mark applied with evidence, or rejected with a reason. Pending instructions block begin/complete. Replan pending stages if scope changes.
- Use progress.step pause with exact nextAction and observed external state for interruption. Restore from explicit runId and reconcile real workspace receipts and canonical session before resume.
- Legacy run: use progress.instructions and progress.instruction.ack; save progress.checkpoint.save at boundaries. Do not use globally latest run to infer conversation identity.
- A queued instruction is saved, not necessarily delivered. A received instruction is not necessarily applied. No hard realtime interruption or background execution guarantee.
- Distinguish Progress connection, observed activity, and external process state. Check actual Task/CI receipt by ID; do not infer external failure from absent telemetry.
- Save only appropriate summaries and recovery coordinates; no credentials, private reasoning, or raw conversation.
