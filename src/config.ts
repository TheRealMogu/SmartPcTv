import { homedir } from "node:os";
import { join } from "node:path";

const env = process.env;

/** Cartella dati. Sovrascrivibile per prove senza toccare quella vera. */
export const CONFIG_DIR = env.SALOTTO_DIR ?? join(homedir(), ".config", "salotto");
export const SITES_FILE = join(CONFIG_DIR, "sites.json");
export const CHROME_PROFILE_DIR = join(CONFIG_DIR, "chrome-profile");

/**
 * Fase 1: solo loopback. Il bind sulla LAN arriva in fase 3, con il token.
 */
export const HOST = "127.0.0.1";
export const PORT = Number(env.SALOTTO_PORT ?? 3000);

export const DEBUG_HOST = "127.0.0.1";
export const DEBUG_PORT = 9222;

export const TV_URL = `http://${HOST}:${PORT}/tv`;

export const CHROME_BIN = env.SALOTTO_CHROME ?? "google-chrome-stable";
/** SALOTTO_NO_CHROME=1: avvia solo il server (prove, sviluppo). */
export const LAUNCH_CHROME = env.SALOTTO_NO_CHROME !== "1";
