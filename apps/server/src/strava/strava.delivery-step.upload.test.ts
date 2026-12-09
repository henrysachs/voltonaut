import { expect, it } from "vitest";
import { StravaProvider } from "./strava.provider.js";
import { schedulerFixture, uploadFixture } from "./strava.scheduler-fixture.spec.js";
import { READ_EXHAUSTED, stepStack } from "./strava.step-fixture.spec.js";

const shutdown = new AbortController().signal;

it("reports whether the provider is configured", async () => {
  const { a, config, clock, step } = await schedulerFixture();
  const disabled = new StravaProvider({ mode: "disabled" });

  expect(step.enabled()).toBe(true);
  expect(stepStack(a, disabled, config, clock).step.enabled()).toBe(false);
});

/** An upload committed as an attempt and a refresh lease, both left behind by a crashed owner. */
async function crashedFixture() {
  const state = await uploadFixture();
  const { a, time } = state;
  const job = a.jobs.prepare(time.nowMs);
  const submit = a.credentials.claimWork("owner", "submit", time.nowMs);

  if (job === undefined || submit === undefined) throw new Error("missing prepared upload");
  a.jobs.dispatch(job, submit, job.authority.consent, time.nowMs);
  a.credentials.releaseWork(submit);
  a.credentials.claimWork("owner", "refresh", time.nowMs);

  return state;
}

it("recovers a crashed submission and an expired refresh lease", async () => {
  const { a, step, rideId, time } = await crashedFixture();
  time.nowMs += 60000;
  step.recover();

  expect(a.jobs.own("owner", rideId)?.progress).toMatchObject({
    kind: "submission_unknown",
    reason: "crash",
  });
  expect(a.credentials.connection("owner")?.credentialState).toBe("uncertain");
});

it("lists the users whose revocation is still pending", async () => {
  const { a, step } = await schedulerFixture();

  expect(step.pendingRevocations()).toEqual([]);
  a.db.$client.exec("UPDATE strava_connections SET status = 'revocation_pending'");
  expect(step.pendingRevocations()).toEqual(["owner"]);
});

it("requeues a prepared upload for 15 s when another owner holds the credential lease", async () => {
  const { a, b, peer, step, rideId, time } = await uploadFixture();
  b.credentials.claimWork("owner", "poll", time.nowMs);
  await step.submitNext(shutdown);

  expect(peer.resources.submitCalls).toBe(0);
  expect(a.jobs.own("owner", rideId)?.progress).toEqual({ kind: "queued", notBeforeMs: 35000 });
});

it("leaves a prepared upload unsent when its credentials cannot be refreshed", async () => {
  const { a, peer, step, rideId } = await uploadFixture();
  a.db.$client.exec("UPDATE strava_connections SET access_expires_at = 0");
  peer.resources.refreshFault = "http";
  await step.submitNext(shutdown);

  expect(peer.resources.submitCalls).toBe(0);
  expect(a.jobs.own("owner", rideId)?.authority).toMatchObject({ reason: "credentials" });
});

it("stops the ride for policy without POSTing when the connection changed since consent", async () => {
  const { a, budget, peer, step, rideId } = await uploadFixture();
  a.db.$client.exec("UPDATE strava_connections SET generation = 'reconnected'");
  await step.submitNext(shutdown);

  expect(peer.resources.submitCalls).toBe(0);
  expect(a.jobs.own("owner", rideId)?.authority).toMatchObject({
    kind: "stopped",
    reason: "policy",
  });
  // No reservation was ever taken, so the durable budget row was never created.
  expect(budget()).toBeUndefined();
});

it("uploads on the overall budget while only the read budget is spent", async () => {
  const { a, rates, peer, step, rideId, time } = await uploadFixture();
  rates.reserve("poll", time.nowMs);
  rates.observe(READ_EXHAUSTED, 200, time.nowMs, time.nowMs, "poll");
  await step.submitNext(shutdown);

  expect(peer.resources.submitCalls).toBe(1);
  expect(a.jobs.own("owner", rideId)?.progress.kind).toBe("processing");
});

it("asks for an authorization check only when Strava refuses the upload token", async () => {
  const { a, grant, peer, step } = await uploadFixture();
  const revision = () => a.credentials.connection("owner")?.authorizationHintRevision;
  peer.resources.revoke(grant.tokens.refreshToken);
  await step.submitNext(shutdown);

  expect(revision()).toBe(1);
});

it("does not ask for an authorization check when Strava fails the upload otherwise", async () => {
  const { a, peer, step } = await uploadFixture();
  peer.resources.submission = "http";
  await step.submitNext(shutdown);

  expect(a.credentials.connection("owner")?.authorizationHintRevision).toBe(0);
});
