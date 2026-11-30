import { expect, it } from "vitest";
import type { GattProfile } from "../transport.js";
import {
  DEVICE_INFORMATION_SERVICE,
  FIRMWARE_REVISION,
  ZWIFT_PLAY_MEASUREMENT,
  ZWIFT_PLAY_CONTROL_POINT,
  ZWIFT_PLAY_COMMAND_RESPONSE,
} from "../uuids.js";
import {
  rig,
  noop,
  PLAY_PROFILE,
  RIDE_ON,
  RIGHT_PRESSED,
  RIGHT_RELEASED,
} from "../testdata/playRig.js";

const FIRMWARE_PROFILE: GattProfile = {
  services: [
    ...PLAY_PROFILE.services,
    {
      uuid: DEVICE_INFORMATION_SERVICE,
      characteristics: [{ uuid: FIRMWARE_REVISION, properties: ["read"], descriptors: [] }],
    },
  ],
};

function deviceText(text: string): DataView {
  return new DataView(new TextEncoder().encode(text).buffer);
}

async function started(target: Readonly<ReturnType<typeof rig>>) {
  const connecting = target.adapter.select();
  await expect
    .poll(() => target.operations().filter((op) => op.startsWith("write:")).length)
    .toBeGreaterThan(0);

  return { connecting };
}

it("reads the firmware revision once, after the RideOn reply, and shows it without other effects", async () => {
  const target = rig({
    profile: FIRMWARE_PROFILE,
    read: () => Promise.resolve(deviceText("1.3.1\0")),
  });

  const repaints: (string | undefined)[] = [];

  target.adapter.onFirmware(() => {
    repaints.push(target.adapter.firmware());
  });
  expect(target.adapter.firmware()).toBeUndefined();

  const { connecting } = await started(target);

  expect(target.operations()).toEqual([
    `subscribe:${ZWIFT_PLAY_MEASUREMENT}`,
    `subscribe:${ZWIFT_PLAY_COMMAND_RESPONSE}`,
    `write:${ZWIFT_PLAY_CONTROL_POINT}:${RIDE_ON}`,
  ]);
  target.reply();
  expect(target.operations().at(-1)).toBe(`read:${FIRMWARE_REVISION}`);
  target.reply();
  target.input(RIGHT_RELEASED);
  await connecting;
  expect(target.adapter.status()).toBe("ready");
  expect(target.adapter.firmware()).toBe("1.3.1");
  expect(repaints).toEqual(["1.3.1"]);
  expect(target.operations().filter((op) => op.startsWith("read:"))).toHaveLength(1);
  expect(target.events()).toEqual([]);
});

it.each([
  { outcome: "never settles", read: () => new Promise<DataView>(noop) },
  { outcome: "fails", read: () => Promise.reject(new Error("GATT read failed")) },
])(
  "confirms the side and shifts while the firmware read $outcome",
  async ({ read }: Readonly<{ read: () => Promise<DataView> }>) => {
    const target = rig({ profile: FIRMWARE_PROFILE, read });
    const { connecting } = await started(target);

    target.reply();
    target.input(RIGHT_PRESSED);
    await connecting;
    expect(target.adapter.status()).toBe("ready");
    target.input(RIGHT_RELEASED);
    target.input(RIGHT_PRESSED);
    expect(target.adapter.firmware()).toBeUndefined();
    expect(target.events()).toMatchObject([
      { button: "shiftUp", pressed: true },
      { button: "shiftUp", pressed: false },
      { button: "shiftUp", pressed: true },
    ]);
    expect(target.operations()).toContain(`read:${FIRMWARE_REVISION}`);
  },
);
