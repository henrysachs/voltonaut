import type { ConnectionStatus, DeviceAdapter, EventBus } from "@voltonaut/shared";
import type { TrainerControlPanel } from "@voltonaut/ble";
import { button } from "../button.js";
import { renderTrainerControl } from "./trainerControl.js";
import { renderTrainerLogExport, type TrainerLogReader } from "./trainerLogExport.js";

/** The device surface the dialog uses; every BLE adapter (real or sim transport) provides it. */
export interface ConnectableDevice extends DeviceAdapter {
  readonly select: () => Promise<void>;
  readonly description?: () => string;
  /** Firmware Revision String read from the device; shown under technical details only. */
  readonly firmware?: () => string | undefined;
  /** Calls `listener` when a firmware read finishes, so the line repaints without a status change. */
  readonly onFirmware?: (listener: () => void) => () => void;
  readonly control?: TrainerControlPanel;
}

export interface ConnectSlot {
  readonly label: string;
  readonly adapter: ConnectableDevice;
  /** Test-ride log, exported from this slot's technical details. */
  readonly trainerLog?: TrainerLogReader;
}

const STATUS_TEXT: Readonly<Record<ConnectionStatus, string>> = {
  disconnected: "Nicht verbunden",
  connecting: "Verbinden …",
  handshaking: "Einrichten …",
  ready: "Verbunden",
  reconnecting: "Neu verbinden …",
  error: "Verbindung fehlgeschlagen",
};

interface SlotElements {
  readonly row: HTMLElement;
  readonly status: HTMLOutputElement;
  readonly rawStatus: HTMLOutputElement;
  readonly choose: HTMLButtonElement;
  readonly retry: HTMLButtonElement;
  readonly disconnect: HTMLButtonElement;
  readonly description: HTMLParagraphElement;
  readonly actions: HTMLElement;
  readonly diagnostics: HTMLDetailsElement;
  readonly diagnosticBody: HTMLElement;
  readonly firmware: HTMLOutputElement;
}

function deviceButton(label: string): HTMLButtonElement {
  const node = button(label);
  node.setAttribute("class", "btn btn--secondary");
  node.setAttribute("aria-busy", "false");

  return node;
}

/** Firmware line under the technical details; only devices that read firmware get one. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- The details body is the mutable DOM node this row is appended to.
function firmwareOutput(slot: ConnectSlot, diagnosticBody: HTMLElement): HTMLOutputElement {
  const row = document.createElement("p");
  const output = document.createElement("output");

  output.setAttribute("aria-label", `${slot.label} Firmware`);
  row.textContent = "Firmware: ";
  row.append(output);

  if (slot.adapter.firmware !== undefined) diagnosticBody.append(row);

  return output;
}

function slotElements(slot: ConnectSlot): SlotElements {
  const row = document.createElement("section");
  const heading = document.createElement("h3");
  const status = document.createElement("output");
  const rawStatus = document.createElement("output");
  const choose = deviceButton("Gerät wählen");
  const retry = deviceButton("Erneut verbinden");
  const disconnect = deviceButton("Trennen");
  const description = document.createElement("p");
  const actions = document.createElement("div");
  const diagnostics = document.createElement("details");
  const summary = document.createElement("summary");
  const diagnosticBody = document.createElement("div");
  const rawState = document.createElement("p");

  row.setAttribute("class", "device-card");
  heading.textContent = slot.label;
  status.setAttribute("class", "device-card__status");
  status.setAttribute("aria-label", `${slot.label} Verbindung`);
  status.setAttribute("aria-live", "polite");
  rawStatus.setAttribute("aria-label", `${slot.label} Status`);
  description.setAttribute("aria-live", "polite");
  actions.setAttribute("class", "device-card__actions");
  diagnostics.setAttribute("class", "device-card__details");
  summary.textContent = "Technische Details";
  diagnosticBody.setAttribute("class", "device-card__diagnostics");
  rawState.textContent = "Verbindungsstatus: ";
  rawState.append(rawStatus);
  diagnosticBody.append(rawState);
  diagnostics.append(summary, diagnosticBody);
  actions.append(choose, retry, disconnect);
  row.append(heading, status, description, actions, diagnostics);

  return {
    row,
    status,
    rawStatus,
    choose,
    retry,
    disconnect,
    description,
    actions,
    diagnostics,
    diagnosticBody,
    firmware: firmwareOutput(slot, diagnosticBody),
  };
}

function renderSlotState(
  slot: ConnectSlot,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM nodes are mutable render targets; this view only reads their references.
  elements: SlotElements,
  current: ConnectionStatus,
): void {
  elements.status.textContent = STATUS_TEXT[current];
  elements.row.dataset["state"] = current;
  elements.rawStatus.textContent = current;
  elements.firmware.textContent = slot.adapter.firmware?.() ?? "nicht gelesen";
  elements.description.textContent = slot.adapter.description?.() ?? "";
  elements.description.hidden = elements.description.textContent === "";
  elements.retry.hidden = current !== "error";
  elements.disconnect.disabled = current === "disconnected";
  elements.choose.disabled =
    current === "connecting" || current === "handshaking" || current === "reconnecting";
}

function renderSlot(slot: ConnectSlot, bus: EventBus): HTMLElement {
  const elements = slotElements(slot);

  const update = (): void => {
    renderSlotState(slot, elements, slot.adapter.status());
  };

  const connect = async (trigger: ClickTarget, action: () => Promise<void>): Promise<void> => {
    trigger.setAttribute("aria-busy", "true");

    try {
      await action();
    } catch {
      renderSlotState(slot, elements, "error");
    } finally {
      trigger.setAttribute("aria-busy", "false");
    }
  };

  bindActions(slot, elements, connect);
  bus.subscribe("device.status", update);
  slot.adapter.onFirmware?.(update);

  if (slot.adapter.control !== undefined)
    elements.row.append(renderTrainerControl(slot.adapter.control, elements.diagnosticBody));

  if (slot.trainerLog !== undefined)
    elements.diagnosticBody.append(renderTrainerLogExport(slot.trainerLog));

  renderSlotState(slot, elements, slot.adapter.status());

  return elements.row;
}

interface ClickTarget {
  readonly addEventListener: (type: "click", listener: () => void) => void;
  readonly setAttribute: (name: string, value: string) => void;
}

function bindActions(
  slot: ConnectSlot,
  buttons: Readonly<{
    choose: ClickTarget;
    retry: ClickTarget;
    disconnect: ClickTarget;
  }>,
  connect: (trigger: ClickTarget, action: () => Promise<void>) => Promise<void>,
): void {
  buttons.choose.addEventListener("click", () => {
    void connect(buttons.choose, () => slot.adapter.select());
  });
  buttons.retry.addEventListener("click", () => {
    void connect(buttons.retry, () => slot.adapter.connect());
  });
  buttons.disconnect.addEventListener("click", () => {
    void connect(buttons.disconnect, () => slot.adapter.disconnect());
  });
}

export function mountConnectDialog(slots: readonly ConnectSlot[], bus: EventBus): void {
  const open = button("Geräte verbinden");
  const dialog = document.createElement("dialog");
  const header = document.createElement("header");
  const title = document.createElement("h2");
  const close = button("Schließen");
  const body = document.createElement("div");
  const hint = document.createElement("p");
  const setup = document.createElement("details");
  const setupSummary = document.createElement("summary");
  const setupWarning = document.createElement("p");

  open.setAttribute("class", "btn btn--secondary");
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- Keep the navigation hook on the attribute API supported by the existing structural DOM adapter.
  open.setAttribute("data-game-action", "devices");
  dialog.setAttribute("class", "connect-dialog");
  dialog.setAttribute("closedby", "any");
  title.textContent = "Bluetooth-Geräte";
  title.id = "connect-title";
  dialog.setAttribute("aria-labelledby", title.id);
  close.setAttribute("class", "btn btn--secondary");
  close.setAttribute("autofocus", "");
  header.setAttribute("class", "connect-dialog__header");
  body.setAttribute("class", "connect-dialog__body");
  hint.textContent =
    "Trainer, Pulsgurt und Zwift-Controller (Play-Griffe oder Click-v2-Pucks) verbinden. Die Fahrt läuft weiter.";
  setup.setAttribute("class", "connect-dialog__setup");
  setupSummary.textContent = "Vor dem Verbinden";
  setupWarning.textContent =
    "Zwift, Wahoo-App und Uhr vorher trennen. Nur ein Central steuert sinnvoll; Pulsgurte erlauben oft nur 1–2 Verbindungen.";
  setup.append(setupSummary, setupWarning);
  open.addEventListener("click", () => {
    dialog.showModal();
  });
  close.addEventListener("click", () => {
    dialog.close();
  });
  header.append(title, close);
  body.append(hint, setup, ...slots.map((slot) => renderSlot(slot, bus)));
  dialog.append(header, body);
  document.body.append(open, dialog);
}
