import {
  createPlayRig,
  LEFT_PRESSED,
  LEFT_RELEASED,
  RIGHT_PRESSED,
  RIGHT_RELEASED,
} from "@voltonaut/ble/testdata";
import {
  createEventBus,
  DEFAULT_RIDER_PROFILE,
  type DeviceEvent,
  type EventBus,
} from "@voltonaut/shared";
import { expect, it } from "vitest";

import { createRideSession, type RideSession } from "./rideSession.js";
import { createLoopbackWorker } from "./testdata/loopbackWorker.js";
import { TEST_LOOP_PATH } from "./testdata/recordedRideHarness.js";

type Side = "left" | "right";

type Grip = ReturnType<typeof createPlayRig>;

type ButtonEvent = Extract<DeviceEvent, { readonly type: "controller.button" }>;

const PRESSED: Readonly<Record<Side, string>> = {
  left: LEFT_PRESSED,
  right: RIGHT_PRESSED,
};

const RELEASED: Readonly<Record<Side, string>> = {
  left: LEFT_RELEASED,
  right: RIGHT_RELEASED,
};

/** The right side button shifts up, the left one down (docs/02-bluetooth.md §4). */
const SHIFT = { left: "shiftDown", right: "shiftUp" } as const satisfies Record<Side, string>;

const GEAR_STEP: Readonly<Record<Side, number>> = { left: -1, right: 1 };

/**
 * The captured grips (fixtures/ble/zwift-play-*-hardware-20261120.json) repeat a held
 * side button 2-3 times and the released state about ten times.
 */
const HELD_REPEATS = 3;

const RELEASED_REPEATS = 10;

function send(grip: Readonly<Grip>, hex: string, times: number): void {
  for (let frame = 0; frame < times; frame += 1) grip.input(hex);
}

function repeated(side: Side, count: number): Side[] {
  return Array.from({ length: count }, () => side);
}

/** Shift intents on the bus: the buttons of pressed edges, in order. */
function intents(buttons: readonly ButtonEvent[]): readonly ButtonEvent["button"][] {
  return buttons.flatMap((event) => (event.pressed ? [event.button] : []));
}

function press(grip: Readonly<Grip>, side: Side): void {
  send(grip, PRESSED[side], HELD_REPEATS);
  send(grip, RELEASED[side], RELEASED_REPEATS);
}

function writes(grip: Readonly<Grip>): number {
  return grip.operations().filter((operation) => operation.startsWith("write:")).length;
}

/** Answers the next RideOn; the next frame proves the side. */
async function answerHandshake(grip: Readonly<Grip>, count: number): Promise<void> {
  await expect.poll(() => writes(grip)).toBe(count);
  grip.reply();
}

async function connect(grip: Readonly<Grip>, side: Side): Promise<void> {
  const connected = grip.adapter.select();

  await answerHandshake(grip, 1);
  grip.input(RELEASED[side]);
  await connected;
  expect(grip.adapter.status()).toBe("ready");
}

/** The first reconnect attempt is due one second after the drop. */
async function reconnect(grip: Readonly<Grip>): Promise<void> {
  expect(grip.adapter.status()).toBe("reconnecting");
  grip.clock.advanceS(1);
  grip.ticker.tick();
  await answerHandshake(grip, 2);
}

function gear(session: Readonly<RideSession>): number {
  const index = session.snapshot()?.gear.index;

  if (index === undefined) throw new Error("Expected a worker snapshot");

  return index;
}

/** Both grips as real Play adapters on one bus, connected and side-confirmed. */
async function connectedGrips(bus: Readonly<EventBus>): Promise<Readonly<Record<Side, Grip>>> {
  const grips = {
    left: createPlayRig({ bus, side: "left" }),
    right: createPlayRig({ bus, side: "right" }),
  };

  grips.left.setId("left-grip");
  grips.right.setId("right-grip");
  await connect(grips.left, "left");
  await connect(grips.right, "right");

  return grips;
}

/** What the phases drive: the grips, and a settle step after each group of presses. */
type Driver = Readonly<{
  grips: Readonly<Record<Side, Readonly<Grip>>>;
  settle: (pressed: readonly Side[]) => void;
}>;

/** The grips on one bus, the real worker driver behind the ride session. */
async function ride() {
  const worker = createLoopbackWorker();
  const bus = createEventBus();
  const buttons: ButtonEvent[] = [];

  bus.subscribe("controller.button", (event) => {
    buttons.push(event);
  });

  const session = createRideSession(
    {
      bus,
      worldPath: TEST_LOOP_PATH,
      profile: DEFAULT_RIDER_PROFILE,
      source: "ble",
      clockScale: 1,
    },
    () => worker.port,
  );

  const grips = await connectedGrips(bus);

  worker.advanceMs(100);

  const script: Side[] = [];
  const actualGears: number[] = [];
  const expectedGears: number[] = [];
  let expected = gear(session);

  /** Lets the engine tick, then records the gear against the presses since the last call. */
  const settle = (pressed: readonly Side[]): void => {
    worker.advanceMs(100);
    script.push(...pressed);
    expected += pressed.reduce((sum, side) => sum + GEAR_STEP[side], 0);
    expectedGears.push(expected);
    actualGears.push(gear(session));
  };

  const driver: Driver = { grips, settle };

  return { driver, buttons, script, actualGears, expectedGears };
}

function singlePresses({ grips, settle }: Driver, sides: readonly Side[]): void {
  for (const side of sides) {
    press(grips[side], side);
    settle([side]);
  }
}

/** Both grips held at once: their frames interleave on the bus. */
function overlappingPairs({ grips, settle }: Driver, count: number): void {
  for (let pair = 0; pair < count; pair += 1) {
    grips.right.input(RIGHT_PRESSED);
    grips.left.input(LEFT_PRESSED);
    grips.right.input(RIGHT_PRESSED);
    grips.left.input(LEFT_PRESSED);
    grips.right.input(RIGHT_RELEASED);
    grips.left.input(LEFT_PRESSED);
    send(grips.left, LEFT_RELEASED, RELEASED_REPEATS);
    send(grips.right, RIGHT_RELEASED, RELEASED_REPEATS);
    settle(["right", "left"]);
  }
}

/** The right grip drops mid-press, the left one keeps shifting, then the right one returns. */
async function rightDropsMidPress(driver: Driver): Promise<void> {
  const { grips, settle } = driver;

  // Its held frames arrive, its release is lost.
  send(grips.right, RIGHT_PRESSED, HELD_REPEATS);
  grips.right.drop();
  settle(["right"]);
  singlePresses(driver, ["left", "left"]);
  await reconnect(grips.right);

  // The first press after the reconnect proves the side and shifts once.
  singlePresses(driver, ["right"]);
  await expect.poll(() => grips.right.adapter.status()).toBe("ready");
}

async function leftDropsBetweenPresses(driver: Driver): Promise<void> {
  const { grips } = driver;

  grips.left.drop();
  await reconnect(grips.left);
  singlePresses(driver, ["left"]);
  await expect.poll(() => grips.left.adapter.status()).toBe("ready");
}

it("turns 100 Play presses into exactly 100 gear steps across repeats, interleaving and reconnects", async () => {
  const { driver, buttons, script, actualGears, expectedGears } = await ride();

  // 48 single presses: eight up, eight down, three times (gear 11 to 19 and back).
  for (let block = 0; block < 3; block += 1) {
    singlePresses(driver, [...repeated("right", 8), ...repeated("left", 8)]);
  }

  overlappingPairs(driver, 8);
  await rightDropsMidPress(driver);
  await leftDropsBetweenPresses(driver);
  // 31 presses: down to gear 2, up to 18, back to the start gear.
  singlePresses(driver, [...repeated("left", 8), ...repeated("right", 16), ...repeated("left", 7)]);

  expect(script).toHaveLength(100);
  expect(intents(buttons)).toEqual(script.map((side) => SHIFT[side]));
  expect(buttons.filter((event) => !event.pressed)).toHaveLength(100);
  expect(actualGears).toEqual(expectedGears);
});
