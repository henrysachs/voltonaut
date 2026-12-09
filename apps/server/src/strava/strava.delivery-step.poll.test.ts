import { expect, it } from "vitest";
import { uploadFixture } from "./strava.scheduler-fixture.spec.js";
import { RATE_KNOWN, READ_EXHAUSTED } from "./strava.step-fixture.spec.js";

const shutdown = new AbortController().signal;

/** An upload fixture whose durable budget already knows Strava's limits, as a hint check needs. */
async function hintFixture() {
  const state = await uploadFixture();
  state.rates.reserve("poll", state.time.nowMs);
  state.rates.observe(RATE_KNOWN, 200, state.time.nowMs, state.time.nowMs, "poll");

  return state;
}

/** An upload Strava is still processing, with its first poll due. */
async function processingFixture() {
  const state = await uploadFixture();
  await state.step.submitNext(shutdown);
  state.time.nowMs = 21500;
  const current = state.b.jobs.own("owner", state.rideId);

  if (current === undefined) throw new Error("missing processing upload");

  return { ...state, current };
}

it("reschedules a due poll for 15 s when another owner holds the credential lease", async () => {
  const { a, b, peer, step, rideId, time } = await processingFixture();
  b.credentials.claimWork("owner", "submit", time.nowMs);
  await step.pollNext(shutdown);

  expect(peer.resources.pollCalls).toBe(0);
  expect(a.jobs.own("owner", rideId)?.progress).toMatchObject({ nextPollAtMs: 36500 });
});

it("does not poll a ride another owner stopped while this one claimed it", async () => {
  const { b, peer, step, time } = await processingFixture();
  const pending = step.pollNext(shutdown);
  b.jobs.stop("owner", "policy", time.nowMs);
  await pending;

  expect(peer.resources.pollCalls).toBe(0);
});

it("does not poll an upload another owner already saw delivered", async () => {
  const { b, peer, step, time, current } = await processingFixture();
  const pending = step.pollNext(shutdown);
  b.jobs.pollResult(current, { kind: "delivered", activityId: "7" }, time.nowMs);
  await pending;

  expect(peer.resources.pollCalls).toBe(0);
});

it("does not poll an upload another owner rescheduled for later", async () => {
  const { b, peer, step, current } = await processingFixture();
  const pending = step.pollNext(shutdown);
  b.jobs.deferPoll(current, 99999);
  await pending;

  expect(peer.resources.pollCalls).toBe(0);
});

it("does not poll while the read budget is spent", async () => {
  const { a, rates, peer, step, rideId, time } = await processingFixture();
  rates.reserve("poll", time.nowMs);
  rates.observe(READ_EXHAUSTED, 200, time.nowMs, time.nowMs, "poll");
  await step.pollNext(shutdown);

  expect(peer.resources.pollCalls).toBe(0);
  // The claimed step left the poll due; it is not pushed back by the unclaimed-lease retry.
  expect(a.jobs.own("owner", rideId)?.progress).toMatchObject({ nextPollAtMs: 21500 });
});

it.each([
  { processing: "authorization", revision: 1 },
  { processing: "http", revision: 0 },
] as const)(
  "asks for an authorization check only after an authorization poll failure ($processing)",
  async ({ processing, revision }) => {
    const { a, peer, step } = await processingFixture();
    peer.resources.processing = processing;
    await step.pollNext(shutdown);

    expect(peer.resources.pollCalls).toBe(1);
    expect(a.credentials.connection("owner")?.authorizationHintRevision).toBe(revision);
  },
);

it.each([
  { athleteFault: "none", refreshes: 0 },
  { athleteFault: "unauthorized", refreshes: 1 },
] as const)(
  "refreshes a hinted connection only when Strava rejects its token ($athleteFault)",
  async ({ athleteFault, refreshes }) => {
    const { hints, peer, step } = await hintFixture();
    peer.resources.athleteFault = athleteFault;
    hints.hint("42");
    const before = peer.resources.refreshCalls;
    await step.checkNextHint(shutdown);

    expect(peer.resources.athleteCalls).toBe(1);
    expect(peer.resources.refreshCalls - before).toBe(refreshes);
  },
);

it("does not verify a hinted connection whose credentials are not ready", async () => {
  const { a, hints, peer, step } = await hintFixture();
  a.db.$client.exec("UPDATE strava_connections SET access_expires_at = 0");
  peer.resources.refreshFault = "http";
  hints.hint("42");
  const before = peer.resources.refreshCalls;
  await step.checkNextHint(shutdown);

  // The hint reached the refresh, which failed, so the token was never verified.
  expect(peer.resources.refreshCalls - before).toBe(1);
  expect(peer.resources.athleteCalls).toBe(0);
});
