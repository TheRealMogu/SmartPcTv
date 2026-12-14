# Regole di lavoro per questo repository

- **Solo locale.** Il server ascolta su 127.0.0.1 e sull'IP di rete locale, mai su 0.0.0.0. Nel repository nessun dato di rete reale (MAC, IP, domini): solo segnaposto.
- **Chrome.** Non toccare il profilo Chrome personale (`~/.config/google-chrome`): si usa solo `~/.config/salotto/chrome-profile`.
- **sudo.** Ogni comando con sudo si mostra a Luca, che lo lancia da sé.
- **Git.** Non riscrivere la storia. Commit piccoli, test sempre verdi (`npm test`). Autore dei commit: `Luca Magugliani <50113157+TheRealMogu@users.noreply.github.com>`, **senza** riga `Co-Authored-By`. Si spinge solo il branch di lavoro, mai `main`.
- **Siti.** Nessuna configurazione preimpostata per siti specifici: "Dominio dinamico" resta generico, i valori li inserisce l'utente.
- **Node.** Serve Node 22 (`fnm use system` se serve, senza cambiare il default di fnm).
- **Lingua.** Interfaccia, documenti e commit in italiano.
- **Prima di scrivere codice** leggere `docs/SICUREZZA.md` e `design/mockup/`; se l'implementazione si discosta dai mockup, aggiornarli.
