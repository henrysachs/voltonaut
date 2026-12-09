import { expect, it } from "vitest";

import { FITNESS_MACHINE_CONTROL_POINT, FITNESS_MACHINE_STATUS } from "../uuids.js";
import { flush, NEUTRAL, openRig, ProcedureRig } from "./procedureRig.js";

const LATE = "Verspätete FTMS-Antwort. Neu verbinden; Widerstand unbekannt.";
const AFTER_DEADLINE = "FTMS-Antwort nach Frist. Neu verbinden; Widerstand unbekannt.";
const UNCONFIRMED = "FTMS-Übertragung unbestätigt. Neu verbinden; Widerstand unbekannt.";

it("resolves a procedure once its write completed and its indication succeeded", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  expect(rig.writes.map(({ bytes, mode }) => [bytes, mode])).toEqual([
    [[...NEUTRAL], "withResponse"],
  ]);
  rig.indicate(0x80, 0x11, 1);
  rig.settleWrite();

  await expect(done).resolves.toBe(true);
  expect(rig.failures).toEqual([]);
  expect(rig.logKinds()).toEqual(["write", "result"]);
});

it("ignores an indication for another opcode and waits for its own", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.settleWrite();
  rig.indicate(0x80, 0x07, 1);
  await flush();
  // Still pending: a second procedure is refused without a write.
  await expect(rig.procedure.run(0x00, Uint8Array.of(0))).resolves.toBe(false);
  expect(rig.writes).toHaveLength(1);
  rig.indicate(0x80, 0x11, 1);

  await expect(done).resolves.toBe(true);
});

it("ignores a success indication while nothing is pending", async () => {
  const rig = await openRig();

  rig.advanceS(10);
  rig.indicate(0x80, 0x11, 1);

  expect(rig.failures).toEqual([]);
  expect(rig.logKinds()).toEqual(["result"]);
});

it.each([
  { afterS: 2.9, inTime: true, failures: 0 },
  { afterS: 3, inTime: false, failures: 1 },
] as const)(
  "an indication $afterS s after the write is in time: $inTime",
  async ({ afterS, inTime, failures }) => {
    const rig = await openRig();
    const done = rig.procedure.run(0x11, NEUTRAL);

    await flush();
    rig.settleWrite();
    await flush();
    rig.advanceS(afterS);
    rig.indicate(0x80, 0x11, 1);

    await expect(done).resolves.toBe(inTime);
    expect(rig.failures).toEqual(Array.from({ length: failures }, () => [LATE, false]));
    expect(rig.logKinds().filter((kind) => kind === "timeout")).toHaveLength(failures);
  },
);

it.each([
  { afterS: 2.9, inTime: true, failures: 0 },
  { afterS: 3, inTime: false, failures: 1 },
] as const)(
  "a write completing $afterS s after its indication is in time: $inTime",
  async ({ afterS, inTime, failures }) => {
    const rig = await openRig();
    const done = rig.procedure.run(0x11, NEUTRAL);

    await flush();
    rig.indicate(0x80, 0x11, 1);
    rig.advanceS(afterS);
    rig.settleWrite();

    await expect(done).resolves.toBe(inTime);
    expect(rig.failures).toEqual(Array.from({ length: failures }, () => [AFTER_DEADLINE, false]));
    expect(rig.log.filter(({ kind }) => kind === "timeout")).toEqual(
      Array.from({ length: failures }, () => ({ kind: "timeout", opCode: 0x11 })),
    );
  },
);

it("fails once on a malformed indication and ignores everything after it", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.indicate(0x80, 0x11);
  rig.indicate(0x80, 0x11, 9);

  await expect(done).resolves.toBe(false);
  expect(rig.failures).toEqual([
    ["Ungültige FTMS-Antwort. Neu verbinden; Widerstand unbekannt.", false],
  ]);
  expect(rig.logKinds()).toEqual(["write", "invalidResult"]);
  expect(rig.unsubscribed).toEqual([FITNESS_MACHINE_CONTROL_POINT, FITNESS_MACHINE_STATUS]);
});

it("reports a refused control right as lost authority", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x00, Uint8Array.of(0));

  await flush();
  rig.indicate(0x80, 0x00, 5);

  await expect(done).resolves.toBe(false);
  expect(rig.failures).toEqual([
    ["Trainer verweigert Steuerrechte. Andere Apps/Uhr trennen und neu verbinden.", true],
  ]);
});

it("names the trainer's result when it does not acknowledge", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.indicate(0x80, 0x11, 3);

  await expect(done).resolves.toBe(false);
  expect(rig.failures).toEqual([
    ["Trainer meldet invalidParam. Messwerte bleiben verfügbar; neu verbinden.", false],
  ]);
});

it("fails a procedure whose write is rejected and logs it", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.settleWrite(false);

  await expect(done).resolves.toBe(false);
  expect(rig.failures).toEqual([[UNCONFIRMED, false]]);
  expect(rig.log.at(-1)).toEqual({ kind: "writeFailed", opCode: 0x11 });
});

it("neither logs nor fails a write rejected after disposal", async () => {
  const rig = await openRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  await flush();
  rig.procedure.dispose();
  rig.settleWrite(false);
  await flush();

  await expect(done).resolves.toBe(false);
  expect(rig.failures).toEqual([]);
  expect(rig.logKinds()).toEqual(["write"]);
});

it("refuses to start a procedure on a clock that is not finite", async () => {
  const rig = await openRig();

  rig.nowS = () => Number.NaN;

  await expect(rig.procedure.run(0x11, NEUTRAL)).resolves.toBe(false);
  expect(rig.writes).toEqual([]);
  expect(rig.failures).toEqual([["Ungültige FTMS-Uhr. Neu verbinden.", false]]);
});

it("does not write once disposed before the write was due", async () => {
  const rig = new ProcedureRig();
  const done = rig.procedure.run(0x11, NEUTRAL);

  rig.procedure.dispose();
  await flush();

  await expect(done).resolves.toBe(false);
  expect(rig.writes).toEqual([]);
  await expect(rig.procedure.run(0x11, NEUTRAL)).resolves.toBe(false);
});
