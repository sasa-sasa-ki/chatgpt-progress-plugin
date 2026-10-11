import { z } from "zod";

const text = z.string().trim().min(1).max(500);
const detailText = z.string().trim().min(1).max(2000);
const appName = z.string().trim().min(1).max(120);
const percent = z.number().int().min(0).max(100);

export const progressStatusSchema = z.enum([
  "running",
  "completed",
  "failed",
  "cancelled",
]);

export const terminalStatusSchema = z.enum([
  "completed",
  "failed",
  "cancelled",
]);

export const progressEventKindSchema = z.enum([
  "phase",
  "source",
  "process",
  "action",
  "finding",
  "reasoning",
  "decision",
  "status",
]);

export const progressSourceKindSchema = z.enum([
  "web",
  "github",
  "workspace",
  "file",
  "other",
]);

export const startInputSchema = z.object({
  title: text,
  phase: text.optional(),
  percent: percent.optional(),
  summary: text.optional(),
  detail: detailText.optional(),
  next: text.optional(),
});

export const eventInputSchema = z.object({
  runId: z.string().uuid(),
  kind: progressEventKindSchema,
  summary: text,
  detail: detailText.optional(),
  phase: text.optional(),
  percent: percent.optional(),
  next: text.optional(),
  status: progressStatusSchema.optional(),
  app: appName.optional(),
});

export const sourceInputSchema = z.object({
  runId: z.string().uuid(),
  kind: progressSourceKindSchema,
  label: text,
  uri: z.string().url().max(2048).optional(),
  app: appName.optional(),
  summary: text.optional(),
  detail: detailText.optional(),
});

export const processInputSchema = z.object({
  runId: z.string().uuid(),
  requestId: z.string().min(1).max(256),
  taskId: z.string().min(1).max(256).optional(),
  pid: z.number().int().nonnegative().nullable().optional(),
  command: z.string().min(1).max(4096),
  args: z.array(z.string().max(16 * 1024)).max(512).default([]),
  status: progressStatusSchema,
  exitCode: z.number().int().nullable().optional(),
  signal: z.string().max(128).nullable().optional(),
  stdout: z.string().max(256 * 1024).optional(),
  stderr: z.string().max(256 * 1024).optional(),
  app: appName.optional(),
  summary: text.optional(),
  detail: detailText.optional(),
});

export const currentInputSchema = z.object({
  runId: z.string().uuid().optional(),
});

export const finishInputSchema = z.object({
  runId: z.string().uuid(),
  status: terminalStatusSchema.default("completed"),
  summary: text.optional(),
  detail: detailText.optional(),
  percent: percent.optional(),
  next: text.optional(),
});
export const instructionSubmitSchema = z.object({
  runId: z.string().uuid(),
  clientRequestId: z.string().uuid(),
  text: z.string().trim().min(1).max(4000),
});
export const instructionsSchema = z.object({
  runId: z.string().uuid(),
});
export const instructionAckSchema = z.object({
  runId: z.string().uuid(),
  instructionId: z.string().uuid(),
  status: z.enum(["received", "applied", "rejected"]),
  note: detailText.optional(),
});
export const checkpointSaveSchema = z.object({
  runId: z.string().uuid(),
  summary: text,
  completed: z.array(text).max(30).default([]),
  pending: z.array(text).max(30).default([]),
  nextAction: text,
  context: detailText.optional(),
});
export const checkpointsSchema = z.object({ runId: z.string().uuid() });
