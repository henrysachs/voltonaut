import { expect, it } from "vitest";

import type { SimulationCommand } from "./controlCodec.js";
import { ControlTestRig, settle } from "./controlTestRig.js";

const COMMAND: SimulationCommand = {
  type: "simulation",
  gradePct: 4.5,
  windMps: 0,
  crr: 0.004,
  cwKgPerM: 0.51,
};

/** A rig whose control is active, with fresh cadence, after the neutral slot has passed. */
async function activeRig(): Promise<ControlTestRig> {
  const rig = new ControlTestRig();

  await rig.control.enable();
  await rig.advance(0.25);
  rig.cadence(90);

  return rig;
}

function simWrites(writes: readonly { readonly opcode: number }[]): number {
  return writes.filter(({ opcode }) => opcode === 0x11).length;
}

it("starts read-only with the reason to enable", () => {
  expect(new ControlTestRig().control.view().authority).toEqual({
    kind: "inactive",
    reason: "Nur Messwerte. Rollenschaltung ausdrücklich aktivieren.",
  });
});

it("refuses control on an accelerated clock without asking for a reconnect", async () => {
  const rig = new ControlTestRig(2);

  await rig.control.enable();

  expect(rig.control.view().authority).toEqual({
    kind: "failed",
    reason: "Rollenschaltung benötigt Echtzeit (clockScale=1). Neu laden ohne clock=fast.",
    reconnectRequired: false,
  });
  expect(rig.writes).toEqual([]);
});

it("acquires control once, however often it is enabled", async () => {
  const rig = new ControlTestRig();

  await rig.control.enable();
  await rig.control.enable();

  expect(rig.writes.map(({ opcode }) => opcode)).toEqual([0, 7, 0x11]);
});

it.each([{ windMps: 2 }, { crr: 0.005 }, { cwKgPerM: 0.6 }] as const)(
  "sends a target that differs from the acknowledged one only in %o",
  async (change) => {
    const rig = await activeRig();

    rig.control.forward({ paused: false, commands: [COMMAND] });
    await rig.advance(0.25);
    rig.control.forward({ paused: false, commands: [{ ...COMMAND, ...change }] });
    await rig.advance(0.25);

    expect(simWrites(rig.writes)).toBe(3);
    expect(rig.control.view().acknowledged).toEqual({ ...COMMAND, ...change });
  },
);

it("takes no target without cadence", async () => {
  const rig = new ControlTestRig();

  await rig.control.enable();
  rig.control.forward({ paused: false, commands: [COMMAND] });

  expect(rig.control.view().target).toBeUndefined();
});

it("counts cadence fresh for exactly 1.5 s and never from the future", async () => {
  const rig = await activeRig();

  rig.clock.advanceS(1.5);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  expect(rig.control.view().target).toEqual(COMMAND);

  const stale = await activeRig();

  stale.clock.advanceS(1.6);
  stale.control.forward({ paused: false, commands: [COMMAND] });
  expect(stale.control.view().target).toBeUndefined();

  const future = await activeRig();

  future.clock.advanceS(-1);
  future.control.forward({ paused: false, commands: [COMMAND] });
  expect(future.control.view().target).toBeUndefined();
});

it("waits for the slot after the neutral command before the first target", async () => {
  const rig = new ControlTestRig();

  await rig.control.enable();
  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  await settle();
  expect(simWrites(rig.writes)).toBe(1);
  await rig.advance(0.24);
  expect(simWrites(rig.writes)).toBe(1);
  await rig.advance(0.01);
  expect(simWrites(rig.writes)).toBe(2);
});

it("reports an acknowledged target as such and tells its listeners", async () => {
  const rig = await activeRig();
  let changes = 0;

  rig.control.subscribe(() => {
    changes += 1;
  });
  rig.control.forward({ paused: false, commands: [COMMAND] });
  await settle();

  // One change for the new target, one for its acknowledgement.
  expect(changes).toBe(2);
  expect(rig.control.view().hardware).toBe("targetAcknowledged");
});

it("keeps the newest target pending while a write is out, even when cadence updates", async () => {
  const rig = await activeRig();
  const release = rig.holdWrites();

  rig.control.forward({ paused: false, commands: [COMMAND] });
  await settle();
  rig.control.forward({ paused: false, commands: [{ ...COMMAND, gradePct: 6 }] });
  rig.cadence(91);
  release();
  await rig.advance(0.25);

  expect(rig.simGrades().at(-1)).toBe(600);
});

it("drops a pending target that went stale while a write was out", async () => {
  const rig = await activeRig();
  const release = rig.holdWrites();

  rig.control.forward({ paused: false, commands: [COMMAND] });
  await settle();
  rig.control.forward({ paused: false, commands: [{ ...COMMAND, gradePct: 6 }] });
  rig.clock.advanceS(2);
  rig.cadence(90);
  release();
  await rig.advance(0.25);

  expect(rig.simGrades()).not.toContain(600);
});
