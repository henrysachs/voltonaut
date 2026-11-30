import { afterEach, expect, it, vi } from "vitest";
import { createEventBus } from "@voltonaut/shared";
import {
  createManualClock,
  createManualTicker,
  createRideDeviceSet,
  createSimDeviceTransports,
  createSimScript,
  createTrainerLog,
  parseTrainerLogExport,
  type TrainerLogEntry,
} from "@voltonaut/ble";
import { createTestDocument, type TestNodeView } from "../../testdata/dom.js";
import { mountConnectDialog } from "./dialog.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle(rounds = 20): Promise<void> {
  if (rounds === 0) return;
  await Promise.resolve();
  await settle(rounds - 1);
}

function rig() {
  const document = createTestDocument();
  const bus = createEventBus();
  const clock = createManualClock();
  const ticker = createManualTicker();
  const trainerLog = createTrainerLog({ clock, wallClockMs: () => Date.UTC(2026, 10, 30, 7), bus });
  const blobs: Blob[] = [];
  const revoked: string[] = [];

  const { trainer } = createRideDeviceSet({
    bus,
    clock,
    ticker,
    clockScale: 1,
    transports: createSimDeviceTransports({
      ticker,
      samples: createSimScript([{ powerW: 200, cadenceRpm: 90, heartRateBpm: 120 }]),
    }),
    trainerLog,
  });

  vi.stubGlobal("document", {
    ...document,
    createElement(tag: string) {
      return Object.assign(document.createElement(tag), { dataset: {} });
    },
  });
  vi.stubGlobal("URL", {
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- The stub keeps the native Blob to read the downloaded bytes back.
    createObjectURL(blob: Blob): string {
      blobs.push(blob);

      return "blob:trainer-log";
    },
    revokeObjectURL(url: string): void {
      revoked.push(url);
    },
  });
  mountConnectDialog([{ label: "Trainer", adapter: trainer, trainerLog }], bus);

  return { document, clock, ticker, trainer, blobs, revoked };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Native Blob values from the URL stub are only read.
async function downloaded(blobs: readonly Blob[]): Promise<readonly TrainerLogEntry[]> {
  const text = (await blobs.at(0)?.text()) ?? "";
  const parsed = parseTrainerLogExport(text);

  if (!parsed.ok) throw new Error(parsed.failure.reason);

  return parsed.value.entries;
}

it("downloads the trainer log from the device dialog with target, write and ACK in order", async () => {
  vi.useFakeTimers();
  const r = rig();
  await r.trainer.connect();
  await settle();
  r.document.find("Widerstand aktivieren").click();
  await settle();
  r.clock.advanceS(0.25);
  r.ticker.tick();
  r.trainer.control.forward({
    paused: false,
    commands: [{ type: "simulation", gradePct: 6, windMps: 0, crr: 0.004, cwKgPerM: 0.51 }],
  });
  await settle();
  r.document.find("Trainerprotokoll exportieren (JSON)").click();

  expect(r.document.created.map((node: TestNodeView) => node.download)).toContain(
    "voltonaut-trainer-log-2026-11-30T07-00-00.000Z.json",
  );

  const entries = await downloaded(r.blobs);
  const targetAt = entries.findIndex((entry) => entry.kind === "target");

  expect(entries.slice(0, 3)).toEqual([
    { tMs: 0, kind: "connection", status: "connecting" },
    { tMs: 0, kind: "device", name: "Sim-Trainer" },
    { tMs: 0, kind: "connection", status: "handshaking" },
  ]);
  expect(entries.slice(targetAt, targetAt + 3)).toEqual([
    {
      tMs: 250,
      kind: "target",
      command: { type: "simulation", gradePct: 6, windMps: 0, crr: 0.004, cwKgPerM: 0.51 },
      bytes: "11 00 00 58 02 28 33",
    },
    { tMs: 250, kind: "write", opCode: 0x11, bytes: "11 00 00 58 02 28 33" },
    { tMs: 250, kind: "result", opCode: 0x11, result: "success" },
  ]);
  expect(r.revoked).toEqual([]);
  vi.advanceTimersByTime(1000);
  expect(r.revoked).toEqual(["blob:trainer-log"]);
  await r.trainer.disconnect();
});
