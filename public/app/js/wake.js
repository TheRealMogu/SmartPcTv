// Tiene lo schermo acceso mentre l'app è aperta.
// Wake Lock vale solo in contesti sicuri (HTTPS o localhost): sulla rete locale in
// HTTP non c'è. Come ripiego si fa girare un video muto e invisibile (stessa idea
// di NoSleep.js), costruito sul momento da un canvas.

let lock = null;
let video = null;

async function viaWakeLock() {
  if (!("wakeLock" in navigator)) return false;
  try {
    lock = await navigator.wakeLock.request("screen");
    lock.addEventListener("release", () => (lock = null));
    return true;
  } catch {
    return false;
  }
}

function viaVideo() {
  if (video) {
    video.play().catch(() => {});
    return true;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext("2d");
    let n = 0;
    setInterval(() => {
      ctx.fillStyle = n++ % 2 ? "#000" : "#010101";
      ctx.fillRect(0, 0, 16, 16);
    }, 1000);
    const stream = canvas.captureStream(1);
    video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.loop = true;
    video.srcObject = stream;
    video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;left:0;top:0";
    document.body.append(video);
    video.play().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export async function keepAwake() {
  if (await viaWakeLock()) return "wakelock";
  return viaVideo() ? "video" : "none";
}

/** Va chiamata dopo un tocco dell'utente (iOS lo richiede per avviare il video). */
export function setupKeepAwake() {
  const go = () => void keepAwake();
  addEventListener("pointerdown", go, { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") go();
  });
  void keepAwake();
}
