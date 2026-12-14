import { platform } from "./platform/index.js";
import type { Sink } from "./platform/types.js";

export type { Sink };
export { parseSinks } from "./platform/linux.js";

/** Uscite audio; vuoto se il sistema non sa elencarle. */
export const listSinks = (): Promise<Sink[]> => platform().audio?.list() ?? Promise.resolve([]);

/** Rende `id` l'uscita predefinita, solo se è una di quelle elencate. */
export const setDefaultSink = async (id: number): Promise<boolean> => (await platform().audio?.setDefault(id)) ?? false;
