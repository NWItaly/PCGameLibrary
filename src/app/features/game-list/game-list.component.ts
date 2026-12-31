import { Component, inject, signal, computed, effect, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatTableModule } from '@angular/material/table';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatBadgeModule } from '@angular/material/badge';
import { TranslocoModule } from '@jsverse/transloco';
import { SheetsService } from '../../core/services/sheets.service';
import { AuthService } from '../../core/services/auth.service';
import { FilterService } from '../../core/services/filter.service';
import { TranslateService } from '../../core/services/translate.service';
import { GameFormComponent } from '../game-form/game-form.component';
import { GameCardComponent } from '../game-card/game-card.component';
import { PlatformIconComponent } from '../../shared/components/platform-icon/platform-icon.component';
import { AdvancedSearchComponent } from '../advanced-search/advanced-search.component';
import { Game } from '../../core/models/game.model';
import { GameStoreService } from '../../core/services/game-store.service';
import { DatePipe } from '@angular/common';
import { SteamSearchDialogComponent } from '../steam-search-dialog/steam-search-dialog.component';
import { SteamSearchResult } from '../../core/services/steam.service';

export type ViewMode = 'card' | 'table';

/** Campi su cui è possibile ordinare */
export type SortField = 'title' | 'requiredAge' | 'releaseDate' | 'buyDate';

/** Direzione ordinamento */
export type SortDir = 'asc' | 'desc';

@Component({
  selector: 'app-game-list',
  standalone: true,
  imports: [
    FormsModule,
    MatTableModule,
    MatInputModule,
    MatFormFieldModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatTooltipModule,
    MatBadgeModule,
    TranslocoModule,
    DatePipe,
    GameCardComponent,
    PlatformIconComponent,
  ],
  templateUrl: './game-list.component.html',
  styleUrl: './game-list.component.scss',
})
export class GameListComponent {
  private sheets = inject(SheetsService);
  private dialog = inject(MatDialog);
  private snackbar = inject(MatSnackBar);
  private translate = inject(TranslateService);
  private store = inject(GameStoreService);
  readonly auth = inject(AuthService);
  readonly filterService = inject(FilterService);

  readonly games = this.store.games;
  readonly loading = this.store.loading;
  viewMode = signal<ViewMode>('card');

  // Stato ordinamento
  sortField = signal<SortField>('title');
  sortDir = signal<SortDir>('asc');

  /** Opzioni di ordinamento mostrate nel menu */
  readonly sortOptions: { field: SortField; labelKey: string }[] = [
    { field: 'title', labelKey: 'sort.title' },
    { field: 'requiredAge', labelKey: 'sort.requiredAge' },
    { field: 'releaseDate', labelKey: 'sort.releaseDate' },
    { field: 'buyDate', labelKey: 'sort.buyDate' },
  ];

  // Query di ricerca rapida — aggiorna il filtro nel service
  get searchQuery(): string {
    return this.filterService.filters().query;
  }
  set searchQuery(value: string) {
    this.filterService.update({ query: value });
  }

  readonly displayedColumns = computed(() =>
    this.auth.isLoggedIn()
      ? ['title', 'genre', 'platform', 'releaseDate', 'rating', 'actions']
      : ['title', 'genre', 'platform', 'releaseDate', 'rating']
  );

  // Giochi filtrati tramite FilterService
  readonly filteredGames = computed(() =>
    this.filterService.apply(this.games())
  );

  // Giochi filtrati e ordinati
  readonly sortedGames = computed(() => {
    const list = [...this.filteredGames()];
    const field = this.sortField();
    const dir = this.sortDir();

    return list.sort((a, b) => {
      const valA = this.sortValue(a, field);
      const valB = this.sortValue(b, field);
      if (valA === valB) return 0;
      const cmp = valA < valB ? -1 : 1;
      return dir === 'asc' ? cmp : -cmp;
    });
  });

  // Numero filtri avanzati attivi (per il badge)
  readonly activeFilterCount = computed(() =>
    this.filterService.activeCount()
  );

  constructor() {
    // Aggiorna FilterService quando i giochi cambiano nel store
    effect(() => {
      const data = this.store.games();
      if (data.length === 0) return;
      untracked(() => {
        const opts = this.filterService.getDistinctValues(data);
        this.filterService.updateDatasetRanges(opts);
        this.filterService.update({
          priceMin: opts.priceMin,
          priceMax: opts.priceMax,
          releaseYearMin: opts.releaseYearMin,
          releaseYearMax: opts.releaseYearMax,
          buyYearMin: opts.buyYearMin,
          buyYearMax: opts.buyYearMax,
        });
      });
    });

    // Avvia il caricamento al login / svuota al logout
    effect(() => {
      const loggedIn = this.auth.isLoggedIn();
      untracked(() => {
        if (loggedIn) this.store.load();
        else this.store.clear();
      });
    });
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  scrollToTop(): void {
    const scrollContainer = document.querySelector<HTMLElement>('mat-sidenav-content');
    if (scrollContainer) {
      scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  /**
   * Seleziona il campo di ordinamento.
   * Se il campo è già attivo inverte la direzione, altrimenti imposta asc.
   */
  setSort(field: SortField): void {
    if (this.sortField() === field) {
      this.sortDir.update(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortField.set(field);
      this.sortDir.set('asc');
    }
  }

  /**
   * Restituisce la label i18n del campo di ordinamento attivo,
   * usata come tooltip / testo del pulsante.
   */
  activeSortLabel(): string {
    const opt = this.sortOptions.find(o => o.field === this.sortField());
    return opt ? this.translate.t(opt.labelKey) : '';
  }

  loadGames(): void {
    this.loading.set(true);
    this.sheets.getGames().subscribe({
      next: (data) => {
        this.games.set(data);
        // Aggiorna i range degli slider con i valori reali del dataset
        const opts = this.filterService.getDistinctValues(data);
        this.filterService.updateDatasetRanges(opts);
        this.filterService.update({
          priceMin: opts.priceMin,
          priceMax: opts.priceMax,
          releaseYearMin: opts.releaseYearMin,
          releaseYearMax: opts.releaseYearMax,
          buyYearMin: opts.buyYearMin,
          buyYearMax: opts.buyYearMax,
        });
        this.loading.set(false);
      },
      error: () => {
        this.snackbar.open(this.translate.t('errors.loadFailed'), 'OK', { duration: 4000 });
        this.loading.set(false);
      },
    });
  }

  openAdvancedSearch(): void {
    const opts = this.filterService.getDistinctValues(this.games());
    const ref = this.dialog.open(AdvancedSearchComponent, {
      data: { filters: this.filterService.filters(), options: opts },
      width: '520px',
      maxWidth: '95vw',
      maxHeight: '90vh',
    });
    ref.afterClosed().subscribe((result) => {
      if (result) this.filterService.update(result);
    });
  }

  openAddDialog(): void {
    const ref = this.dialog.open(GameFormComponent, { data: null, width: '620px' });
    ref.afterClosed().subscribe((result) => {
      if (!result) return;
      this.sheets.addGame(result).subscribe({
        next: () => {
          this.snackbar.open(this.translate.t('success.added'), undefined, { duration: 2500 });
          this.store.reload();
        },
        error: () => this.snackbar.open(this.translate.t('errors.addFailed'), 'OK', { duration: 4000 }),
      });
    });
  }

  openEditDialog(game: Game): void {
    const ref = this.dialog.open(GameFormComponent, { data: game, width: '620px' });
    ref.afterClosed().subscribe((result) => {
      if (!result) return;
      this.sheets.updateGame({ ...game, ...result }).subscribe({
        next: () => {
          this.snackbar.open(this.translate.t('success.updated'), undefined, { duration: 2500 });
          this.store.reload();
        },
        error: () => this.snackbar.open(this.translate.t('errors.editFailed'), 'OK', { duration: 4000 }),
      });
    });
  }

  deleteGame(game: Game): void {
    const msg = this.translate.t('actions.confirmDelete', { title: game.title });
    if (!confirm(msg)) return;
    this.sheets.deleteGame(game.rowIndex!).subscribe({
      next: () => {
        this.snackbar.open(this.translate.t('success.deleted'), undefined, { duration: 2500 });
        this.store.reload();
      },
      error: () => this.snackbar.open(this.translate.t('errors.deleteFailed'), 'OK', { duration: 4000 }),
    });
  }

  // ── HELPERS PRIVATI ────────────────────────────────────────────────────────

  /**
   * Restituisce il valore comparabile per il campo di ordinamento.
   * - title: stringa lowercase per confronto case-insensitive
   * - requiredAge: numero (celle vuote → 0, quindi vanno in fondo con desc)
   * - releaseDate / buyDate: stringa ISO derivata da gg/mm/aaaa → ordinamento cronologico corretto
   *   senza dipendere da Date.parse (che è locale-sensitive)
   */
  private sortValue(game: Game, field: SortField): string | number {
    switch (field) {
      case 'title':
        return (game.title ?? '').toLowerCase();
      case 'requiredAge':
        return parseFloat(game.requiredAge ?? '') || 0;
      case 'releaseDate':
        return game.releaseDate ?? '';
      case 'buyDate':
        return game.buyDate ?? '';
    }
  }

  openSteamSearch(): void {
    const searchRef = this.dialog.open(SteamSearchDialogComponent, { width: '560px' });
    searchRef.afterClosed().subscribe((selected: SteamSearchResult | undefined) => {
      if (!selected) return;
      const formRef = this.dialog.open(GameFormComponent, {
        data: { prefillSteamId: selected.appId },
        width: '640px',
      });
      formRef.afterClosed().subscribe((result) => {
        if (!result) return;
        this.sheets.addGame(result).subscribe({
          next: () => {
            this.snackbar.open(this.translate.t('success.added'), undefined, { duration: 2500 });
            this.store.reload();
          },
          error: () => this.snackbar.open(this.translate.t('errors.addFailed'), 'OK', { duration: 4000 }),
        });
      });
    });
  }
}