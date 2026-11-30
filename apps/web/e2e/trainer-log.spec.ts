/// <reference types="node" />
// oxlint-disable typescript/prefer-readonly-parameter-types -- Playwright owns mutable Page and Download handles.
import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import {
  parseTrainerLogExport,
  summarizeTrainerLog,
  type TrainerLogEntry,
  type TrainerLogExport,
} from "@voltonaut/ble";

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

  // The shift's target may wait up to one 250-ms slot behind a grade target: export until a
  // shift → target → 0x11 write → success chain is measured. The log only grows.
  await expect
    .poll(async () => (await download(page)).log.summary.shiftToAckMs.count)
    .toBeGreaterThanOrEqual(1);

  const { file, log } = await download(page);
  await file.saveAs(test.info().outputPath("trainer-log.json"));

  expect(file.suggestedFilename()).toMatch(/^voltonaut-trainer-log-.+\.json$/u);
  expect(hasDevice(log.entries, "Sim-Trainer")).toBe(true);
  expect(log.summary).toEqual(summarizeTrainerLog(log.entries));
  expect(log.summary.shiftToAckMs.count).toBeGreaterThanOrEqual(1);
  expect(log.summary.ackLatencyMs.count).toBeGreaterThanOrEqual(1);
  expect(log.droppedEntries).toBe(0);
});
