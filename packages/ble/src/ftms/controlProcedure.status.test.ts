import { expect, it } from "vitest";

import { FITNESS_MACHINE_CONTROL_POINT, FITNESS_MACHINE_STATUS } from "../uuids.js";
import { flush, NEUTRAL, openRig, ProcedureRig } from "./procedureRig.js";

it("subscribes to machine status only when asked to", async () => {
  const rig = await openRig(false);

  rig.procedure.dispose();

  expect(rig.unsubscribed).toEqual([FITNESS_MACHINE_CONTROL_POINT]);
});

it.each([
  [0xff, "Trainer-Steuerrechte verloren. Neu verbinden."],
  [0x01, "Trainer wurde zurückgesetzt. Neu verbinden."],
])("fails as lost authority on machine status %i", async (opcode, reason) => {
  const rig = await openRig();

  rig.status(opcode);

  expect(rig.failures).toEqual([[reason, true]]);
  expect(rig.log).toEqual([{ kind: "machineStatus", bytes: opcode.toString(16).padStart(2, "0") }]);
});

it("logs other and empty machine status without failing", async () => {
  const rig = await openRig();

  rig.status(0x04);
  rig.status();

  expect(rig.failures).toEqual([]);
  expect(rig.logKinds()).toEqual(["machineStatus", "machineStatus"]);
});

it("ignores machine status and indications after disposal", async () => {
  const rig = await openRig();

  rig.procedure.dispose();
  rig.status(0xff);
  rig.indicate(0x80, 0x11, 1);

  expect(rig.failures).toEqual([]);
  expect(rig.log).toEqual([]);
});

it("ends every subscription and the deadline ticker on disposal", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.procedure.dispose();
  rig.advanceS(10);
  rig.ticker.tick();

  await expect(done).resolves.toBe(false);
  expect(rig.unsubscribed).toEqual([FITNESS_MACHINE_CONTROL_POINT, FITNESS_MACHINE_STATUS]);
  expect(rig.failures).toEqual([]);
});

it("times out a pending procedure on the ticker at its deadline", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.advanceS(2.9);
  rig.ticker.tick();
  expect(rig.failures).toEqual([]);
  rig.advanceS(0.1);
  rig.ticker.tick();
  rig.ticker.tick();

  await expect(done).resolves.toBe(false);
  expect(rig.failures).toEqual([
    ["FTMS-Antwort/Write unbestätigt. Neu verbinden; Widerstand unbekannt.", false],
  ]);
});

it("ends a subscription granted only after disposal at once", async () => {
  const rig = new ProcedureRig({ holdSubscriptions: true });
  const opened = rig.procedure.open(true);

  await flush();
  rig.procedure.dispose();
  rig.held[0]?.grant();
  await flush();

  await expect(opened).resolves.toBe(false);
  expect(rig.unsubscribed).toEqual([FITNESS_MACHINE_CONTROL_POINT]);
  expect(rig.held).toHaveLength(1);
});

it("fails late answers, late writes and rejected writes without a log as well", async () => {
  const late = await openRig(true, true);
  const lateDone = late.procedure.run(0x11, NEUTRAL);

  await flush();
  late.settleWrite();
  late.advanceS(3);
  late.indicate(0x80, 0x11, 1);

  const slow = await openRig(true, true);
  const slowDone = slow.procedure.run(0x11, NEUTRAL);

  await flush();
  slow.indicate(0x80, 0x11, 1);
  slow.advanceS(3);
  slow.settleWrite();

  const rejected = await openRig(true, true);
  const rejectedDone = rejected.procedure.run(0x11, NEUTRAL);

  await flush();
  rejected.settleWrite(false);

  await expect(Promise.all([lateDone, slowDone, rejectedDone])).resolves.toEqual([
    false,
    false,
    false,
  ]);
  expect([late.failures, slow.failures, rejected.failures]).toEqual([
    [["Verspätete FTMS-Antwort. Neu verbinden; Widerstand unbekannt.", false]],
    [["FTMS-Antwort nach Frist. Neu verbinden; Widerstand unbekannt.", false]],
    [["FTMS-Übertragung unbestätigt. Neu verbinden; Widerstand unbekannt.", false]],
  ]);
});
