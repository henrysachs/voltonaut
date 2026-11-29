import type { TrainerLog, TrainerLogExport } from "@voltonaut/ble";
import { button } from "../button.js";

export type TrainerLogReader = Readonly<Pick<TrainerLog, "export">>;

export function trainerLogFilename(
  exported: Readonly<Pick<TrainerLogExport, "startedAt">>,
): string {
  return `voltonaut-trainer-log-${exported.startedAt.replaceAll(":", "-")}.json`;
}

function download(exported: TrainerLogExport): void {
  const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = trainerLogFilename(exported);
  anchor.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/** Technical-details control: a user click downloads the in-memory trainer log as JSON. */
export function renderTrainerLogExport(log: TrainerLogReader): HTMLElement {
  const group = document.createElement("div");
  const note = document.createElement("p");

  const exportButton = button("Trainerprotokoll exportieren (JSON)", () => {
    download(log.export());
  });

  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Trainerprotokoll");
  note.textContent =
    "Seit dem Laden der Seite: Ziele, Control-Point-Writes und ACKs, Status, Verbindung und Messwerte mit Zeitstempel. Nur im Speicher, vor dem Neuladen exportieren. Die ACK-Latenz ist nicht der gefühlte Widerstand; den zeigen die Leistungswerte.";
  exportButton.setAttribute("class", "btn btn--secondary");
  group.append(note, exportButton);

  return group;
}
