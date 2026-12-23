// `npm run doctor`: controllo di Salotto su questo PC. Uscita 1 se manca qualcosa di necessario.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CONFIG_DIR, PORT } from "../src/config.js";
import { realDeps, report, runDoctor } from "../src/doctor.js";
import { lanInfo } from "../src/network.js";
import { platform } from "../src/platform/index.js";
import type { Run } from "../src/platform/types.js";

const exec = promisify(execFile);
const run: Run = (file, args, opts) => exec(file, args, { timeout: opts?.timeout ?? 8000, windowsHide: true });

// Fuori da Linux la rotta predefinita si legge in sottofondo: si avvia la lettura e si aspetta un attimo.
platform().routes.defaultInterface();
if (platform().id !== "linux") await new Promise((r) => setTimeout(r, 1500));

const checks = await runDoctor({
  ...realDeps,
  run,
  platform: platform(),
  node: platform().tools().node,
  uid: process.getuid?.() ?? 0,
  nodeVersion: process.version,
  execPath: process.execPath,
  port: PORT,
  dataDir: CONFIG_DIR,
  env: process.env,
  lanIp: () => lanInfo()?.ip ?? null,
});
const { text, failed } = report(checks);
console.log(text);
process.exit(failed ? 1 : 0);
