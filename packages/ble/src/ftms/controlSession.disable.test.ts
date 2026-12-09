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

const STOPPED =
  "Stop vom Trainer bestätigt; keine Aussage über physischen Stillstand. Erneute Freigabe erfordert Neuverbindung.";

it("takes a target while acquiring control and sends it once active", async () => {
  const rig = new ControlTestRig();
  const release = rig.holdWrites();
  const enabling = rig.control.enable();

  await settle();
  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  expect(rig.control.view().target).toEqual(COMMAND);
  release();
  await enabling;
  await rig.advance(0.25);

  expect(rig.simGrades()).toEqual([0, 450]);
});

it("fails, asking for a reconnect, when disabled while acquiring", async () => {
  const rig = new ControlTestRig();
  const release = rig.holdWrites();
  const enabling = rig.control.enable();

  await settle();
  await rig.control.disable();
  release();
  await enabling;

  expect(rig.control.view().authority).toEqual({
    kind: "failed",
    reason: "Deaktiviert während ausstehendem Verfahren. Widerstand unbekannt; neu verbinden.",
    reconnectRequired: true,
  });
  expect(rig.writes.map(({ opcode }) => opcode)).toEqual([0]);
});

/** The authority as one word, with the acquiring step. */
function authorityStep(rig: Readonly<Pick<ControlTestRig, "control">>): string {
  const { authority } = rig.control.view();

  return authority.kind === "acquiring" ? `acquiring:${authority.step}` : authority.kind;
}

it("stops through neutral and Stop, then stays inactive until a reconnect", async () => {
  const rig = new ControlTestRig();
  const kinds: string[] = [];

  await rig.control.enable();
  await rig.advance(0.25);
  rig.control.subscribe(() => {
    kinds.push(authorityStep(rig));
  });
  await rig.control.disable();

  expect(rig.writes.map(({ opcode }) => opcode)).toEqual([0, 7, 0x11, 0x11, 8]);
  expect(rig.control.view()).toMatchObject({
    authority: { kind: "inactive", reason: STOPPED },
    available: false,
    hardware: "stopAcknowledged",
  });
  expect(kinds[0]).toBe("acquiring:stopping");
  expect(kinds.at(-1)).toBe("inactive");

  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  await rig.control.enable();
  await rig.advance(1);
  expect(rig.writes).toHaveLength(5);
});

it("waits out the rest of the slot before the neutral stop command", async () => {
  const rig = new ControlTestRig();

  await rig.control.enable();
  await rig.advance(0.25);
  rig.cadence(90);
  rig.control.forward({ paused: false, commands: [COMMAND] });
  await settle();
  expect(rig.writes).toHaveLength(4);

  rig.clock.advanceS(0.1);
  const disabling = rig.control.disable();

  await settle();
  // Disabling ends the target at once; a new one is not taken while stopping.
  rig.control.forward({ paused: false, commands: [{ ...COMMAND, gradePct: 6 }] });
  await settle();
  expect(rig.writes).toHaveLength(4);
  expect(rig.control.view().target).toBeUndefined();
  await rig.advance(0.15);
  await disabling;

  expect(rig.simGrades()).toEqual([0, 450, 0]);
  expect(rig.writes.at(-1)?.opcode).toBe(8);
});
