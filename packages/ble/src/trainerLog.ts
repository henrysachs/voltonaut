/**
 * Data model of the timestamped trainer log for real test rides
 * (docs/specs/E2-07-trainer-log.md). Trainer code records facts where they happen;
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
  /** See `note`: shift press to Control Point ACK, through the engine's command gate. */
  readonly shiftToAckMs: LatencyStats;
  /** See `note`: queued target to Control Point ACK, not the felt resistance change. */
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

const LATENCY_NOTE =
  "shiftToAckMs runs from a shift press to the trainer's success indication for the first 0x11 write carrying a target queued after that press, so it includes the engine's command gate and the 250-ms write slot. A press followed by another press before any target (gear limit, presses cancelling out) is not counted; a last press without its own target pairs with the next target, so check long values against the entries. ackLatencyMs runs from the first queued target to the success indication for the 0x11 write carrying it or a newer target. Both count only while control was active. Both are ACK times, not the felt resistance change; read that from the power samples.";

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

/** A shift press waiting for a 0x11 write that carries any target queued after it. */
interface WaitingShift {
  readonly sinceMs: number;
  readonly targets: Set<string>;
}

/** The 0x11 write awaiting its indication, with the waits its success ends. */
interface Inflight {
  readonly targetSinceMs: number | undefined;
  readonly shiftSinceMs: readonly number[];
}

/**
 * Pairs targets and shift presses with ACKs in one pass. A target queued again with the bytes
 * still pending was dropped unwritten (stale cadence or slot), so its wait restarts; a
 * different target keeps the earliest time, which counts coalesced targets conservatively.
 * A shift keeps its press time until a write carries a target queued after the press.
 */
class LatencyPairing {
  readonly targetToAck: number[] = [];
  readonly shiftToAck: number[] = [];
  private active = false;
  private pending: PendingTarget | undefined;
  private shifts: readonly WaitingShift[] = [];
  private inflight: Inflight | undefined;

  private shift(tMs: number): void {
    const answered: WaitingShift[] = [];

    // A press that queued no target before this one (gear limit, presses the engine summed to
    // zero in one tick) changed nothing on its own.
    for (const shift of this.shifts) if (shift.targets.size > 0) answered.push(shift);
    answered.push({ sinceMs: tMs, targets: new Set() });
    this.shifts = answered;
  }

  private queue(tMs: number, bytes: string): void {
    const pending = this.pending;
    const keep = pending !== undefined && pending.bytes !== bytes;

    this.pending = { sinceMs: keep ? pending.sinceMs : tMs, bytes };

    for (const shift of this.shifts) shift.targets.add(bytes);
  }

  private write(opCode: number, bytes: string): void {
    if (opCode !== SIMULATION_OP_CODE) {
      this.inflight = undefined;

      return;
    }

    const pending = this.pending;
    const carriesPending = pending?.bytes === bytes;
    const carried: number[] = [];
    const waiting: WaitingShift[] = [];

    for (const shift of this.shifts) {
      if (shift.targets.has(bytes)) carried.push(shift.sinceMs);
      else waiting.push(shift);
    }

    this.shifts = waiting;
    this.pending = carriesPending ? undefined : pending;
    this.inflight = {
      targetSinceMs: carriesPending ? pending.sinceMs : undefined,
      shiftSinceMs: carried,
    };
  }

  private result(tMs: number, opCode: number, result: ControlResult): void {
    if (opCode !== SIMULATION_OP_CODE) return;
    const inflight = this.inflight;

    this.inflight = undefined;

    if (inflight === undefined || result !== "success") return;

    if (inflight.targetSinceMs !== undefined) this.targetToAck.push(tMs - inflight.targetSinceMs);

    for (const sinceMs of inflight.shiftSinceMs) this.shiftToAck.push(tMs - sinceMs);
  }

  observe(entry: TrainerLogEntry): void {
    switch (entry.kind) {
      case "authority":
        this.active = entry.authority.kind === "active";

        if (!this.active) {
          this.pending = undefined;
          this.shifts = [];
          this.inflight = undefined;
        }

        break;
      case "shift":
        if (this.active) this.shift(entry.tMs);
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
        this.inflight = undefined;
        break;
      case "device":
      case "connection":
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
  const pairing = new LatencyPairing();

  for (const entry of entries) pairing.observe(entry);

  return {
    shiftToAckMs: latencyStats(pairing.shiftToAck),
    ackLatencyMs: latencyStats(pairing.targetToAck),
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
    note: LATENCY_NOTE,
  };
}
