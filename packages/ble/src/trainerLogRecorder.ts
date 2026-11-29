import type { EventBus } from "@voltonaut/shared";
import type { SimClock } from "./sim/clock.js";
import {
  summarizeTrainerLog,
  type TrainerLogEntry,
  type TrainerLogExport,
  type TrainerLogFact,
  type TrainerLogSink,
} from "./trainerLog.js";

export interface TrainerLog extends TrainerLogSink {
  readonly export: () => TrainerLogExport;
}

/**
 * Worst case per riding second: at most four 0x11 cycles in 250-ms slots, each with
 * target, write, result and status (16 entries), plus at most five samples: 21 entries/s.
 * 75 min × 60 s × 21 = 94 500; 120 000 entries keep about 95 min at that rate and far
 * longer on a real ride, where targets change only on shifts and 0.1 % grade steps.
 */
export const TRAINER_LOG_CAPACITY = 120_000;

/** Samples closer than this are dropped; FTMS trainers send about 1–4 Hz (docs/02-bluetooth.md §2). */
export const SAMPLE_SPACING_MS = 200;

class EntryRing {
  private readonly items: TrainerLogEntry[] = [];
  private oldest = 0;
  dropped = 0;

  constructor(readonly capacity: number) {}

  push(entry: TrainerLogEntry): void {
    if (this.items.length < this.capacity) {
      this.items.push(entry);

      return;
    }

    this.items[this.oldest] = entry;
    this.oldest = (this.oldest + 1) % this.capacity;
    this.dropped += 1;
  }

  ordered(): readonly TrainerLogEntry[] {
    return [...this.items.slice(this.oldest), ...this.items.slice(0, this.oldest)];
  }
}

export interface TrainerLogOptions {
  /** Monotonic clock shared with the devices; entry times come only from it. */
  readonly clock: SimClock;
  /** Epoch milliseconds, read once for the `startedAt` anchor. */
  readonly wallClockMs: () => number;
  /** Trainer samples, trainer connection status and shift presses arrive on the bus. */
  readonly bus: EventBus;
  readonly capacity?: number;
}

/** Bus facts: trainer samples, trainer connection changes and shift presses. */
function observeBus(bus: EventBus, record: (fact: TrainerLogFact) => void): void {
  bus.subscribe("trainer.data", (event) => {
    record({
      kind: "sample",
      ...(event.powerW !== undefined && { powerW: event.powerW }),
      ...(event.cadenceRpm !== undefined && { cadenceRpm: event.cadenceRpm }),
      ...(event.speedMps !== undefined && { speedMps: event.speedMps }),
    });
  });
  bus.subscribe("device.status", (event) => {
    if (event.kind === "trainer") record({ kind: "connection", status: event.status });
  });
  bus.subscribe("controller.button", (event) => {
    if (event.pressed && (event.button === "shiftUp" || event.button === "shiftDown"))
      record({
        kind: "shift",
        direction: event.button === "shiftUp" ? "up" : "down",
        source: event.source,
      });
  });
}

/**
 * The recorder behind the sink. record() is synchronous and only appends to a ring
 * buffer, so attaching the log never sends, repeats or delays a trainer command.
 */
export function createTrainerLog(options: TrainerLogOptions): TrainerLog {
  const { clock } = options;
  const startS = clock.nowS();
  const startedAt = new Date(options.wallClockMs()).toISOString();
  const ring = new EntryRing(options.capacity ?? TRAINER_LOG_CAPACITY);
  let sampleMs = -Infinity;

  const nowMs = (): number => Math.round((clock.nowS() - startS) * 1000);

  const record = (fact: TrainerLogFact): void => {
    const tMs = nowMs();

    if (fact.kind === "sample") {
      if (tMs - sampleMs < SAMPLE_SPACING_MS) return;
      sampleMs = tMs;
    }

    ring.push({ tMs, ...fact });
  };

  observeBus(options.bus, record);

  return {
    record,
    export() {
      const entries = ring.ordered();

      return {
        format: "voltonaut.trainer-log",
        version: 1,
        startedAt,
        exportedAtMs: nowMs(),
        capacity: ring.capacity,
        droppedEntries: ring.dropped,
        summary: summarizeTrainerLog(entries),
        entries,
      };
    },
  };
}
