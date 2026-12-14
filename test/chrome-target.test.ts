import { test } from "node:test";
import assert from "node:assert/strict";
import { isHomeUrl, ownsProfile, pickManagedTab } from "../src/chrome.js";

const HOME = "http://127.0.0.1:3000/tv";
const tab = (id: string, url: string, type = "page") => ({ id, type, url, webSocketDebuggerUrl: `ws://x/${id}` });

test("scheda: l'indirizzo della home si riconosce con rigore (niente prefissi ingannevoli)", () => {
  for (const u of [HOME, `${HOME}/settings`, `${HOME}?a=1`, `${HOME}#qr`]) assert.equal(isHomeUrl(u, HOME), true, u);
  for (const u of [`${HOME}x`, `${HOME}.evil.test/`, "http://127.0.0.1:3000/", "http://127.0.0.1:3000/app", "https://127.0.0.1:3000/tv", ""]) assert.equal(isHomeUrl(u, HOME), false, u);
});

test("scheda: mai pages[0]. Senza home riconoscibile non si sceglie nulla", () => {
  assert.equal(pickManagedTab([tab("a", "https://sito.esempio/"), tab("b", "https://altro.esempio/")], null, HOME), null);
  assert.equal(pickManagedTab([], null, HOME), null);
});

test("scheda: la scheda gestita si segue per id anche dopo che ha lasciato la home", () => {
  const pages = [tab("a", "https://sito.esempio/"), tab("b", "https://altro.esempio/")];
  assert.equal(pickManagedTab(pages, "b", HOME)?.id, "b");
  assert.equal(pickManagedTab(pages, "zzz", HOME), null, "id sparito e nessuna home: non si sceglie");
});

test("scheda: due schede sulla home = ambiguo; una sola = quella; i tipi non-pagina si ignorano", () => {
  assert.equal(pickManagedTab([tab("a", HOME), tab("b", `${HOME}/settings`)], null, HOME), null);
  assert.equal(pickManagedTab([tab("a", "https://sito.esempio/"), tab("b", HOME)], null, HOME)?.id, "b");
  assert.equal(pickManagedTab([tab("sw", HOME, "service_worker")], null, HOME), null);
  assert.equal(pickManagedTab([{ id: "n", type: "page", url: HOME }], null, HOME), null, "senza indirizzo DevTools non è comandabile");
});

test("Chrome sulla porta di debug: è nostro solo con il profilo dedicato e la nostra porta", () => {
  const prof = "/dati/salotto/chrome-profile";
  assert.equal(ownsProfile([`--user-data-dir=${prof}`, "--remote-debugging-port=9222", "--start-fullscreen"], prof, 9222), true);
  assert.equal(ownsProfile(["--user-data-dir=/home/x/.config/google-chrome", "--remote-debugging-port=9222"], prof, 9222), false);
  assert.equal(ownsProfile([`--user-data-dir=${prof}`], prof, 9222), false);
  assert.equal(ownsProfile([`--user-data-dir=${prof}-altro`, "--remote-debugging-port=9222"], prof, 9222), false);
  assert.equal(ownsProfile([], prof, 9222), false);
});
