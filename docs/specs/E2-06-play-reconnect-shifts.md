# Spec E2-06 – Play-Schaltungen über Reconnect zählen

- **Roadmap-Bezug:** `docs/07-roadmap.md` → E2, Abnahme „100 Drücke, 0 verloren, 0 doppelt“; Issue #54 (Teil von #194)
- **Status:** Review
- **Betroffene Module:** `packages/ble` (Testdaten), `apps/web/src/game` (Test)

## Ziel

Belegen, dass jeder Druck einer Play-Seitentaste genau einen Gang schaltet: über Adapter, Bus, Ride-Session, Worker und Engine, auch bei wiederholten Statuspaketen, beiden Griffen gleichzeitig und einem Reconnect mitten in der Fahrt. Vor der ersten Fahrt am 30.11.2026 klären, ob ein über den Reconnect gehaltener Druck doppelt schaltet.

## Befund: gehaltener Druck über einen Reconnect

Der Mechanismus existiert. Bleibt die Taste über Trennung und Wiederverbindung gedrückt und meldet der Griff danach erneut „gedrückt“, entstehen zwei Schaltintents für einen Druck. Ein Probetest durch den echten Adapter lieferte `[true, false, true, false]` statt `[true, false]`. Der bestehende Test „releases on disconnect, reconnects the approved device …“ in `adapter.test.ts` zeigt dieselbe Folge.

Die Hardware-Mitschnitte vom 20.11.2026 sprechen gegen eine Sperre nach dem Reconnect ([Takt der Tastenstatus](../02-bluetooth.md#takt-der-tastenstatus-und-reconnect)):

- Nach `RideOn` senden die Griffe keinen `0x07`-Zustand, bis sich eine Taste ändert.
- Seitentasten waren 120–210 ms gedrückt. Der erste Reconnect-Versuch startet 1 s nach dem Trennsignal.
- Ein „gedrückt“ nach dem Reconnect ist deshalb fast immer ein neuer Druck.

**Entscheidung:** Ein von `stop()` erzeugtes Loslassen gilt als endgültig. Die nächste „gedrückt“-Meldung nach dem Reconnect zählt als neuer Druck. Es gibt keinen sitzungsübergreifenden Zustand pro Slot und keine zeitbasierte Entprellung. Eine Sperre bis zum ersten „losgelassen“ würde den ersten echten Druck nach jeder Trennung mitten im Druck verlieren. Mit dieser Sperre schlug der neue 100-Druck-Test fehl (99 statt 100 Intents).

## Abnahmekriterien

- [x] AK1 – 100 Drücke über beide echten Play-Adapter auf einem Bus ergeben genau 100 `controller.button`-Intents in Druckreihenfolge (50 `shiftUp`, 50 `shiftDown`) und genau 100 Loslass-Ereignisse.
- [x] AK2 – Nach jedem Druck steht der Gang der echten Engine (Loopback-Worker) genau auf Start ± Drücke; Verlauf zwischen Gangindex 2 und 19 ohne Begrenzung.
- [x] AK3 – Jeder Druck sendet drei gleiche „gedrückt“- und zehn gleiche „losgelassen“-Pakete (Takt der Mitschnitte); Wiederholungen schalten nicht.
- [x] AK4 – Acht überlappende Paare: beide Griffe gleichzeitig gedrückt, Pakete verschachtelt.
- [x] AK5 – Rechter Griff trennt mitten im Druck. Der Druck zählt einmal, das Loslassen wird einmal ergänzt, der linke Griff schaltet währenddessen weiter, und der erste Druck nach dem Reconnect zählt einmal.
- [x] AK6 – Linker Griff trennt zwischen zwei Drücken, verbindet neu, der nächste Druck zählt einmal.

## Testplan (`docs/10-testing.md`)

| AK      | Ebene                    | Datei                                                                       |
| ------- | ------------------------ | --------------------------------------------------------------------------- |
| AK1–AK6 | Integration ohne Browser | `apps/web/src/game/playShifting.loopback.test.ts`                           |
| AK5     | Unit (bestehend)         | `packages/ble/src/zwift-play/adapter.test.ts` (Reconnect-Fall)              |
| AK3     | BLE-Replay (bestehend)   | `packages/ble/src/zwift-play/adapter.replay.test.ts` (Hardware-Mitschnitte) |

Die Paketbytes im Test sind byte-gleich mit den Seitentasten-Paketen der Mitschnitte. Fixtures bleiben unverändert.

## Nicht-Ziele

Play-Firmware 2.0.1, Haptik, verschlüsselter Handshake, Auto-Repeat bei Halten, zeitbasierte Entprellung.

## Offene Fragen / Risiken

- Bekannte Grenze: Wer die Seitentaste länger hält als die ganze Unterbrechung und dabei weitere Pakete auslöst, bekommt einen zweiten Gang. **UNVERIFIED:** ob ein Griff einen gehaltenen Zustand länger als etwa 0,9 s wiederholt. Ohne Wiederholung kann der Fall auf Hardware nicht auftreten.
- Kommt Auto-Repeat bei Halten (Roadmap E2), muss diese Entscheidung neu geprüft werden.
- Nach fünf fehlgeschlagenen Versuchen (bis 15 s) bleibt der Slot auf `error` und verlangt einen Klick. Das gehört zu #54, nicht zu diesem Teilschritt.

## Nachweisstand

Implementiert: Test und Testdaten-Export. Softwaregeprüft: am Artefakt mit `mise run check`. An echter Hardware geprüft: nein. Bereitgestellt: nein.

## Doku-Updates

- [x] Spec · [x] `docs/02-bluetooth.md` (Takt der Tastenstatus) · [x] Roadmap-Absatz (Checkbox bleibt offen bis zur Hardwareabnahme) · [ ] ADR (nicht nötig)
