import Link from 'next/link'
import {
  DEFAULT_MIN_SAMPLE,
  MIN_SAMPLE_OPTIONS,
  type FilterOptions,
  type RankingFilters,
} from '@/lib/core-app/rankingsEngine'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { RankingsFilterSummary } from '@/components/core-app/rankings/RankingsGuide'

const rankingFilterMessages = defineMessages({
  en: {
    title: 'Ranking filters',
    sport: 'Sport',
    platform: 'Platform',
    type: 'League type',
    format: 'Format',
    season: 'Season',
    league: 'League',
    minimum: 'Min. sample',
    apply: 'Apply',
    reset: 'Reset',
    all: 'All',
    leagueSeasons: 'league-seasons',
    minimumSample: (n: number): string => `${n}+ league-${n === 1 ? 'season' : 'seasons'}`,
    summary: (changed: number): string => changed ? `Filters · ${changed} on` : 'Filters',
  },
  es: {
    title: 'Filtros de clasificación',
    sport: 'Deporte',
    platform: 'Plataforma',
    type: 'Tipo de liga',
    format: 'Formato',
    season: 'Temporada',
    league: 'Liga',
    minimum: 'Temporadas mínimas',
    apply: 'Aplicar',
    reset: 'Restablecer',
    all: 'Todos',
    leagueSeasons: 'temporadas de liga',
    minimumSample: (n: number): string => `${n}+ ${n === 1 ? 'temporada de liga' : 'temporadas de liga'}`,
    summary: (changed: number): string => changed ? `Filtros · ${changed} ${changed === 1 ? 'activo' : 'activos'}` : 'Filtros',
  },
})

/**
 * The filter row — a GET form.
 *
 * ⚠ NO CLIENT JAVASCRIPT. Every filter is a query parameter, so a filtered board
 * is a URL: it survives a reload, the back button undoes it, and it can be sent
 * to someone. The Apply button is the submit; nothing auto-submits on change,
 * because a select that navigates on change strands keyboard users mid-list.
 *
 * ⚠ OPTIONS COME FROM THE ROWS. Each select offers only values that exist in the
 * ledger being viewed, with a count, so no choice can produce an empty board by
 * construction. A value already chosen stays listed even if its count is zero.
 *
 * Position is not here, deliberately: managers and leagues have no position.
 * It filters the player pickers on the Compare → Players tab, where it applies.
 */
export function RankingsFilterBar({
  filters,
  options,
  hidden,
  resetHref,
  label = null,
  unit = 'league-seasons',
  language = 'en',
}: {
  filters: RankingFilters
  options: FilterOptions
  /** Params the form must carry through (scope, league, board, view…). */
  hidden: Array<[string, string]>
  resetHref: string
  /** What the filters narrow the board to ("NFL · Sleeper") — said in the folded summary. */
  label?: string | null
  unit?: string
  language?: string
}) {
  const copy = messagesFor(rankingFilterMessages, language)
  const displayUnit = unit === 'league-seasons' ? copy.leagueSeasons : unit
  const active = [filters.platform, filters.sport, filters.type, filters.format, filters.season, filters.league].filter((v) => v != null).length
  const changed = active + (filters.minSample !== DEFAULT_MIN_SAMPLE ? 1 : 0)
  const form = (className: string) => (
    <form className={className} action="/core/rankings" method="get" aria-label={copy.title}>
      {hidden.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Select name="sport" label={copy.sport} value={filters.sport ?? ''} options={options.sports} unit={displayUnit} allLabel={copy.all} />
      <Select name="platform" label={copy.platform} value={filters.platform ?? ''} options={options.platforms} unit={displayUnit} allLabel={copy.all} />
      <Select name="type" label={copy.type} value={filters.type ?? ''} options={options.types} unit={displayUnit} allLabel={copy.all} />
      <Select name="format" label={copy.format} value={filters.format ?? ''} options={options.formats} unit={displayUnit} allLabel={copy.all} />
      <Select
        name="season"
        label={copy.season}
        value={filters.season != null ? String(filters.season) : ''}
        options={options.seasons.map((s) => ({ value: String(s.value), label: s.label, count: s.count }))}
        unit={displayUnit} allLabel={copy.all}
      />
      {options.leagues?.length ? (
        <Select name="careerLeague" label={copy.league} value={filters.league ?? ''} options={options.leagues} unit={displayUnit} allLabel={copy.all} />
      ) : null}
      <label className="af-rk-field">
        <span>{copy.minimum}</span>
        <select name="min" defaultValue={String(filters.minSample)}>
          {MIN_SAMPLE_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {copy.minimumSample(n)}
            </option>
          ))}
        </select>
      </label>
      <div className="af-rk-filter-actions">
        <button type="submit" className="af-rk-btn af-rk-btn--primary">
          {copy.apply}
        </button>
        {changed > 0 ? (
          <Link className="af-rk-btn" href={resetHref}>
            {copy.reset}
          </Link>
        ) : null}
      </div>
    </form>
  )
  /*
   * ⚠ ONE FOLDED FORM AT EVERY WIDTH (2026-11-14). Six dropdowns and Apply sat open above the board on a
   * tablet or desktop even when nothing was filtered. The fold's summary says what the board is narrowed
   * to ("Filters · All leagues"), and it opens on arrival when a filter is set, so a narrowed board never
   * hides why. It used to be two copies of the form, one per width, because a closed <details> cannot be
   * opened by a media query; with one fold at every width there is one form.
   */
  return (
    <details className="af-rk-filterdrawer af-rk-filterdrawer--all" open={changed > 0 || undefined}>
      <summary className="af-rk-btn">
        {label != null ? <RankingsFilterSummary label={label} changed={changed} />
          : copy.summary(changed)}
      </summary>
      {form('af-rk-filters')}
    </details>
  )
}

function Select({
  name,
  label,
  value,
  options,
  unit,
  allLabel,
}: {
  name: string
  label: string
  value: string
  options: Array<{ value: string; label: string; count: number }>
  unit: string
  allLabel: string
}) {
  const list = value && !options.some((o) => o.value === value) ? [{ value, label: value, count: 0 }, ...options] : options
  return (
    <label className="af-rk-field">
      <span>{label}</span>
      <select name={name} defaultValue={value}>
        <option value="">{allLabel}</option>
        {list.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label} ({o.count.toLocaleString(getAppIntlLocale())} {unit})
          </option>
        ))}
      </select>
    </label>
  )
}

