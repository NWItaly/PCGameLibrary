import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SheetsService } from './sheets.service';
import { SteamService } from './steam.service';
import { BulkOperationService } from './bulk-operation.service';
import { Game } from '../models/game.model';

const OPERATION_NAME = 'Rielaborazione JSON Steam';
const SAVE_THROTTLE_MS = 1200;

@Injectable({ providedIn: 'root' })
export class SteamJsonReprocessService {
    private readonly sheets = inject(SheetsService);
    private readonly steam = inject(SteamService);
    private readonly bulk = inject(BulkOperationService);
    private abortRequested = false;

    async run(): Promise<void> {
        this.abortRequested = false;

        let games: Game[];
        let jsonRows: { steamId: string; json: string }[];
        try {
            [games, jsonRows] = await Promise.all([
                firstValueFrom(this.sheets.getGames()),
                firstValueFrom(this.sheets.getSteamJsonRows()),
            ]);
        } catch (err: any) {
            this.bulk.fail(`Impossibile caricare giochi o JSON: ${err?.message ?? err}`);
            return;
        }

        this.bulk.start(OPERATION_NAME, jsonRows.length);
        const gamesBySteamId = new Map(
            games.filter(g => g.steamId?.trim())
                .map(g => [g.steamId!.trim(), g])
        );

        for (const row of jsonRows) {
            if (this.abortRequested) break;

            const game = gamesBySteamId.get(row.steamId);
            if (!game) {
                this.bulk.recordResult({
                    id: row.steamId,
                    title: `Steam ID ${row.steamId}`,
                    status: 'skipped',
                    message: 'Nessun gioco posseduto con questo Steam ID',
                });
                continue;
            }

            try {
                const data = this.steam.mapSteamJson(row.json);
                const updatedGame: Game = {
                    ...game,
                    genres: data.genres,
                    features: data.features,
                    italianSupport: data.italianSupport,
                    vR: data.vR,
                    releaseDate: data.releaseDate,
                    image: data.image,
                    requiredAge: data.requiredAge,
                    error: '',
                };
                const saved = await firstValueFrom(this.sheets.updateGame(updatedGame));
                this.bulk.recordResult({
                    id: game.id,
                    title: game.title,
                    status: saved ? 'success' : 'skipped',
                    message: saved ? undefined : 'Dati già aggiornati',
                });
                if (saved) {
                    await this.delay(SAVE_THROTTLE_MS);
                }
            } catch (err: any) {
                this.bulk.recordResult({
                    id: game.id,
                    title: game.title,
                    status: 'error',
                    message: err?.message ?? String(err),
                });
            }

        }

        this.bulk.complete();
    }

    abort(): void {
        this.abortRequested = true;
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
