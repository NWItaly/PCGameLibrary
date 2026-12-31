// sheets.service.ts
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { EMPTY, expand, from, Observable, map, switchMap, shareReplay, toArray } from 'rxjs';
import { AuthService } from './auth.service';
import {
  Game,
  SHEET_COLUMNS,
  SHEET_LASTCOLUMN,
  SHEET_COLUMN_COUNT,
} from '../models/game.model';
import { environment } from '../../../environments/environment';

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

/**
 * Range completo del foglio usato per getGames() e addGame() (append).
 * String.fromCharCode(65 + 19) = 'T' → copre tutte le 20 colonne (A:T).
 */
const RANGE = `${environment.sheetName}!A:${String.fromCharCode(65 + SHEET_LASTCOLUMN)}`;

@Injectable({ providedIn: 'root' })
export class SheetsService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private jsonSheetReady$: Observable<void> | null = null;

  /** Costruisce gli headers con il token corrente */
  private get headers(): HttpHeaders {
    return new HttpHeaders({
      Authorization: `Bearer ${this.auth.accessToken()}`,
    });
  }

  private get spreadsheetId(): string {
    return environment.spreadsheetId;
  }

  /** Assicura token valido, poi esegue la chiamata HTTP */
  private withValidToken<T>(call: () => Observable<T>): Observable<T> {
    return from(this.auth.ensureValidToken()).pipe(switchMap(() => call()));
  }

  // ── READ ────────────────────────────────────────────────────────────────────

  getGames(): Observable<Game[]> {
    // UNFORMATTED_VALUE restituisce i valori nativi della cella:
    // - number per celle numeriche (prezzo, seriale data, rating smart chip, buyYear...)
    // - string per testo (titolo, piattaforma, stati, url immagine...)
    // FORMATTED_VALUE per la smart chip "Valutazione" restituisce il display visivo
    // delle stelle (non un intero), causando parseInt → NaN → 0 stelle nel form.
    const url = `${BASE}/${this.spreadsheetId}/values/${RANGE}`
      + `?valueRenderOption=UNFORMATTED_VALUE`;

    // Converte qualsiasi valore cella in stringa sicura
    const str = (v: any): string => (v == null ? '' : String(v));

    // Prezzo: number → "29.99"; stringa con simboli → "29.99" (retrocompatibilità)
    const cleanNumber = (v: any): number | undefined => {
      if (v == null || v === '') return undefined;
      if (typeof v === 'number') return v;
      const n = parseFloat(String(v).replace(/[^0-9.,]/g, '').replace(',', '.'));
      return isNaN(n) ? undefined : n;
    };

    // Features/genres: testo "RPG, FPS" → ["RPG", "FPS"]
    const splitMapFilter = (v: any): string[] =>
      str(v).split(',').map((p: string) => p.trim()).filter(Boolean);

    return this.withValidToken(() =>
      this.http.get<any>(url, { headers: this.headers }).pipe(
        map((res) => {
          const rows: any[][] = res.values ?? [];
          return rows.slice(1).map((row, i): Game => {
            // Con UNFORMATTED_VALUE le celle vuote in coda sono omesse dall'API;
            // ?? null per distinguere "cella assente" da "cella con valore 0"
            const r = Array.from(
              { length: SHEET_COLUMN_COUNT },
              (_, idx) => row[idx] ?? null
            );
            const game: Game = {
              rowIndex: i + 2,
              id: str(r[SHEET_COLUMNS.id]) || `row-${i + 2}`,
              title: str(r[SHEET_COLUMNS.title]),
              platform: str(r[SHEET_COLUMNS.platform]),
              price: cleanNumber(r[SHEET_COLUMNS.price]),
              // buyDate: seriale numerico → "gg/mm/aaaa"; stringa preesistente → as-is
              buyDate: this.fromSheetsSerial(r[SHEET_COLUMNS.buyDate]),
              buyYear: str(r[SHEET_COLUMNS.buyYear]),
              steamId: str(r[SHEET_COLUMNS.steamId]),
              features: splitMapFilter(r[SHEET_COLUMNS.features]),
              genres: splitMapFilter(r[SHEET_COLUMNS.genres]),
              italianSupport: str(r[SHEET_COLUMNS.italianSupport]) === 'Sì',
              vR: str(r[SHEET_COLUMNS.vR]) === 'Sì',
              releaseDate: this.fromSheetsSerial(r[SHEET_COLUMNS.releaseDate]),
              stateStefano: str(r[SHEET_COLUMNS.stateStefano]),
              stateErica: str(r[SHEET_COLUMNS.stateErica]),
              stateAlessandro: str(r[SHEET_COLUMNS.stateAlessandro]),
              image: str(r[SHEET_COLUMNS.imageUrl]),
              // rating: number 3 → "3"; garantisce parseInt corretto nel form
              rating: str(r[SHEET_COLUMNS.rating]),
              error: str(r[SHEET_COLUMNS.error]),
              requiredAge: str(r[SHEET_COLUMNS.requiredAge]),
            };
            game.dataHash = this.hashGame(game);
            return game;
          });
        })
      )
    );
  }

  /** Legge i record IDSteam/data/json in blocchi da 50 righe. */
  getSteamJsonRows(): Observable<{ steamId: string; json: string }[]> {
    const readPage = (startRow: number): Observable<{ rows: any[][]; nextStartRow: number }> => {
      const endRow = startRow + 49;
      const url = `${BASE}/${this.spreadsheetId}/values/json!A${startRow}:C${endRow}`
        + '?valueRenderOption=UNFORMATTED_VALUE';
      return this.withValidToken(() =>
        this.http.get<any>(url, { headers: this.headers })
      ).pipe(map(res => ({
        rows: res.values ?? [],
        nextStartRow: endRow + 1,
      })));
    };

    return readPage(2).pipe(
      expand(page => page.rows.length === 50
        ? readPage(page.nextStartRow)
        : EMPTY
      ),
      map(page => page.rows
        .map((row: any[]) => ({
          steamId: row[0] == null ? '' : String(row[0]).trim(),
          json: row[2] == null ? '' : String(row[2]),
        }))
        .filter((row: { steamId: string; json: string }) =>
          row.steamId !== '' && row.json !== ''
        )
      ),
      toArray(),
      map(pages => pages.flat())
    );
  }

  // ── WRITE ───────────────────────────────────────────────────────────────────

  /** Salva l'ID Steam e la risposta grezza ricevuta da Steam nel foglio "json". */
  appendSteamJson(steamId: string, json: string): Observable<any> {
    return this.ensureJsonSheet().pipe(
      switchMap(() => {
        const readUrl = `${BASE}/${this.spreadsheetId}/values/json!A2:C`
          + '?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE';
        return this.withValidToken(() =>
          this.http.get<any>(readUrl, { headers: this.headers })
        ).pipe(
          switchMap((res) => {
            const rows: any[][] = res.values ?? [];
            const existingIndex = rows.findIndex(row =>
              row[0] != null && String(row[0]).trim() === steamId.trim()
            );

            if (existingIndex >= 0) {
              const rowNumber = existingIndex + 2;
              const updateUrl = `${BASE}/${this.spreadsheetId}/values/json!A${rowNumber}:C${rowNumber}`
                + '?valueInputOption=RAW';
              return this.withValidToken(() =>
                this.http.put(updateUrl, {
                  values: [[steamId, new Date().toISOString(), json]],
                }, { headers: this.headers })
              );
            }

            const appendUrl = `${BASE}/${this.spreadsheetId}/values/json!A:C`
              + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS';
            return this.withValidToken(() =>
              this.http.post(appendUrl, {
                values: [[steamId, new Date().toISOString(), json]],
              }, { headers: this.headers })
            );
          })
        );
      })
    );
  }

  /**
   * Aggiunge un nuovo gioco al foglio in due passi:
   * 1. Append di una riga con il solo id per ottenere il rowIndex assegnato da Sheets.
   * 2. writeGameCells() per riempire tutte le colonne editabili di quella riga.
   *
   * Il doppio passaggio è necessario perché batchUpdate richiede un rowIndex noto,
   * mentre append è l'unico endpoint che inserisce righe senza conoscerlo in anticipo.
   */
  addGame(game: Omit<Game, 'rowIndex' | 'id'>): Observable<any> {
    const id = crypto.randomUUID();
    const url = `${BASE}/${this.spreadsheetId}/values/${RANGE}`
      + `:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;

    return this.withValidToken(() =>
      this.http.post<any>(url, { values: [[id]] }, { headers: this.headers }).pipe(
        switchMap(res => {
          // updatedRange restituisce qualcosa come "Giochi!A100:A100"
          const rowIndex = this.extractRowIndex(res.updates?.updatedRange);
          if (!rowIndex) throw new Error('addGame: rowIndex non determinabile dalla risposta append');
          return this.writeGameCells({ ...game, id }, rowIndex);
        })
      )
    );
  }

  /**
   * Aggiorna un gioco esistente sovrascrivendo solo le colonne editabili.
   *
   * Colonne NON toccate (intenzionalmente):
   * - F, col. 5:  buyYear  → ARRAYFORMULA calcola ANNO(E)
   * - Q, col. 16: image    → formula =IMAGE(…) calcolata dal foglio
   */
  updateGame(game: Game): Observable<boolean> {
    if (!game.rowIndex) throw new Error('updateGame: rowIndex mancante');
    if (game.dataHash === this.hashGame(game)) return from([false]);
    return this.withValidToken(() => this.writeGameCells(game, game.rowIndex!))
      .pipe(map(() => true));
  }

  deleteGame(rowIndex: number): Observable<any> {
    // deleteDimension shifta verso l'alto le righe successive (diversamente da clear)
    const url = `${BASE}/${this.spreadsheetId}:batchUpdate`;
    const body = {
      requests: [{
        deleteDimension: {
          range: {
            sheetId: 0,            // aggiorna con gid=XXXXX se il foglio non è il primo
            dimension: 'ROWS',
            startIndex: rowIndex - 1, // 0-based
            endIndex: rowIndex,
          },
        },
      }],
    };
    return this.withValidToken(() =>
      this.http.post(url, body, { headers: this.headers })
    );
  }

  /**
   * Scrive il marker pending nella colonna error di tutti i giochi passati,
   * in una singola chiamata batchUpdate per minimizzare le richieste API.
   * Usato prima dell'avvio di un'operazione bulk per marcare i record da elaborare.
   */
  markGamesPending(games: Game[], marker: string): Observable<any> {
    const s = environment.sheetName;
    const url = `${BASE}/${this.spreadsheetId}/values:batchUpdate`;

    const data = games.map(g => ({
      range: `${s}!S${g.rowIndex}`,
      values: [[marker]],
    }));

    const body = { valueInputOption: 'RAW', data };
    return this.withValidToken(() =>
      this.http.post(url, body, { headers: this.headers })
    );
  }

  /**
   * Svuota la colonna error (S) per tutti i giochi del foglio.
   * Usa un range continuo S2:S{lastRow} per una singola chiamata API.
   */
  clearAllErrors(lastRowIndex: number): Observable<any> {
    const s = environment.sheetName;
    const url = `${BASE}/${this.spreadsheetId}/values/${s}!S2:S${lastRowIndex}:clear`;
    return this.withValidToken(() =>
      this.http.post(url, {}, { headers: this.headers })
    );
  }

  // ── HELPERS PRIVATI ─────────────────────────────────────────────────────────

  /** Hash deterministico dei campi persistiti nel record gioco. */
  private hashGame(game: Game): string {
    const data = [
      game.title,
      game.platform ?? '',
      game.price ?? '',
      game.buyDate ?? '',
      game.buyYear ?? '',
      game.steamId ?? '',
      game.features.join(','),
      game.genres.join(','),
      game.italianSupport ? 'Sì' : 'No',
      game.vR ? 'Sì' : 'No',
      game.releaseDate ?? '',
      game.stateStefano ?? '',
      game.stateErica ?? '',
      game.stateAlessandro ?? '',
      game.image ?? '',
      game.rating ?? '',
      game.error ?? '',
      game.requiredAge ?? '',
    ].join('\u001f');

    let hash = 2166136261;
    for (let i = 0; i < data.length; i++) {
      hash ^= data.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  /** Crea il foglio "json" con intestazione se non esiste già. */
  private ensureJsonSheet(): Observable<void> {
    if (!this.jsonSheetReady$) {
      this.jsonSheetReady$ = this.withValidToken(() => {
        const metadataUrl = `${BASE}/${this.spreadsheetId}?fields=sheets.properties.title`;
        return this.http.get<any>(metadataUrl, { headers: this.headers }).pipe(
          switchMap((metadata) => {
            const exists = (metadata.sheets ?? [])
              .some((sheet: any) => sheet.properties?.title === 'json');
            if (exists) {
              const headerUrl = `${BASE}/${this.spreadsheetId}/values/json!A1:C1`
                + '?valueInputOption=RAW';
              return this.http.put(
                headerUrl,
                { values: [['IDSteam', 'Data', 'json']] },
                { headers: this.headers }
              );
            }

            const createUrl = `${BASE}/${this.spreadsheetId}:batchUpdate`;
            const createBody = {
              requests: [{
                addSheet: {
                  properties: { title: 'json' },
                },
              }],
            };
            return this.http.post(createUrl, createBody, { headers: this.headers }).pipe(
              switchMap(() => {
                const headerUrl = `${BASE}/${this.spreadsheetId}/values/json!A1:C1`
                  + '?valueInputOption=RAW';
                return this.http.put(
                  headerUrl,
                  { values: [['IDSteam', 'Data', 'json']] },
                  { headers: this.headers }
                );
              })
            );
          }),
          map(() => undefined)
        );
      }).pipe(shareReplay({ bufferSize: 1, refCount: false }));
    }
    return this.jsonSheetReady$;
  }

  /**
   * Scrive le colonne editabili di un gioco su una riga specifica.
   *
   *   A  col 0  id
   *   B  col 1  title
   *   C  col 2  platform
   *   D  col 3  price          → JS number per evitare parsing locale IT
   *   E  col 4  buyDate        → formato ISO "aaaa-mm-gg"
   *   -- col 5  buyYear        → SALTATA: ARRAYFORMULA
   *   G  col 6  steamId
   *   H  col 7  features
   *   I  col 8  genres
   *   J  col 9  italianSupport → "Sì"/"No"
   *   K  col 10 vR             → "Sì"/"No"
   *   L  col 11 releaseDate    → formato ISO "aaaa-mm-gg"
   *   M  col 12 stateStefano
   *   N  col 13 stateErica
   *   O  col 14 stateAlessandro
   *   P  col 15 imageUrl       → URL copertina
   *   -- col 16 image          → SALTATA: formula =IMAGE(…)
   *   R  col 17 rating         → JS number per smart chip
   *   S  col 18 error          → testo libero; stringa vuota = nessun errore
   *   T  col 19 requiredAge    → JS number
   */
  private writeGameCells(
    game: Omit<Game, 'rowIndex'>,
    rowIndex: number
  ): Observable<any> {
    const s = environment.sheetName;
    const r = rowIndex;
    const url = `${BASE}/${this.spreadsheetId}/values:batchUpdate`;

    const body = {
      valueInputOption: 'USER_ENTERED',
      data: [
        // A-E: id, title, platform, price, buyDate
        {
          range: `${s}!A${r}:E${r}`,
          values: [[
            game.id ?? '',
            game.title,
            game.platform ?? '',
            // Prezzo: JS number (non stringa) per evitare il parsing locale di USER_ENTERED.
            // Con locale IT, la stringa "29.99" verrebbe letta come 2999 (il punto è
            // separatore delle migliaia in italiano). Un JS number nel JSON bypassa questo.
            this.toNumber(game.price),
            // Data: formato ISO aaaa-mm-gg → riconosciuto da Sheets in qualsiasi locale del foglio.
            // Con FORMATTED_VALUE in lettura viene restituita nel formato della colonna (es. "30/12/2024").
            this.toISODate(game.buyDate),
          ]],
        },
        // F: ARRAYFORMULA
        // G-P: steamId, features, genres, italianSupport, vR, releaseDate, stati giocatori, imageUrl
        {
          range: `${s}!G${r}:P${r}`,
          values: [[
            game.steamId ?? '',
            game.features.join(', '),
            game.genres.join(', '),
            (game.italianSupport || false) ? 'Sì' : 'No',
            (game.vR || false) ? 'Sì' : 'No',
            this.toISODate(game.releaseDate),
            game.stateStefano ?? 'Non interessa',
            game.stateErica ?? 'Non interessa',
            game.stateAlessandro ?? 'Non interessa',
            game.image ?? '',
          ]],
        },
        // Q: ARRAYFORMULA
        // R-T: rating, error, requiredAge
        {
          range: `${s}!R${r}:T${r}`,
          values: [[
            this.toNumber(game.rating),
            game.error ?? '',
            this.toNumber(game.requiredAge)
          ]],
        },
      ],
    };

    return this.http.post(url, body, { headers: this.headers });
  }

  /**
   * Estrae il numero di riga dal range restituito dall'API Sheets.
   * Esempio: "Giochi!A100:A100" → 100, "Giochi!A5" → 5
   */
  private extractRowIndex(updatedRange: string | undefined): number | null {
    if (!updatedRange) return null;
    const match = updatedRange.match(/[A-Z]+(\d+)/);
    return match ? parseInt(match[1], 10) : null;
  }

  /**
   * Converte un valore data letto con UNFORMATTED_VALUE in stringa ISO
   *
   * - number: seriale Sheets (giorni da 30/12/1899) → converte in data italiana
   * - string: data già testuale (righe pre-esistenti salvate come testo) → restituisce as-is
   * - null/undefined/0/'': stringa vuota
   *
   */
  private fromSheetsSerial(value: any): string {
    if (!value) return '';
    if (typeof value === 'number') {
      const EPOCH = Date.UTC(1899, 11, 30);
      const d = new Date(EPOCH + value * 86_400_000);
      const year = d.getUTCFullYear();
      const month = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    const s = String(value);
    // stringa preesistente in formato gg/mm/aaaa → converti in ISO
    const match = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) {
      const [, d, m, y] = match;
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
    return s; // già ISO o non riconosciuto
  }


  /**
   * Converte una stringa numerica in JS number per la scrittura via Sheets API.
   *
   * Con USER_ENTERED, passare un JS number (non una stringa) è essenziale per i fogli
   * con locale IT: la stringa "29.99" verrebbe interpretata come 2999 (il punto è
   * separatore delle migliaia in italiano), mentre il number 29.99 viene memorizzato
   * direttamente senza alcun parsing locale.
   * Restituisce '' (stringa vuota) se il valore non è un numero valido,
   * così la cella viene lasciata vuota invece di contenere NaN o 0.
   */
  private toNumber(value: number | string | undefined): number | '' {
    if (value === undefined || value === null || value === '') return '';
    const n = typeof value === 'number' ? value : parseFloat(value.replace(',', '.'));
    return isNaN(n) ? '' : n;
  }

  private toISODate(dateStr: string | undefined): string {
    if (!dateStr) return '';
    return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : '';
  }
}