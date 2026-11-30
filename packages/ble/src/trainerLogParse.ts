import { z } from "zod";

import { parseFailure, type ParseResult } from "./bytes.js";
import type { TrainerLogEntry, TrainerLogExport } from "./trainerLog.js";

/** Reads a downloaded trainer log back, e.g. to analyze a test ride. */

const hexSchema = z.string().regex(/^(?:[0-9a-f]{2}(?: [0-9a-f]{2})*)?$/u);
const finiteSchema = z.number().finite();
const countSchema = z.number().int().nonnegative();
const opCodeSchema = z.number().int().min(0).max(255);
const procedureOpCodeSchema = z.union([opCodeSchema, z.literal("subscribe")]);

const authoritySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("inactive"), reason: z.string() }),
  z.object({
    kind: z.literal("acquiring"),
    step: z.enum(["control", "start", "neutral", "stopping"]),
  }),
  z.object({ kind: z.literal("active") }),
  z.object({ kind: z.literal("lost"), reason: z.string() }),
  z.object({ kind: z.literal("failed"), reason: z.string(), reconnectRequired: z.boolean() }),
]);

const commandSchema = z.object({
  type: z.literal("simulation"),
  gradePct: finiteSchema,
  windMps: finiteSchema,
  crr: finiteSchema,
  cwKgPerM: finiteSchema,
});

const tMs = countSchema;

const entrySchema = z.discriminatedUnion("kind", [
  z.object({ tMs, kind: z.literal("device"), name: z.string() }),
  z.object({
    tMs,
    kind: z.literal("connection"),
    status: z.enum(["disconnected", "connecting", "handshaking", "ready", "reconnecting", "error"]),
  }),
  z.object({
    tMs,
    kind: z.literal("shift"),
    direction: z.enum(["up", "down"]),
    source: z.string(),
  }),
  z.object({ tMs, kind: z.literal("target"), command: commandSchema, bytes: hexSchema }),
  z.object({ tMs, kind: z.literal("write"), opCode: opCodeSchema, bytes: hexSchema }),
  z.object({
    tMs,
    kind: z.literal("result"),
    opCode: opCodeSchema,
    result: z.enum(["success", "notSupported", "invalidParam", "failed", "notPermitted"]),
  }),
  z.object({ tMs, kind: z.literal("invalidResult"), bytes: hexSchema }),
  z.object({ tMs, kind: z.literal("timeout"), opCode: procedureOpCodeSchema }),
  z.object({ tMs, kind: z.literal("writeFailed"), opCode: procedureOpCodeSchema }),
  z.object({ tMs, kind: z.literal("authority"), authority: authoritySchema }),
  z.object({ tMs, kind: z.literal("machineStatus"), bytes: hexSchema }),
  z.object({
    tMs,
    kind: z.literal("sample"),
    powerW: finiteSchema.optional(),
    cadenceRpm: finiteSchema.optional(),
    speedMps: finiteSchema.optional(),
  }),
]);

const latencySchema = z.object({
  count: countSchema,
  p50Ms: finiteSchema.nullable(),
  p95Ms: finiteSchema.nullable(),
  maxMs: finiteSchema.nullable(),
});

const exportSchema = z.object({
  format: z.literal("voltonaut.trainer-log"),
  version: z.literal(1),
  startedAt: z.string().datetime(),
  exportedAtMs: countSchema,
  capacity: z.number().int().positive(),
  droppedEntries: countSchema,
  summary: z.object({
    shiftToAckMs: latencySchema,
    ackLatencyMs: latencySchema,
    timeouts: countSchema,
    failures: countSchema,
    controlLost: countSchema,
    reconnects: countSchema,
    note: z.string(),
  }),
  entries: z.array(entrySchema),
});

type ParsedEntry = z.infer<typeof entrySchema>;

/** Zod reads absent optionals as `undefined`; the log type omits them instead. */
function toEntry(entry: Readonly<ParsedEntry>): TrainerLogEntry {
  if (entry.kind !== "sample") return entry;

  return {
    tMs: entry.tMs,
    kind: "sample",
    ...(entry.powerW !== undefined && { powerW: entry.powerW }),
    ...(entry.cadenceRpm !== undefined && { cadenceRpm: entry.cadenceRpm }),
    ...(entry.speedMps !== undefined && { speedMps: entry.speedMps }),
  };
}

export function parseTrainerLogExport(text: string): ParseResult<TrainerLogExport> {
  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch {
    return parseFailure("trainer log rejected: not valid JSON");
  }

  const parsed = exportSchema.safeParse(raw);

  if (!parsed.success) {
    return parseFailure(`trainer log rejected: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  }

  return { ok: true, value: { ...parsed.data, entries: parsed.data.entries.map(toEntry) } };
}
