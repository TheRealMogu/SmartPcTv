// Vibrazione su iPhone. Safari non ha navigator.vibrate, ma da iOS 18 un interruttore
// <input type="checkbox" switch> dà un colpetto quando cambia: se ne tiene uno nascosto e si fa clic sulla sua
// etichetta, dentro il gestore del tocco (iOS lo vuole legato a un gesto). Dove l'interruttore non esiste non succede nulla.
const KEY = "salotto.vibrazione";
/** Tra due colpetti, altrimenti se ne sente uno solo. */
export const GAP_MS = 90;

/** Preferenza di questo telefono: accesa finché non la si spegne. */
export function hapticsOn() {
  try {
    return localStorage.getItem(KEY) !== "no";
  } catch {
    return true;
  }
}

export function setHaptics(on) {
  try {
    localStorage.setItem(KEY, on ? "si" : "no");
  } catch {
    /* memoria non disponibile: resta il valore predefinito */
  }
}

const supported = () => typeof HTMLInputElement !== "undefined" && "switch" in HTMLInputElement.prototype;

let label = null;
let last = -Infinity;

/** Un colpetto. */
export function tick() {
  if (!hapticsOn() || !supported()) return;
  try {
    if (!label) {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("switch", "");
      input.tabIndex = -1;
      label = document.createElement("label");
      label.className = "haptic";
      label.setAttribute("aria-hidden", "true");
      label.append(input);
      document.body.append(label);
    }
    last = performance.now();
    label.click();
  } catch {
    /* la vibrazione non deve mai fermare un comando */
  }
}

/** Il secondo colpetto, quando il server dice che al bordo non ci si è spostati: staccato dal primo. */
export function tickAgain() {
  const wait = last + GAP_MS - performance.now();
  if (wait > 0) setTimeout(tick, wait);
  else tick();
}
