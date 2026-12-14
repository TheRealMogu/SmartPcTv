import { platform } from "./platform/index.js";
import type { VolumeState } from "./platform/types.js";

/** Volume attuale in percentuale. */
export const getVolume = (): Promise<VolumeState> => platform().volume.get();

/** Cambia il volume a passi (default 5%), mai oltre il 100%. Toglie il muto se sale. */
export const stepVolume = (deltaPercent: number): Promise<VolumeState> => platform().volume.step(deltaPercent);
