// Public control contract only. The adapter-owned handle lives in controlConnection.ts.
export type { TrainerAuthority } from "./authority.js";

export type {
  TrainerControl,
  TrainerControlPanel,
  TrainerControlView,
  TrainerEngineUpdate,
} from "./controlState.js";
