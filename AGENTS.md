# Istruzioni per l'IA

## Ambiente di sviluppo

- Sul PC di sviluppo **non sono installati Node.js, npm e Python**.
- Usare **solo Docker** per build, test, installazione dipendenze e altri comandi Node.
- Avvio applicazione: `docker compose up`
- Build: `docker compose run --rm --no-deps pc-game-library npm run build`
- Shell nel container: `docker compose run --rm --no-deps pc-game-library sh`
- Non usare `npm`, `node`, `npx` o `python` direttamente sul PC.
- Non aggiungere dipendenze o strumenti Python salvo richiesta esplicita.

## Prima di modificare

1. Leggere soltanto i file direttamente collegati alla richiesta.
2. Cercare prima simboli, servizi o componenti esistenti da riusare.
3. Verificare traduzioni, tipi, route e stili coinvolti.
4. Evitare modifiche a file non pertinenti e preservare modifiche già presenti nel workspace.

## Mappa rapida del progetto

- `src/app/app.component.*`: shell dell'applicazione, sidenav, toolbar e stato globale.
- `src/app/app.routes.ts`: route e lazy loading delle feature.
- `src/app/core/services/`: servizi applicativi (auth, Sheets, Steam, backup, filtri, temi).
- `src/app/core/models/`: modelli condivisi.
- `src/app/core/guards/`: guard delle route.
- `src/app/features/`: pagine/feature (`game-list`, `stats`, `admin`, `privacy`, ecc.).
- `src/app/shared/`: componenti, dialog, pipe e utilità riusabili.
- `src/assets/i18n/`: traduzioni italiane e inglesi.
- `src/environments/`: configurazioni ambiente.
- `AppsScriptAPI/`: script Google Apps Script e manifest.
- `package.json`: dipendenze, script e versione applicazione.
- `.githooks/pre-commit`: hook che incrementa la patch della versione ad ogni commit.

## Convenzioni

- Angular standalone; usare i pattern già presenti nei componenti.
- La UI deve essere coerente con le traduzioni in `it.json` ed `en.json`.
- Non inserire credenziali o ID reali nei file versionati.
- Usare `docker compose run --rm --no-deps pc-game-library npm run build` per validare almeno il build dopo modifiche applicative.
- Prima di creare nuovi file o helper, verificare che non esista già una soluzione nel progetto.

## Versione

La versione rilasciata viene mostrata nel menu laterale sotto Backup ed è letta da `package.json`.
Il pre-commit incrementa automaticamente la patch usando Docker. Per i repository nuovi è necessario configurare una sola volta:

```bash
git config core.hooksPath .githooks
```
