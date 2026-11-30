import type { TrainerLogFact, TrainerLogSink } from "./trainerLog.js";

/**
 * The only form in which trainer code holds a log sink. A throwing record() ends here, so a
 * broken recorder cannot suppress a write, skip an authority change or fail a session
 * (AGENTS.md §3 rule 9). The private member makes the type nominal: control options accept
 * this class, not a raw sink. Without a sink it records nothing.
 */
export class IsolatedTrainerLog {
  readonly record: (fact: TrainerLogFact) => void;

  constructor(private readonly sink: TrainerLogSink | undefined) {
    let warned = false;

    this.record = (fact) => {
      try {
        this.sink?.record(fact);
      } catch {
        if (!warned) console.warn("[trainer] log sink threw; control continues unchanged");
        warned = true;
      }
    };
  }
}
