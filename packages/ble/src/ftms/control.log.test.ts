import { expect, it } from "vitest";
import { toHex } from "../bytes.js";
import type { TrainerLogEntry, TrainerLogExport, TrainerLogFact } from "../trainerLog.js";
import { TrainerAdapterRig } from "./adapterTestRig.js";
import type { TrainerAuthority } from "./authority.js";
import type { SimulationCommand } from "./controlCodec.js";
import { ControlTestRig, settle } from "./controlTestRig.js";

const COMMAND: SimulationCommand = {
  type: "simulation",
  gradePct: 4.5,
  windMps: 0,
  crr: 0.004,
  cwKgPerM: 0.51,
};

/** 0x11, wind 0, grade 450 (0.01 %), crr 40 (1e-4), cw 51 (0.01 kg/m). */
const COMMAND_BYTES = "11 00 00 c2 01 28 33";

type Rig = Readonly<Pick<ControlTestRig, "control" | "advance" | "cadence" | "ack" | "attach">>;

function grade(r: Rig, gradePct: number): void {
  r.control.forward({ paused: false, commands: [{ ...COMMAND, gradePct }] });
}

/** Coalescing, cadence loss, a write timeout, a reconnect and a permission loss. */
async function ride(r: Rig & Readonly<Pick<ControlTestRig, "lost">>): Promise<void> {
  await r.control.enable();
  await r.advance(0.25);
  r.cadence(90);
  grade(r, 4.5);
  await settle();
  grade(r, 6);
  grade(r, 7);
  await r.advance(0.25);
  r.cadence(0);
  grade(r, 8);
  await r.advance(0.5);
  r.cadence(90);
  await r.advance(0.25);
  r.ack(false);
  grade(r, 2);
  await r.advance(0.25);
  await r.advance(3);
  r.cadence(90);
  grade(r, 3);
  await r.advance(0.25);
  r.control.detach();
  r.attach();
  r.ack(true);
  await r.control.enable();
  await r.advance(0.25);
  r.cadence(90);
  grade(r, 5);
  await r.advance(0.25);
  r.lost();
  r.cadence(90);
  grade(r, 9);
  await r.advance(0.25);
}

function sent(writes: readonly ControlTestRig["writes"][number][]) {
  return writes.map((write) => ({ ...write, bytes: toHex(write.bytes) }));
}

function kinds(entries: readonly TrainerLogEntry[]): readonly TrainerLogEntry["kind"][] {
  return entries.map((entry) => entry.kind);
}

function exported(r: Readonly<Pick<ControlTestRig, "log">>): TrainerLogExport {
  if (r.log === undefined) throw new Error("rig was built without a log");

  return r.log.export();
}

/** Every authority the control publishes to its listeners (dialog, HUD), in order. */
function published(r: Readonly<Pick<ControlTestRig, "control">>): readonly TrainerAuthority[] {
  const seen: TrainerAuthority[] = [];

  r.control.subscribe(() => {
    seen.push(r.control.view().authority);
  });

  return seen;
}

/** Facts the recorder takes from the bus; every other entry came through the control's sink. */
const BUS_KINDS: ReadonlySet<TrainerLogEntry["kind"]> = new Set(["sample", "connection", "shift"]);

it("sends and publishes the same with no log, a log, a wrapped log and a throwing sink", async () => {
  const plain = new ControlTestRig();
  const logged = new ControlTestRig(1, "recorder");
  const wrapped = new ControlTestRig(1, "recorder", 1);
  const throwing = new ControlTestRig(1, "throwing");
  const expected = published(plain);

  const authorities = {
    log: published(logged),
    wrapped: published(wrapped),
    throwing: published(throwing),
  };

  await ride(plain);
  await ride(logged);
  await ride(wrapped);
  await ride(throwing);

  const writes = sent(plain.writes);

  expect({
    log: sent(logged.writes),
    wrapped: sent(wrapped.writes),
    throwing: sent(throwing.writes),
  }).toEqual({ log: writes, wrapped: writes, throwing: writes });
  expect(authorities).toEqual({ log: expected, wrapped: expected, throwing: expected });
  expect(throwing.control.view()).toEqual(plain.control.view());
  expect(logged.control.view()).toEqual(plain.control.view());
  // The ride exercises every path: two enables, coalescing, a timeout and a loss. The timed-out
  // 2 % is never repeated; 3 % is the engine's current target, offered again after re-enable.
  expect(plain.simGrades()).toEqual([0, 450, 700, 800, 200, 0, 300, 500]);
  expect(expected.map((authority) => authority.kind)).toEqual(
    expect.arrayContaining(["active", "failed", "lost"]),
  );

  const entries = exported(logged).entries;

  expect(entries.filter((entry) => entry.kind === "write")).toHaveLength(plain.writes.length);
  // Every control fact reached the throwing sink, so every hook threw and changed nothing.
  expect(throwing.thrown).toBe(entries.filter((entry) => !BUS_KINDS.has(entry.kind)).length);
  // Capacity 1 overwrote on every entry but the first while commands were flowing.
  expect(exported(wrapped)).toMatchObject({
    capacity: 1,
    droppedEntries: entries.length - 1,
    entries: [entries.at(-1)],
  });

  for (const r of [plain, logged, wrapped, throwing]) r.control.dispose();
});

function hex(writes: readonly TrainerAdapterRig["writes"][number][]): readonly string[] {
  return writes.map((write) => toHex(write.bytes));
}

it("connects and enables through the adapter while its log sink throws", async () => {
  const thrown: TrainerLogFact["kind"][] = [];
  const plain = new TrainerAdapterRig();

  const throwing = new TrainerAdapterRig(1, {
    record: (fact) => {
      thrown.push(fact.kind);
      throw new Error("log sink down");
    },
  });

  await plain.adapter.connect();
  await plain.adapter.control.enable();
  await throwing.adapter.connect();
  await throwing.adapter.control.enable();

  expect(throwing.adapter.status()).toBe("ready");
  expect(throwing.adapter.control.view()).toEqual(plain.adapter.control.view());
  expect(hex(throwing.writes)).toEqual(hex(plain.writes));
  expect(hex(throwing.writes)).toEqual(["00", "07", "11 00 00 00 00 00 00"]);
  expect(thrown.slice(0, 2)).toEqual(["device", "authority"]);
});

it("records target, write and ACK in order with times from the injected clock", async () => {
  const r = new ControlTestRig(1, "recorder");
  await r.control.enable();
  await r.advance(0.25);
  r.cadence(90);
  r.ack(false);
  grade(r, 4.5);
  await settle();
  r.clock.advanceS(0.12);
  r.notify([0x80, 0x11, 1]);
  await settle();

  const log = exported(r);

  expect(log.entries).toEqual([
    { tMs: 0, kind: "authority", authority: { kind: "acquiring", step: "control" } },
    { tMs: 0, kind: "write", opCode: 0, bytes: "00" },
    { tMs: 0, kind: "result", opCode: 0, result: "success" },
    { tMs: 0, kind: "authority", authority: { kind: "acquiring", step: "start" } },
    { tMs: 0, kind: "write", opCode: 7, bytes: "07" },
    { tMs: 0, kind: "result", opCode: 7, result: "success" },
    { tMs: 0, kind: "authority", authority: { kind: "acquiring", step: "neutral" } },
    { tMs: 0, kind: "write", opCode: 0x11, bytes: "11 00 00 00 00 00 00" },
    { tMs: 0, kind: "result", opCode: 0x11, result: "success" },
    { tMs: 0, kind: "authority", authority: { kind: "active" } },
    { tMs: 250, kind: "sample", cadenceRpm: 90 },
    { tMs: 250, kind: "target", command: COMMAND, bytes: COMMAND_BYTES },
    { tMs: 250, kind: "write", opCode: 0x11, bytes: COMMAND_BYTES },
    { tMs: 370, kind: "result", opCode: 0x11, result: "success" },
  ]);
  expect(log.summary.ackLatencyMs).toEqual({ count: 1, p50Ms: 120, p95Ms: 120, maxMs: 120 });
  r.control.dispose();
});

it("logs a timeout, then no target or write until a new session", async () => {
  const r = new ControlTestRig(1, "recorder");
  await r.control.enable();
  await r.advance(0.25);
  r.cadence(90);
  r.ack(false);
  grade(r, 4.5);
  await settle();
  await r.advance(3);
  r.cadence(90);
  grade(r, 6);
  await r.advance(0.25);

  const log = exported(r);
  const timeoutAt = log.entries.findIndex((entry) => entry.kind === "timeout");

  expect(log.entries[timeoutAt]).toEqual({ tMs: 3250, kind: "timeout", opCode: 0x11 });
  expect(log.entries[timeoutAt + 1]).toMatchObject({
    tMs: 3250,
    kind: "authority",
    authority: { kind: "failed", reconnectRequired: true },
  });
  expect(kinds(log.entries.slice(timeoutAt + 2))).toEqual(["sample"]);
  expect(log.summary).toMatchObject({
    ackLatencyMs: { count: 0, p50Ms: null, p95Ms: null, maxMs: null },
    timeouts: 1,
    failures: 1,
    controlLost: 0,
  });
  r.control.dispose();
});

it("logs the Fitness Machine Status that ends control as lost", async () => {
  const r = new ControlTestRig(1, "recorder");
  await r.control.enable();
  r.lost(0xff);

  const log = exported(r);

  expect(log.entries.slice(-2)).toEqual([
    { tMs: 0, kind: "machineStatus", bytes: "ff" },
    {
      tMs: 0,
      kind: "authority",
      authority: { kind: "lost", reason: "Trainer-Steuerrechte verloren. Neu verbinden." },
    },
  ]);
  expect(log.summary.controlLost).toBe(1);
  r.control.dispose();
});

it("logs a refused write and a malformed indication before the failure they cause", async () => {
  const refused = new ControlTestRig(1, "recorder");
  refused.failWrite();
  await refused.control.enable();

  expect(kinds(exported(refused).entries)).toEqual([
    "authority",
    "write",
    "result",
    "writeFailed",
    "authority",
  ]);

  const malformed = new ControlTestRig(1, "recorder");
  malformed.ack(false);
  const enabling = malformed.control.enable();
  await settle();
  malformed.notify([0x80, 0x00]);
  await enabling;

  const entries = exported(malformed).entries;

  expect(entries.at(-2)).toEqual({ tMs: 0, kind: "invalidResult", bytes: "80 00" });
  expect(entries.at(-1)).toMatchObject({ kind: "authority", authority: { kind: "failed" } });
  refused.control.dispose();
  malformed.control.dispose();
});
