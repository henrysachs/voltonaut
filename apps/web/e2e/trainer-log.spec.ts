/// <reference types="node" />
// oxlint-disable typescript/prefer-readonly-parameter-types -- Playwright owns mutable Page and Download handles.
import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { parseTrainerLogExport, type TrainerLogEntry, type TrainerLogExport } from "@voltonaut/ble";

function devices(page: Page) {
  return page.getByRole("dialog", { name: "Bluetooth-Geräte", exact: true });
}

function trainerCard(page: Page) {
  return devices(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Trainer", exact: true }) });
}

async function exported(file: Download): Promise<TrainerLogExport> {
  const path = await file.path();
  const parsed = parseTrainerLogExport(await readFile(path, "utf8"));

  if (!parsed.ok) throw new Error(parsed.failure.reason);

  return parsed.value;
}

/** One user click on the export button, read back through the package parser. */
async function download(page: Page): Promise<{ file: Download; log: TrainerLogExport }> {
  const pending = page.waitForEvent("download");
  await trainerCard(page)
    .getByRole("button", { name: "Trainerprotokoll exportieren (JSON)", exact: true })
    .click();
  const file = await pending;

  return { file, log: await exported(file) };
}

function complete(chain: readonly number[]): boolean {
  return (
    !chain.includes(-1) && chain.every((index, at) => at === 0 || index > (chain[at - 1] ?? 0))
  );
}

/** Index of the first entry at or after `from` that matches, or -1. */
function next(
  entries: readonly TrainerLogEntry[],
  from: number,
  matches: (entry: TrainerLogEntry) => boolean,
): number {
  const offset = entries.slice(from).findIndex((entry) => matches(entry));

  return offset === -1 ? -1 : from + offset;
}

/**
 * Shift → engine target → the next 0x11 write, carrying that target or a newer one that
 * replaced it in the 250-ms slot → its success ACK. Returns the four indexes, -1 if missing.
 */
function shiftChain(entries: readonly TrainerLogEntry[]): readonly number[] {
  const shiftAt = next(entries, 0, (entry) => entry.kind === "shift");
  const targetAt = next(entries, shiftAt + 1, (entry) => entry.kind === "target");

  const writeAt = next(
    entries,
    targetAt + 1,
    (entry) => entry.kind === "write" && entry.opCode === 0x11,
  );

  const write = entries[writeAt];

  const carried = entries
    .slice(targetAt, writeAt)
    .some(
      (entry) => entry.kind === "target" && write?.kind === "write" && entry.bytes === write.bytes,
    );

  const ackAt = next(
    entries,
    writeAt + 1,
    (entry) => entry.kind === "result" && entry.opCode === 0x11 && entry.result === "success",
  );

  return [shiftAt, targetAt, carried ? writeAt : -1, ackAt];
}

function hasDevice(entries: readonly TrainerLogEntry[], name: string): boolean {
  return entries.some((entry) => entry.kind === "device" && entry.name === name);
}

test("Sim ride: enable, shift and export a trainer log with target, write and ACK in order", async ({
  page,
}) => {
  await page.goto("/?sim=1");
  await expect(page.getByTestId("hud-status")).toHaveText("Sim connected");
  await page.getByRole("button", { name: "Geräte verbinden", exact: true }).click();
  await devices(page).getByRole("button", { name: "Widerstand aktivieren", exact: true }).click();
  await expect(
    devices(page).getByRole("group", { name: "Rollenschaltung", exact: true }),
  ).toHaveAttribute("data-authority", "active");
  await devices(page).getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(devices(page)).not.toBeVisible();

  const gear = await page.getByTestId("hud-gear").innerText();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("hud-gear")).not.toHaveText(gear);

  await page.getByRole("button", { name: "Geräte verbinden", exact: true }).click();
  await trainerCard(page).getByText("Technische Details", { exact: true }).click();

  // The shift's target may wait up to one 250-ms slot behind a grade target: export until
  // its write and ACK are in. The log only grows, so the last export holds the chain too.
  await expect
    .poll(async () => complete(shiftChain((await download(page)).log.entries)))
    .toBe(true);

  const { file, log } = await download(page);
  const chain = shiftChain(log.entries);
  await file.saveAs(test.info().outputPath("trainer-log.json"));

  expect(file.suggestedFilename()).toMatch(/^voltonaut-trainer-log-.+\.json$/u);
  expect(hasDevice(log.entries, "Sim-Trainer")).toBe(true);
  expect(chain).not.toContain(-1);
  expect(complete(chain)).toBe(true);
  expect(log.summary.ackLatencyMs.count).toBeGreaterThanOrEqual(1);
  expect(log.droppedEntries).toBe(0);
});
