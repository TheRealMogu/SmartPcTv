/**
 * Differenza tra ciò che la TV ha già ricevuto e il campo del telefono:
 * quanti caratteri cancellare (Backspace) e quale testo aggiungere.
 * Funziona con correzioni automatiche e modifiche a metà parola.
 */
export function diffText(sent, now) {
  const a = Array.from(sent);
  const b = Array.from(now);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return { del: a.length - i, add: b.slice(i).join("") };
}
