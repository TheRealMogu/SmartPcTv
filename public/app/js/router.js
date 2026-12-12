// Schermate: una pila semplice. Ogni schermata è una funzione che ritorna {el, destroy?}.

const factories = new Map();
const stack = [];
let current = null;

export const register = (name, factory) => factories.set(name, factory);
export const has = (name) => factories.has(name);

function show(entry) {
  current?.view.destroy?.();
  const view = factories.get(entry.name)(entry.params ?? {});
  current = { ...entry, view };
  const app = document.getElementById("app");
  app.replaceChildren(view.el);
  view.onShow?.();
}

export function go(name, params = {}) {
  if (!factories.has(name)) return;
  if (current) stack.push({ name: current.name, params: current.params });
  show({ name, params });
}

let rootBack = null;
/** Cosa fa "Indietro" dalla schermata di partenza (sul PC: torna alla Home della TV). */
export const setRootBack = (fn) => (rootBack = fn);

export function back() {
  const prev = stack.pop();
  if (prev) show(prev);
  else if (rootBack) rootBack();
  else if (current?.name !== "trackpad") show({ name: "trackpad", params: {} });
}

/** Riparte da una schermata, svuotando la pila. */
export function reset(name, params = {}) {
  stack.length = 0;
  show({ name, params });
}

export const currentName = () => current?.name;
