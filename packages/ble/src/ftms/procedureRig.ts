import type { ReadOnlyBytes } from "../bytes.js";
import { IsolatedTrainerLog } from "../isolatedTrainerLog.js";
import { createManualClock, type SimClock } from "../sim/clock.js";
import { createManualTicker } from "../sim/tick.js";
import type { TrainerLogFact } from "../trainerLog.js";
import type { CharacteristicRef, GattWriteMode, NotificationListener } from "../transport.js";
import { FITNESS_MACHINE_CONTROL_POINT, FITNESS_MACHINE_STATUS } from "../uuids.js";
import { ControlProcedure, type ControlTransport } from "./controlProcedure.js";
import { settle } from "./controlTestRig.js";

/** A write the procedure sent, settled by the test. */
interface HeldWrite {
  readonly bytes: readonly (number | undefined)[];
  readonly mode: GattWriteMode | undefined;
  readonly settle: (ok: boolean) => void;
}

/** A subscription the procedure asked for, granted by the test (or at once). */
interface HeldSubscription {
  readonly uuid: string;
  readonly grant: () => void;
}

/**
 * One ControlProcedure on a hand-driven transport, clock and ticker. Writes stay open until the
 * test settles them, so the order of write completion and indication is the test's to choose.
 */
export class ProcedureRig {
  private readonly manualClock = createManualClock(100);
  readonly ticker = createManualTicker();
  readonly writes: HeldWrite[] = [];
  readonly failures: (readonly [string, boolean])[] = [];
  readonly log: TrainerLogFact[] = [];
  /** Characteristic uuids whose subscription the procedure ended. */
  readonly unsubscribed: string[] = [];
  readonly held: HeldSubscription[] = [];
  private readonly listeners = new Map<string, NotificationListener>();
  readonly procedure: ControlProcedure;
  /** Clock override for non-finite times; the manual clock otherwise. */
  nowS: (() => number) | undefined;

  constructor(
    options: { readonly holdSubscriptions?: boolean; readonly withoutLog?: boolean } = {},
  ) {
    const clock: SimClock = { nowS: () => (this.nowS ?? this.manualClock.nowS)() };

    const transport: ControlTransport = {
      write: (_ref: CharacteristicRef, payload: ReadOnlyBytes, mode?: GattWriteMode) =>
        new Promise<void>((resolve, reject) => {
          this.writes.push({
            bytes: Array.from({ length: payload.length }, (_, index) => payload.at(index)),
            mode,
            settle: (ok) => {
              if (ok) resolve();
              else reject(new Error("write failed"));
            },
          });
        }),
      subscribe: (ref: CharacteristicRef, listener: NotificationListener) =>
        new Promise((resolve) => {
          const grant = (): void => {
            this.listeners.set(ref.characteristicUuid, listener);
            resolve(() => {
              this.unsubscribed.push(ref.characteristicUuid);
            });
          };

          if (options.holdSubscriptions === true)
            this.held.push({ uuid: ref.characteristicUuid, grant });
          else grant();
        }),
    };

    this.procedure = new ControlProcedure(
      transport,
      clock,
      this.ticker,
      (reason, lost) => {
        this.failures.push([reason, lost]);
      },
      options.withoutLog === true
        ? undefined
        : new IsolatedTrainerLog({
            record: (fact) => {
              this.log.push(fact);
            },
          }),
    );
  }

  advanceS(deltaS: number): void {
    this.manualClock.advanceS(deltaS);
  }

  /** An indication on the control point, as raw bytes. */
  indicate(...bytes: readonly number[]): void {
    this.listeners.get(FITNESS_MACHINE_CONTROL_POINT)?.(
      new DataView(Uint8Array.from(bytes).buffer),
    );
  }

  /** A Fitness Machine Status notification, as raw bytes. */
  status(...bytes: readonly number[]): void {
    this.listeners.get(FITNESS_MACHINE_STATUS)?.(new DataView(Uint8Array.from(bytes).buffer));
  }

  /** Settles the last write the procedure sent. */
  settleWrite(ok = true): void {
    this.writes.at(-1)?.settle(ok);
  }

  logKinds(): readonly string[] {
    return this.log.map((fact) => fact.kind);
  }
}

/** Lets every queued promise step run. */
export const flush = (): Promise<void> => settle();

/** A rig whose control point subscription is open and acknowledged. */
export async function openRig(
  statusNotifications = true,
  withoutLog = false,
): Promise<ProcedureRig> {
  const rig = new ProcedureRig({ withoutLog });
  const opened = rig.procedure.open(statusNotifications);

  await flush();

  if (!(await opened)) throw new Error("control point did not open");

  return rig;
}

export const NEUTRAL = Uint8Array.of(0x11, 0, 0, 0x28, 0, 0x33, 0);
