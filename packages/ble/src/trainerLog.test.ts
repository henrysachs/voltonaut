import { createEventBus } from "@voltonaut/shared";
import { expect, it } from "vitest";
import { createManualClock } from "./sim/clock.js";
import { summarizeTrainerLog, type TrainerLogEntry, type TrainerLogFact } from "./trainerLog.js";
import { parseTrainerLogExport } from "./trainerLogParse.js";
import { createTrainerLog } from "./trainerLogRecorder.js";

const START_MS = Date.UTC(2026, 10, 30, 7, 0, 0);

function rig(capacity?: number) {
  const bus = createEventBus();
  const clock = createManualClock(500);

  const log = createTrainerLog({
    clock,
    wallClockMs: () => START_MS,
    bus,
    ...(capacity !== undefined && { capacity }),
  });

  return { bus, clock, log };
}

const COMMAND = {
  type: "simulation",
  gradePct: 4.5,
  windMps: 0,
  crr: 0.004,
  cwKgPerM: 0.51,
} as const;

const A = "11 00 00 c2 01 28 33";
const B = "11 00 00 58 02 28 33";
const NEUTRAL = "11 00 00 00 00 00 00";

function at(tMs: number, fact: TrainerLogFact): TrainerLogEntry {
  return { tMs, ...fact };
}

const ACTIVE = { kind: "authority", authority: { kind: "active" } } as const;

/** One acknowledged 0x11 cycle: target and write at `startMs`, the result after `latencyMs`. */
function cycle(
  startMs: number,
  latencyMs: number,
  result: "success" | "failed",
): readonly TrainerLogEntry[] {
  return [
    at(startMs, { kind: "target", command: COMMAND, bytes: A }),
    at(startMs, { kind: "write", opCode: 0x11, bytes: A }),
    at(startMs + latencyMs, { kind: "result", opCode: 0x11, result }),
  ];
}

it("anchors entries to one wall-clock start and monotonic milliseconds", () => {
  const r = rig();
  r.clock.advanceS(0.25);
  r.log.record({ kind: "device", name: "KICKR CORE 1A2B" });

  const exported = r.log.export();

  expect(exported).toMatchObject({
    format: "voltonaut.trainer-log",
    version: 1,
    startedAt: "2026-11-30T07:00:00.000Z",
    exportedAtMs: 250,
    droppedEntries: 0,
    entries: [{ tMs: 250, kind: "device", name: "KICKR CORE 1A2B" }],
  });
});

it("keeps trainer connection changes and shift presses from the bus, nothing else", () => {
  const r = rig();
  const status = { type: "device.status", tS: 0, id: "x" } as const;
  r.bus.publish({ ...status, kind: "trainer", status: "reconnecting" });
  r.bus.publish({ ...status, kind: "heartRate", status: "ready" });
  r.bus.publish({ ...status, kind: "trainer", status: "ready" });

  const button = { type: "controller.button", tS: 0, source: "play-right" } as const;
  r.bus.publish({ ...button, button: "shiftUp", pressed: true });
  r.bus.publish({ ...button, button: "shiftUp", pressed: false });
  r.bus.publish({ ...button, button: "navUp", pressed: true });
  r.bus.publish({ ...button, button: "shiftDown", pressed: true, source: "keyboard" });

  expect(r.log.export().entries).toEqual([
    { tMs: 0, kind: "connection", status: "reconnecting" },
    { tMs: 0, kind: "connection", status: "ready" },
    { tMs: 0, kind: "shift", direction: "up", source: "play-right" },
    { tMs: 0, kind: "shift", direction: "down", source: "keyboard" },
  ]);
  expect(r.log.export().summary.reconnects).toBe(1);
});

it("keeps every sample up to 5 Hz and decimates faster trainers", () => {
  const fast = rig();
  const slow = rig();

  for (let step = 0; step < 10; step += 1) {
    fast.bus.publish({ type: "trainer.data", tS: 0, powerW: 200 + step, cadenceRpm: 90 });
    fast.clock.advanceS(0.1);
    slow.bus.publish({ type: "trainer.data", tS: 0, powerW: 200 + step, speedMps: 9 });
    slow.clock.advanceS(0.25);
  }

  expect(fast.log.export().entries.map((entry) => entry.tMs)).toEqual([0, 200, 400, 600, 800]);
  expect(slow.log.export().entries).toHaveLength(10);
  expect(slow.log.export().entries[1]).toEqual({
    tMs: 250,
    kind: "sample",
    powerW: 201,
    speedMps: 9,
  });
});

it("overwrites the oldest entries once full and reports how many were dropped", () => {
  const r = rig(3);

  for (const name of ["a", "b", "c", "d", "e"]) {
    r.log.record({ kind: "device", name });
    r.clock.advanceS(0.001);
  }

  const exported = r.log.export();

  expect(exported.entries).toEqual([
    { tMs: 2, kind: "device", name: "c" },
    { tMs: 3, kind: "device", name: "d" },
    { tMs: 4, kind: "device", name: "e" },
  ]);
  expect(exported).toMatchObject({ capacity: 3, droppedEntries: 2 });
});

it("measures ACK latency only for targets queued while control is active", () => {
  const summary = summarizeTrainerLog([
    at(0, { kind: "authority", authority: { kind: "acquiring", step: "neutral" } }),
    at(0, { kind: "target", command: COMMAND, bytes: A }),
    at(0, { kind: "write", opCode: 0x11, bytes: NEUTRAL }),
    at(40, { kind: "result", opCode: 0x11, result: "success" }),
    at(40, ACTIVE),
    at(40, { kind: "write", opCode: 0x11, bytes: A }),
    at(90, { kind: "result", opCode: 0x11, result: "success" }),
  ]);

  expect(summary.ackLatencyMs).toEqual({ count: 0, p50Ms: null, p95Ms: null, maxMs: null });
});

it("counts coalesced targets from the first and a dropped target from its requeue", () => {
  const summary = summarizeTrainerLog([
    at(0, ACTIVE),
    at(1000, { kind: "target", command: COMMAND, bytes: A }),
    at(1100, { kind: "target", command: COMMAND, bytes: B }),
    at(1250, { kind: "write", opCode: 0x11, bytes: B }),
    at(1300, { kind: "result", opCode: 0x11, result: "success" }),
    // A was dropped unwritten (rider stopped pedaling) and queued again 4 s later.
    at(2000, { kind: "target", command: COMMAND, bytes: A }),
    at(6000, { kind: "target", command: COMMAND, bytes: A }),
    at(6000, { kind: "write", opCode: 0x11, bytes: A }),
    at(6040, { kind: "result", opCode: 0x11, result: "success" }),
  ]);

  expect(summary.ackLatencyMs).toEqual({ count: 2, p50Ms: 40, p95Ms: 300, maxMs: 300 });
});

it("uses nearest-rank percentiles and ignores failed results and timeouts", () => {
  const summary = summarizeTrainerLog([
    at(0, ACTIVE),
    ...cycle(1000, 30, "success"),
    ...cycle(2000, 10, "success"),
    ...cycle(3000, 100, "success"),
    ...cycle(4000, 20, "success"),
    ...cycle(5000, 40, "success"),
    ...cycle(6000, 5, "failed"),
    at(7000, { kind: "target", command: COMMAND, bytes: A }),
    at(7000, { kind: "write", opCode: 0x11, bytes: A }),
    at(10_000, { kind: "timeout", opCode: 0x11 }),
    at(10_000, {
      kind: "authority",
      authority: { kind: "failed", reason: "x", reconnectRequired: true },
    }),
    at(11_000, { kind: "connection", status: "reconnecting" }),
    at(12_000, { kind: "authority", authority: { kind: "lost", reason: "y" } }),
  ]);

  expect(summary).toMatchObject({
    ackLatencyMs: { count: 5, p50Ms: 30, p95Ms: 100, maxMs: 100 },
    timeouts: 1,
    failures: 1,
    controlLost: 1,
    reconnects: 1,
  });
  expect(summary.note).toContain("not the felt resistance change");
});

it("reads its own JSON export back and rejects anything else", () => {
  const r = rig();
  r.log.record({ kind: "device", name: "Zwift Hub" });
  r.log.record({ kind: "authority", authority: ACTIVE.authority });
  r.log.record({ kind: "target", command: COMMAND, bytes: A });
  r.log.record({ kind: "write", opCode: 0x11, bytes: A });
  r.clock.advanceS(0.05);
  r.log.record({ kind: "result", opCode: 0x11, result: "success" });
  r.log.record({ kind: "timeout", opCode: "subscribe" });
  r.bus.publish({ type: "trainer.data", tS: 0, cadenceRpm: 88 });

  const exported = r.log.export();
  const parsed = parseTrainerLogExport(JSON.stringify(exported));

  expect(parsed).toEqual({ ok: true, value: exported });
  expect(exported.summary.ackLatencyMs.count).toBe(1);
  expect(parseTrainerLogExport("{").ok).toBe(false);
  expect(parseTrainerLogExport(JSON.stringify({ ...exported, format: "other" })).ok).toBe(false);
});
