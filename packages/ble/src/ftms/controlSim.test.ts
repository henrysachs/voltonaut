import { expect, it } from "vitest";

import { SimControlPoint } from "./controlSim.js";

/** FTMS Control Point result codes (FTMS 4.16.2.22). */
const SUCCESS = 1;
const NOT_SUPPORTED = 2;
const NOT_PERMITTED = 5;
const FAILED = 4;

const REQUEST_CONTROL = [0x00];
const START = [0x07];
const STOP = [0x08, 0x01];
const PAUSE = [0x08, 0x02];
const SIMULATION = [0x11, 0, 0, 0x2c, 0x01, 0x28, 0x33];

/** The response indication as a plain array: [0x80, request opcode, result]. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- The simulator keeps its control phase as mutable state.
function respond(point: SimControlPoint, request: readonly number[]): readonly number[] {
  const response = point.respond(Uint8Array.from(request));

  return Array.from({ length: response.length }, (_, index) => response.at(index));
}

/** Results of a sequence of writes on one fresh control point. */
function results(...requests: readonly (readonly number[])[]): readonly (number | undefined)[] {
  const point = new SimControlPoint();

  return requests.map((request) => respond(point, request)[2]);
}

it("answers each write with a response indication naming the request opcode", () => {
  const point = new SimControlPoint();

  expect(respond(point, REQUEST_CONTROL)).toEqual([0x80, 0x00, SUCCESS]);
  expect(respond(point, START)).toEqual([0x80, 0x07, SUCCESS]);
  expect(respond(point, [0x42])).toEqual([0x80, 0x42, NOT_PERMITTED]);
  expect(respond(point, [])).toEqual([0x80, 0xff, NOT_PERMITTED]);
});

it("grants control, keeps it on a repeated request and refuses a malformed request", () => {
  expect(results(REQUEST_CONTROL, REQUEST_CONTROL, START)).toEqual([SUCCESS, SUCCESS, SUCCESS]);
  expect(results([0x00, 0x00], START)).toEqual([NOT_PERMITTED, NOT_PERMITTED]);
});

it("starts only with control and fails a second start like the Zwift Hub", () => {
  expect(results(START)).toEqual([NOT_PERMITTED]);
  expect(results(REQUEST_CONTROL, START, START)).toEqual([SUCCESS, SUCCESS, FAILED]);
  expect(results(REQUEST_CONTROL, [0x07, 0x00])).toEqual([SUCCESS, NOT_PERMITTED]);
});

it("keeps a running machine started when control is requested again", () => {
  expect(results(REQUEST_CONTROL, START, REQUEST_CONTROL, SIMULATION)).toEqual([
    SUCCESS,
    SUCCESS,
    SUCCESS,
    SUCCESS,
  ]);
});

it("takes simulation parameters only while started and only at their full length", () => {
  expect(results(SIMULATION)).toEqual([NOT_PERMITTED]);
  expect(results(REQUEST_CONTROL, SIMULATION)).toEqual([SUCCESS, NOT_PERMITTED]);
  expect(results(REQUEST_CONTROL, START, SIMULATION)).toEqual([SUCCESS, SUCCESS, SUCCESS]);
  expect(results(REQUEST_CONTROL, START, SIMULATION.slice(0, 6))).toEqual([
    SUCCESS,
    SUCCESS,
    NOT_PERMITTED,
  ]);
  expect(results(REQUEST_CONTROL, START, [...SIMULATION, 0])).toEqual([
    SUCCESS,
    SUCCESS,
    NOT_PERMITTED,
  ]);
});

it("stops a started machine back to owned, so it can start again", () => {
  expect(results(REQUEST_CONTROL, START, STOP, SIMULATION, START)).toEqual([
    SUCCESS,
    SUCCESS,
    SUCCESS,
    NOT_PERMITTED,
    SUCCESS,
  ]);
});

it("refuses stop when not started, pause and a stop without its parameter", () => {
  expect(results(REQUEST_CONTROL, STOP)).toEqual([SUCCESS, NOT_PERMITTED]);
  expect(results(REQUEST_CONTROL, START, PAUSE, SIMULATION)).toEqual([
    SUCCESS,
    SUCCESS,
    NOT_PERMITTED,
    SUCCESS,
  ]);
  expect(results(REQUEST_CONTROL, START, [0x08], SIMULATION)).toEqual([
    SUCCESS,
    SUCCESS,
    NOT_PERMITTED,
    SUCCESS,
  ]);
  expect(results(REQUEST_CONTROL, START, [0x08, 0x01, 0x00], SIMULATION)).toEqual([
    SUCCESS,
    SUCCESS,
    NOT_PERMITTED,
    SUCCESS,
  ]);
});

it("drops control on reset, as a new GATT connection does", () => {
  const point = new SimControlPoint();

  respond(point, REQUEST_CONTROL);
  respond(point, START);
  point.reset();

  expect(respond(point, SIMULATION)[2]).toBe(NOT_PERMITTED);
  expect(respond(point, START)[2]).toBe(NOT_PERMITTED);
  expect(respond(point, REQUEST_CONTROL)[2]).toBe(SUCCESS);
  expect(respond(point, START)[2]).toBe(SUCCESS);
});

it("refuses other opcodes even when they have the length of a known procedure", () => {
  // 0x05 (Set Target Power) and 0x04 (Set Target Resistance) are not procedures the session sends.
  expect(
    results(REQUEST_CONTROL, START, [0x05, 0, 0, 0, 0, 0, 0], [0x04, 0x01], SIMULATION),
  ).toEqual([SUCCESS, SUCCESS, NOT_PERMITTED, NOT_PERMITTED, SUCCESS]);
});

it("never answers with not-supported", () => {
  expect(results(REQUEST_CONTROL, START, STOP, PAUSE, [0x42])).not.toContain(NOT_SUPPORTED);
});
