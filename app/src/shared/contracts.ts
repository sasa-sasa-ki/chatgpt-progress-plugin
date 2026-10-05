import { z } from "zod";

const text = z.string().trim().min(1).max(500);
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
  "action",
  "finding",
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
  next: text.optional(),
});

export const eventInputSchema = z.object({
  runId: z.string().uuid(),
  kind: progressEventKindSchema,
  summary: text,
  phase: text.optional(),
  percent: percent.optional(),
  next: text.optional(),
  status: progressStatusSchema.optional(),
});

export const sourceInputSchema = z.object({
  runId: z.string().uuid(),
  kind: progressSourceKindSchema,
  label: text,
  uri: z.string().url().max(2048).optional(),
  summary: text.optional(),
});

export const currentInputSchema = z.object({
  runId: z.string().uuid().optional(),
});

export const finishInputSchema = z.object({
  runId: z.string().uuid(),
  status: terminalStatusSchema.default("completed"),
  summary: text.optional(),
  percent: percent.optional(),
  next: text.optional(),
});
