/**
 * Data model of the timestamped trainer log for real test rides
 * (docs/specs/E2-06-trainer-log.md). Trainer code records facts where they happen;
 * trainerLogRecorder.ts stamps and keeps them.
 */
import type { ConnectionStatus, DeviceEvent } from "@voltonaut/shared";
import type { TrainerAuthority } from "./ftms/authority.js";
import type { ControlResult, SimulationCommand } from "./ftms/controlCodec.js";

type TrainerSample = Pick<
  Extract<DeviceEvent, { readonly type: "trainer.data" }>,
  "powerW" | "cadenceRpm" | "speedMps"
>;

/** A Control Point procedure: one op code write, or the indication subscription before it. */
export type ProcedureOpCode = number | "subscribe";

/** One trainer fact. Byte fields are lowercase hex with spaces, e.g. "80 11 01". */
export type TrainerLogFact =
  | { readonly kind: "device"; readonly name: string }
  | { readonly kind: "connection"; readonly status: ConnectionStatus }
  | { readonly kind: "shift"; readonly direction: "up" | "down"; readonly source: string }
  /** The control session queued this engine target for the next 0x11 slot. */
  | { readonly kind: "target"; readonly command: SimulationCommand; readonly bytes: string }
  /** A Control Point write handed to the transport. */
  | { readonly kind: "write"; readonly opCode: number; readonly bytes: string }
  /** A Control Point response indication (0x80, request op code, result code). */
  | { readonly kind: "result"; readonly opCode: number; readonly result: ControlResult }
  | { readonly kind: "invalidResult"; readonly bytes: string }
  /** The procedure deadline passed before both write completion and indication. */
  | { readonly kind: "timeout"; readonly opCode: ProcedureOpCode }
  | { readonly kind: "writeFailed"; readonly opCode: ProcedureOpCode }
  | { readonly kind: "authority"; readonly authority: TrainerAuthority }
  /** Fitness Machine Status (0x2ADA); the first byte is its op code. */
  | { readonly kind: "machineStatus"; readonly bytes: string }
  | ({ readonly kind: "sample" } & TrainerSample);

/** `tMs` is monotonic milliseconds since the log started (`TrainerLogExport.startedAt`). */
export type TrainerLogEntry = Readonly<{ tMs: number }> & TrainerLogFact;

export interface TrainerLogSink {
  readonly record: (fact: TrainerLogFact) => void;
}

/** Nearest-rank percentiles; `null` while no latency was measured. */
export interface LatencyStats {
  readonly count: number;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly maxMs: number | null;
}

export interface TrainerLogSummary {
  /** See `note`: Control Point ACK latency, not the felt resistance change. */
  readonly ackLatencyMs: LatencyStats;
  readonly timeouts: number;
  /** Authority changes to `failed` (refused enable, error result, write failure, timeout). */
  readonly failures: number;
  /** Authority changes to `lost` (control permission lost, trainer reset, not permitted). */
  readonly controlLost: number;
  /** Trainer connection changes to `reconnecting`. */
  readonly reconnects: number;
  readonly note: string;
}

export interface TrainerLogExport {
  readonly format: "voltonaut.trainer-log";
  readonly version: 1;
  /** Wall-clock time (ISO 8601) at tMs 0. */
  readonly startedAt: string;
  readonly exportedAtMs: number;
  readonly capacity: number;
  /** Oldest entries the ring buffer overwrote; 0 means nothing since `startedAt` is missing. */
  readonly droppedEntries: number;
  readonly summary: TrainerLogSummary;
  readonly entries: readonly TrainerLogEntry[];
}

const SIMULATION_OP_CODE = 0x11;

const ACK_LATENCY_NOTE =
  "ackLatencyMs is Control Point ACK latency: from the first target queued while control was active to the trainer's success indication for the 0x11 write carrying it or a newer target. It is not the felt resistance change; read that from the power samples.";

function nearestRank(sorted: readonly number[], percentile: number): number | null {
  return sorted[Math.max(Math.ceil((percentile / 100) * sorted.length), 1) - 1] ?? null;
}

function latencyStats(latencies: readonly number[]): LatencyStats {
  const sorted = latencies.toSorted((left, right) => left - right);

  return {
    count: sorted.length,
    p50Ms: nearestRank(sorted, 50),
    p95Ms: nearestRank(sorted, 95),
    maxMs: sorted.at(-1) ?? null,
  };
}

interface PendingTarget {
  readonly sinceMs: number;
  readonly bytes: string;
}

/**
 * Pairs targets with ACKs. A target queued again with the bytes still pending was dropped
 * unwritten (stale cadence or slot), so its wait restarts; a different target keeps the
 * earliest time, which counts coalesced targets conservatively.
 */
class AckPairing {
  readonly latencies: number[] = [];
  private active = false;
  private pending: PendingTarget | undefined;
  private inflightSinceMs: number | undefined;

  private queue(tMs: number, bytes: string): void {
    const pending = this.pending;
    const keep = pending !== undefined && pending.bytes !== bytes;

    this.pending = { sinceMs: keep ? pending.sinceMs : tMs, bytes };
  }

  private write(opCode: number, bytes: string): void {
    const pending = this.pending;

    if (opCode === SIMULATION_OP_CODE && pending?.bytes === bytes) {
      this.inflightSinceMs = pending.sinceMs;
      this.pending = undefined;

      return;
    }

    this.inflightSinceMs = undefined;
  }

  private result(tMs: number, opCode: number, result: ControlResult): void {
    if (opCode !== SIMULATION_OP_CODE) return;

    if (this.inflightSinceMs !== undefined && result === "success")
      this.latencies.push(tMs - this.inflightSinceMs);
    this.inflightSinceMs = undefined;
  }

  observe(entry: TrainerLogEntry): void {
    switch (entry.kind) {
      case "authority":
        this.active = entry.authority.kind === "active";
        this.pending = this.active ? this.pending : undefined;
        this.inflightSinceMs = this.active ? this.inflightSinceMs : undefined;
        break;
      case "target":
        if (this.active) this.queue(entry.tMs, entry.bytes);
        break;
      case "write":
        this.write(entry.opCode, entry.bytes);
        break;
      case "result":
        this.result(entry.tMs, entry.opCode, entry.result);
        break;
      case "timeout":
      case "writeFailed":
      case "invalidResult":
        this.inflightSinceMs = undefined;
        break;
      case "device":
      case "connection":
      case "shift":
      case "machineStatus":
      case "sample":
        break;
      default: {
        const exhaustive: never = entry;

        return exhaustive;
      }
    }
  }
}

function count(
  entries: readonly TrainerLogEntry[],
  matches: (entry: TrainerLogEntry) => boolean,
): number {
  return entries.filter((entry) => matches(entry)).length;
}

export function summarizeTrainerLog(entries: readonly TrainerLogEntry[]): TrainerLogSummary {
  const pairing = new AckPairing();

  for (const entry of entries) pairing.observe(entry);

  return {
    ackLatencyMs: latencyStats(pairing.latencies),
    timeouts: count(entries, (entry) => entry.kind === "timeout"),
    failures: count(
      entries,
      (entry) => entry.kind === "authority" && entry.authority.kind === "failed",
    ),
    controlLost: count(
      entries,
      (entry) => entry.kind === "authority" && entry.authority.kind === "lost",
    ),
    reconnects: count(
      entries,
      (entry) => entry.kind === "connection" && entry.status === "reconnecting",
    ),
    note: ACK_LATENCY_NOTE,
  };
}
