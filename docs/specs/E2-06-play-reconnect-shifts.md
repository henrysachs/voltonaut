# Spec E2-06 – Play-Schaltungen über Reconnect zählen

- **Roadmap-Bezug:** `docs/07-roadmap.md` → E2, Abnahme „100 Drücke, 0 verloren, 0 doppelt“; Issue #54 (Teil von #194)
- **Status:** Review
- **Betroffene Module:** `packages/ble` (Testdaten, Firmware-Read), `apps/web/src/game` (Test), `apps/web/src/ui/connect` (Gerätedialog)

## Ziel

Belegen, dass jeder Druck einer Play-Seitentaste genau einen Gang schaltet: über Adapter, Bus, Ride-Session, Worker und Engine, auch bei wiederholten Statuspaketen, beiden Griffen gleichzeitig und einem Reconnect mitten in der Fahrt. Vor der ersten Fahrt am 30.11.2026 klären, ob ein über den Reconnect gehaltener Druck doppelt schaltet. Zusätzlich zeigt der Gerätedialog die Firmware jedes Controllers, damit Henry sie ohne Zwift Companion ablesen kann.

## Befund: gehaltener Druck über einen Reconnect

Der Mechanismus existiert. Bleibt die Taste über Trennung und Wiederverbindung gedrückt und meldet der Griff danach erneut „gedrückt“, entstehen zwei Schaltintents für einen Druck. Ein Probetest durch den echten Adapter lieferte `[true, false, true, false]` statt `[true, false]`. Der bestehende Test „releases on disconnect, reconnects the approved device …“ in `adapter.test.ts` zeigt dieselbe Folge.

Die Hardware-Mitschnitte vom 20.11.2026 sprechen gegen eine Sperre nach dem Reconnect ([Takt der Tastenstatus](../02-bluetooth.md#takt-der-tastenstatus-und-reconnect)):

- Nach `RideOn` senden die Griffe keinen `0x07`-Zustand, bis sich eine Eingabe ändert.
- Seitentasten waren 120–210 ms gedrückt. Der erste Reconnect-Versuch startet 1 s nach dem Trennsignal.
- Ein „gedrückt“ nach dem Reconnect ist deshalb ein neuer Druck, außer der Fahrer hat die Seitentaste über die ganze Unterbrechung gehalten (siehe bekannte Grenze unten).

**Entscheidung:** Ein von `stop()` erzeugtes Loslassen gilt als endgültig. Die nächste „gedrückt“-Meldung nach dem Reconnect zählt als neuer Druck. Es gibt keinen sitzungsübergreifenden Zustand pro Slot und keine zeitbasierte Entprellung. Eine Sperre bis zum ersten „losgelassen“ würde den ersten echten Druck nach jeder Trennung mitten im Druck verlieren. Mit dieser Sperre schlug der neue 100-Druck-Test fehl (99 statt 100 Intents).

## Abnahmekriterien

- [x] AK1 – 100 Drücke über beide echten Play-Adapter auf einem Bus ergeben genau 100 `controller.button`-Intents in Druckreihenfolge (50 `shiftUp`, 50 `shiftDown`) und genau 100 Loslass-Ereignisse.
- [x] AK2 – Nach jedem Druck steht der Gang der echten Engine (Loopback-Worker) genau auf Start ± Drücke; Verlauf zwischen Gangindex 2 und 19 ohne Begrenzung.
- [x] AK3 – Jeder Druck sendet drei gleiche „gedrückt“- und zehn gleiche „losgelassen“-Pakete (Takt der Mitschnitte); Wiederholungen schalten nicht.
- [x] AK4 – Acht überlappende Paare: beide Griffe gleichzeitig gedrückt, Pakete verschachtelt.
- [x] AK5 – Rechter Griff trennt mitten im Druck. Der Druck zählt einmal, das Loslassen wird einmal ergänzt, der linke Griff schaltet währenddessen weiter, und der erste Druck nach dem Reconnect zählt einmal.
- [x] AK6 – Linker Griff trennt zwischen zwei Drücken, verbindet neu, der nächste Druck zählt einmal.
- [x] AK7 – Bietet das Profil `0x2A26` mit `read`, liest der Adapter es einmal pro Verbindung, erst nach der angenommenen `RideOn`-Antwort. Ohne Device Information gibt es keinen Read.
- [x] AK8 – Der Gerätedialog zeigt unter **Technische Details** „Firmware: <Text>“ oder „Firmware: nicht gelesen“, nur für Controller-Slots. Die Zeile aktualisiert sich, sobald der Read fertig ist.
- [x] AK9 – Kein Verhalten hängt von der Firmware ab. Ein fehlgeschlagener oder nie beendeter Read lässt Seitenbestätigung und Schalten unverändert.

## Testplan (`docs/10-testing.md`)

| AK      | Ebene                    | Datei                                                                                              |
| ------- | ------------------------ | -------------------------------------------------------------------------------------------------- |
| AK1–AK6 | Integration ohne Browser | `apps/web/src/game/playShifting.loopback.test.ts`                                                  |
| AK5     | Unit (bestehend)         | `packages/ble/src/zwift-play/adapter.test.ts` (Reconnect-Fall)                                     |
| AK3     | BLE-Replay (bestehend)   | `packages/ble/src/zwift-play/adapter.replay.test.ts` (Hardware-Mitschnitte)                        |
| AK7     | BLE-Replay               | `packages/ble/src/zwift-play/clickV2.replay.test.ts` (Click-v2-Read → `1.2.0`)                     |
| AK7–AK9 | Unit                     | `packages/ble/src/zwift-play/adapter.firmware.test.ts` (Read nach RideOn-Antwort, hängend, Fehler) |
| AK8     | Unit                     | `apps/web/src/ui/connect/dialog.test.ts` (Anzeige, Aktualisierung nach spätem Read)                |

Die Paketbytes im Test sind byte-gleich mit den Seitentasten-Paketen der Mitschnitte. Fixtures bleiben unverändert.

## Nicht-Ziele

Play-Firmware 2.0.1, Haptik, verschlüsselter Handshake, Auto-Repeat bei Halten, zeitbasierte Entprellung.

## Offene Fragen / Risiken

- Bekannte Grenze: Hält der Fahrer eine Seitentaste über die ganze Unterbrechung, schaltet derselbe Druck nach dem Reconnect ein zweites Mal, sobald der Griff ein Paket sendet. `0x07` trägt den ganzen Tastenzustand. Am rechten Griff erzeugt schon eine Bewegung des analogen Paddels Pakete im Median-Abstand von 90 ms (465 Pakete in 456 s), an beiden Griffen jede andere Taste. Woran Henry es erkennt: ein zusätzlicher Gangsprung ohne neuen Druck, genau wenn der Slot von „Neu verbinden …“ auf „Verbunden“ wechselt. Ein Druck am anderen Griff korrigiert ihn. **UNVERIFIED:** ob ein Griff einen gehaltenen Zustand ohne andere Eingabe länger als etwa 0,9 s wiederholt.
- Kommt Auto-Repeat bei Halten (Roadmap E2), muss diese Entscheidung neu geprüft werden.
- **UNVERIFIED:** Firmwaretext der Play-Griffe; kein Mitschnitt enthält ihn. Ein E2E mit nativem Fake fehlt, weil der Play-Fake kein Device Information anbietet.
- **UNVERIFIED:** dass der Read direkt nach der `RideOn`-Antwort die Tastenmeldungen an echter Hardware nicht stört. Kein Mitschnitt liest `0x2A26` nach `RideOn` ([Firmware-Revision](../02-bluetooth.md#firmware-revision-0x2a26)).
- Nach fünf fehlgeschlagenen Versuchen (bis 15 s) bleibt der Slot auf `error` und verlangt einen Klick. Das gehört zu #54, nicht zu diesem Teilschritt.

## Nachweisstand

Implementiert: Test, Testdaten-Export, Firmware-Read nach der `RideOn`-Antwort und Anzeige. Softwaregeprüft: am Artefakt mit `mise run check`. An echter Hardware geprüft: nein. Bereitgestellt: nein.

## Doku-Updates

- [x] Spec · [x] `docs/02-bluetooth.md` (Takt der Tastenstatus, Firmware-Revision) · [x] Roadmap-Absatz (Checkbox bleibt offen bis zur Hardwareabnahme) · [ ] ADR (nicht nötig)
