import QRCode from "qrcode";
import { prettyCode } from "./settings.js";

export interface Pairing {
  /** Indirizzo da aprire sul telefono (il codice sta nel frammento: non arriva mai ai log). */
  url: string | null;
  address: string | null;
  code: string;
  qrSvg: string | null;
}

export async function makePairing(ip: string | null, port: number, code: string): Promise<Pairing> {
  if (!ip) return { url: null, address: null, code: prettyCode(code), qrSvg: null };
  const address = `${ip}:${port}`;
  const url = `http://${address}/#t=${code}`;
  const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0B0B0D", light: "#FFFFFF" } });
  return { url, address, code: prettyCode(code), qrSvg };
}
