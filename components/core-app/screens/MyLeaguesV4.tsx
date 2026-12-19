'use client'

import { useLeagueResults } from '@/components/core-app/LeagueProgress'
import '@/components/core-app/home/af-core-overview.css'

import { searchText } from '@/lib/core-app/leagueSearchText'
import Link from 'next/link'
import { ScrollableTabs } from '../ScrollableTabs'
import { CoreNavIcon } from '../CoreNavIcon'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { PlayoffBrackets, PlayoffPositions } from '../PlayoffPositionLabel'
import { LeagueNavigation } from '../LeagueScopeChips'
import { SavedLeagueViews } from '../SavedLeagueViews'
import { useLeagueView } from '../useLeagueView'
import { clearLeagueFilters, type LeagueView } from '@/lib/core-app/leagueView'
import { PlayoffFilterSelect } from '../PlayoffFilterSelect'
import { directoryPosition, matchesPlayoffFilter, playoffCounts, playoffSide, type PlayoffFilter } from '@/lib/core-app/playoffFilter'
import { LeagueAttention } from '../LeagueAttention'
import { Fragment, useContext, useMemo, useRef, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { MoreDetail } from '@/components/core-app/MoreDetail'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { platformOf } from '@/lib/core-app/homeScope'
import { platformLabel } from '@/lib/core-app/platformLinks'
import { groupLeagueHubs } from '@/lib/core-app/leagueHubGroups'
import { leagueSportCounts, leagueSportKey, leagueSportLabel } from '@/lib/core-app/leagueSports'
import { hasLeagueSortMetric, LEAGUE_SORT_OPTIONS, sortLeagues, type LeagueSortMode } from '@/lib/league-list/sortLeagues'
import type { MyLeaguesData, MyLeaguesLeague, MyLeaguesTier } from '@/lib/core-app/myLeagues'
import { LeagueHistoryVirtualList } from './LeagueHistoryVirtualList'
import { PageHeader } from '@/components/core-app/primitives/PageHeader'
// af-core.css carries the .af-core token layer (--surface, --line, --chip, --accent,
// the --p-* platform pairs …) that every rule in af-my-leagues.css reads. This screen
// now renders at /core/leagues inside AfCoreShell (/leagues redirects there), which
// already carries both — but keep the import and the `af-core` root class: the
// af-my-leagues-redesign.css rules are scoped `.af-core.af-ml`, and /dev/leagues-preview
// still renders the screen without the shell.
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-my-leagues.css'
// The My Leagues board restyle (2026-11-05): layered on top so the screen's own rules stay the base.
import '@/components/core-app/af-my-leagues-redesign.css'
// The plain-words guide (2026-11-14): the headline, the honest groups and the folds.
import '@/components/core-app/af-my-leagues-guide.css'
import '@/components/core-app/home/af-home-guide.css'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import { myLeaguesGuideMessages } from '@/lib/core-app/messages/myLeaguesGuide'
import { myLeaguesHeadline } from '@/lib/core-app/myLeaguesGuide'
import { MyLeaguesRow } from './MyLeaguesRow'
import '@/components/core-app/af-league-directory.css'
import { ImportOtherLeaguesCard } from '@/components/import-nudge/ImportOtherLeaguesCard'

/**
 * Screen 21a — "My Leagues, at 61 live".
 *
 * The server's urgency order remains the default. Explicit sort choices show one
 * ordered list across all urgency tiers, so a sport or name sort is truly global.
 *
 * ⚠ THREE THINGS THE HANDOFF DRAWS ARE ABSENT, AND THE SCREEN SAYS SO RATHER
 * THAN FILLING THEM IN. The design's "Playing now" cards carry a live score vs
 * opponent and a win probability, and its quiet tiles carry record + rank. On
 * this database `LeagueTeam` rows with any result number **0 of 893**, no
 * current-season scored matchup joins a league id at all, and there is no
 * win-probability model behind a league list. So those lines are omitted and the
 * withheld list is printed under the tiers — see the loader's header for the
 * counts. Rendering 0–0 instead would present the absence of a result as a
 * result, which is the failure this product has a standing rule against.
 *
 * What IS real, and is what the tiers key on: an unavailable starter, a draft in
 * progress, a flagged player, and being the person accountable for the league.
 * Every "needs you" reason is therefore a specific cause, never a generic
 * "action needed" — the handoff's second copy-contract line.
 *
 * ⚠ EVERY COUNT ON THIS PAGE IS DERIVED FROM THE ROWS IN VIEW. The handoff's
 * chip counts (7 / 12 / 23 / 4 / 19 / 38) are its own account's numbers, not
 * constants: they are computed server-side in `getMyLeaguesData` and the "+N
 * more" tiles below are `total - shown`, so a cap can never silently under-report.
 */

export type MyLeaguesV4Props = MyLeaguesData & {
  favoriteIds?: string[]
  playoffRun?: { commissioner: boolean; scopeIds?: string[]; scopeLabel?: string }
  /**
   * Leagues the account hid from its lists (lib/core-app/leaguePreferences.ts). They leave the tiers
   * and collect in a collapsed "Hidden leagues" section; a search still finds them in place.
   */
  hiddenIds?: string[]
  viewerId?: string
  /** Where the "Import more" actions go. */
  importHref: string
  /** The add-league / re-sync surface this screen replaced at /leagues. */
  /** Optional: the account-wide sync page is retired, so callers may omit it. */
  syncHref?: string | null
  /**
   * The read behind this page failed. Said plainly, with a retry — never the empty state, which would
   * tell someone with 40 leagues that they have none and invite them to import them again.
   */
  readFailed?: boolean
}


type ChipKey = 'needs' | 'playing' | 'drafting' | 'dynasty' | 'quiet'

/** Each group's anchor. Titles and blurbs live in myLeaguesGuideMessages, in both languages. */
const TIER_ANCHOR: Record<MyLeaguesTier, string> = {
  needs: 'af-ml-needs',
  /*
   * ⚠ THE HANDOFF CALLS THIS TIER "PLAYING NOW" AND PUTS A LIVE SCORE ON IT.
   * "In season" is the claim this data actually supports.
   */
  playing: 'af-ml-playing',
  predraft: 'af-ml-predraft',
  quiet: 'af-ml-quiet',
}

/*
 * 2026-12-03 — rows, not cards (owner: "the same rows and dots" as the home). Every league is listed:
 * the old grid stopped each group at 6 / 8 / 8 / 12 behind a "+N more" tile, so a league needing you
 * could sit one tap out of sight. The grid/list switch went with the grid. One row: MyLeaguesRow.
 */

export function MyLeaguesV4({
  favoriteIds = [],
  playoffRun,
  leagues,
  history,
  counts,
  platforms,
  coverage,
  notice,
  importHref,
  syncHref,
  viewerId,
  hiddenIds = [],
  readFailed = false,
}: MyLeaguesV4Props) {
  const { language } = useOptionalLanguage()
  const copy = (english: string) => coreUiCopy(english, language)
  const g = useMessages(myLeaguesGuideMessages)
  const view = useMessages(homeGlanceMessages)
  const large = leagues.length > 10
  const { view: saved, update, chooseView } = useLeagueView(viewerId)
  // A scoped link from the playoff summary is a temporary drill-down.
  const [linked, setLinked] = useState(Boolean(playoffRun))
  const prefs = linked ? { ...saved, ...clearLeagueFilters, playoffs: 'active' as const,
    rail: playoffRun?.commissioner ? 'commissioner' as const : 'all' as const } : saved
  const change = (patch: Partial<LeagueView>) => {
    if (linked) setLinked(false)
    update(linked ? { ...clearLeagueFilters, rail: prefs.rail, playoffs: prefs.playoffs, ...patch } : patch)
  }
  const favorites = useMemo(() => new Set(favoriteIds), [favoriteIds])
  const { live } = useContext(LeagueNavigation)
  const onlyLive = prefs.rail === 'live' && live.size > 0
  const onlyFavorites = prefs.favorites && favorites.size > 0
  const playoffCopy = useMessages(railRowMessages)
  const positions = useContext(PlayoffPositions)
  const brackets = useContext(PlayoffBrackets)
  const resultFilter = prefs.result
  const results = useLeagueResults(leagues.map(l => l.id))
  const playoffs = prefs.playoffs
  const setPlayoffs = (value: PlayoffFilter) => change({ playoffs: value })
  const scopeIds = useMemo(() => playoffRun?.scopeIds ? new Set(playoffRun.scopeIds) : null, [playoffRun])
  const activeScope = linked && playoffs === 'active' ? scopeIds : null
  const attention = useContext(LeagueAttention)
  const searchInput = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const running = prefs.rail === 'commissioner' && counts.commissioner > 0
  const [query, setQuery] = useState('')
  const platform = platforms.find(p => platformOf({ id: '', platform: p }) === prefs.platform) ?? prefs.platform ?? 'all'
  const setPlatform = (value: string) => change({ platform: value === 'all' ? null : platformOf({ id: '', platform: value }) })
  const sport = prefs.sport === 'other' ? null : prefs.sport ?? undefined
  const setSport = (value: string | null | undefined) => change({ sport: value === undefined ? null : value ?? 'other' })
  const showHistory = prefs.history
  const setShowHistory = (history: boolean) => change({ history })
  const sortMode = prefs.sort
  const chip = prefs.rail === 'needs' ? 'needs' : prefs.chip
  const setChip = (value: ChipKey | null) => change({
    chip: value, rail: running ? 'commissioner' : value === 'needs' ? 'needs' : 'all',
  })

  const changeSort = (sort: LeagueSortMode) => change({ sort })
  const effectiveSort = hasLeagueSortMetric(leagues, sortMode) ? sortMode : 'default'

  const q = searchText(query)
  const terms = useMemo(() => q.split(/\s+/), [q])
  const narrowed = Boolean(onlyLive || prefs.source !== 'all' || onlyFavorites || resultFilter !== 'all' || playoffs !== 'all' || q || running || sport !== undefined || platform !== 'all' || chip)
  function resetFilters() {
    change({ ...clearLeagueFilters, sort: 'default' })
    setQuery('')
  }
  const hiddenKey = hiddenIds.join('.')
  const hiddenSet = useMemo(() => new Set(hiddenKey ? hiddenKey.split('.') : []), [hiddenKey])
  // Out of the tiers unless the reader is searching — then a hidden league is found where it lives.
  const hiddenLeagues = useMemo(() => (q || resultFilter !== 'all' || playoffs !== 'all' ? [] : leagues.filter((l) => hiddenSet.has(l.id))), [leagues, hiddenSet, q, playoffs, resultFilter])

  const candidates = useMemo(() => {
    return leagues.filter((l) => {
      if (resultFilter !== 'all') {
        const state = results.get(l.id)?.state
        if (resultFilter === 'playing' ? !(state === 'active' || state === 'playing' || (!state && l.tier === 'playing')) : state !== resultFilter) return false
      }
      if (prefs.source !== 'all' && (platformOf(l) === 'allfantasy') !== (prefs.source === 'hosted')) return false
      if (onlyLive && !live.has(l.id)) return false
      if (onlyFavorites && !favorites.has(l.id)) return false
      if (activeScope && !activeScope.has(l.id)) return false
      if (!q && hiddenSet.has(l.id)) return false
      if (platform !== 'all' && platformOf(l) !== platformOf({ id: '', platform })) return false
      if (sport !== undefined && leagueSportKey(l.sport) !== sport) return false
      if (running && !l.isCommissioner) return false
      if (!q) return true
      const text = searchText([l.name, l.sport, platformLabel(l.platform), l.formatLabel, l.hub?.name,
        ...(l.hub?.members.map(m => m.name) ?? [])].filter(Boolean).join(' '))
      return terms.every(term => text.includes(term))
    })
  }, [leagues, platform, sport, q, terms, running, hiddenSet, results, resultFilter, activeScope, onlyFavorites, favorites, prefs.source, onlyLive, live])
  const needs = useMemo(() => new Set(candidates.filter(l =>
    l.tier === 'needs' || attention.get(l.id)?.some(kind => kind === 'offer' || kind === 'lineup')
  ).map(l => l.id)), [candidates, attention])
  const scoped = useMemo(() => {
    return candidates.filter(l => {
      if (chip === 'needs' && !needs.has(l.id)) return false
      if (chip === 'playing' && l.tier !== 'playing') return false
      if (chip === 'quiet' && l.tier !== 'quiet') return false
      if (chip === 'dynasty' && !l.isDynasty) return false
      if (
        chip === 'drafting' &&
        !(l.priority === 'draft' || (l.chips ?? []).some((c) => c.label === 'PRE DRAFT'))
      ) {
        return false
      }
      return true
    }).map(l => needs.has(l.id) && l.tier !== 'needs' ? { ...l, tier: 'needs' as const } : l)
  }, [candidates, chip, needs])
  const countsByPosition = useMemo(() => playoffCounts(scoped.map(l => ({
    position: directoryPosition(l, positions[l.id]), bracket: brackets[l.id],
  }))), [scoped, positions, brackets])
  const filtered = useMemo(() => playoffs === 'all' ? scoped :
    scoped.filter(l => matchesPlayoffFilter(playoffs, directoryPosition(l, positions[l.id]), brackets[l.id])),
  [scoped, positions, brackets, playoffs])
  const sortedFiltered = useMemo(() => sortLeagues(filtered, effectiveSort), [filtered, effectiveSort])

  /*
   * Sport tabs. Counted over every live league the account holds (hidden ones included, as the
   * chip counts are), so a tab's number does not move as other filters change. Shown only when
   * the account plays two or more sports: a single "NFL 12" tab separates nothing.
   */
  const sportTabs = useMemo(() => leagueSportCounts(leagues), [leagues])

  /* History is only searched when the "+ history" toggle is on — the handoff's
     "543 past seasons searchable via + history". */
  const filteredHistory = useMemo(() => {
    if (onlyLive || onlyFavorites || prefs.source !== 'all' || resultFilter !== 'all' || playoffs !== 'all' || !showHistory || running || chip || sport !== undefined) return []
    return history.filter((h) => {
      if (platform !== 'all' && h.platform !== platform) return false
      if (q && !terms.every(term => searchText(h.name + ' ' + platformLabel(h.platform)).includes(term))) return false
      return true
    })
  }, [history, onlyLive, onlyFavorites, prefs.source, showHistory, platform, q, terms, chip, running, sport, playoffs, resultFilter])

  const tiers: MyLeaguesTier[] = ['needs', 'playing', 'predraft', 'quiet']
  /*
   * Each Exile Island rides under its Survivor league, in that league's tier, joined by ↕ — it is
   * part of that game, not a league of its own. An island whose league is filtered out keeps its
   * own place.
   */
  const { byTier, islandsOf } = useMemo(() => {
    const present = new Set(filtered.map((l) => l.id))
    const islandsOf = new Map<string, MyLeaguesLeague[]>()
    for (const l of filtered) {
      if (!l.exileOf || l.exileOf === l.id || !present.has(l.exileOf)) continue
      islandsOf.set(l.exileOf, [...(islandsOf.get(l.exileOf) ?? []), l])
    }
    const paired = new Set([...islandsOf.values()].flat().map((l) => l.id))
    const map: Record<MyLeaguesTier, MyLeaguesLeague[]> = { needs: [], playing: [], predraft: [], quiet: [] }
    for (const l of groupLeagueHubs(filtered.filter((row) => !paired.has(row.id)))) map[l.tier].push(l)
    return { byTier: map, islandsOf }
  }, [filtered])
  const sortedCards = useMemo(() => {
    const paired = new Set([...islandsOf.values()].flat().map((league) => league.id))
    return groupLeagueHubs(sortedFiltered.filter((league) => !paired.has(league.id)))
  }, [sortedFiltered, islandsOf])

  // Respect explicit search, filters and sort. Commissioner and sport scopes can still use Focus.
  const canFocus = resultFilter === 'all' && large && !q && !chip && playoffs === 'all' && !showHistory && effectiveSort === 'default'
  const focused = canFocus && !saved.full
  const nothingMatches = filtered.length === 0 && filteredHistory.length === 0

  /*
   * The answer to "which of my leagues needs me right now?", read from every live league (hidden ones
   * too, as the counts are). See myLeaguesGuide.ts for why "Needs you" no longer means "any warning".
   */
  const head = useMemo(() => myLeaguesHeadline(leagues), [leagues])
  const matching = filtered.length + filteredHistory.length
  const headline = playoffs === 'inside' ? playoffCopy.playoffInside :
    playoffs === 'outside' ? playoffCopy.playoffOutside :
    playoffs === 'active' ? [playoffCopy.titleRace, playoffRun?.scopeLabel].filter(Boolean).join(' · ') :
    playoffs !== 'all' ? playoffCopy.bracketStatus(playoffs) :
    narrowed ? g.filteredTitle :
    head.lead === 'fix' ? g.headFix(head.fix)
      : head.lead === 'questionable' ? g.headQuestionable(head.questionable)
        : head.lead === 'drafting' ? g.headDrafting(head.drafting)
          : head.lead === 'empty' ? g.headEmpty
            : needs.size ? g.pending(needs.size) : g.headClear
  const headChips = focused || narrowed || effectiveSort !== 'default' ? [] : [
    head.lead === 'fix' && head.questionable > 0 ? { key: 'questionable', text: g.chipQuestionable(head.questionable), href: '#af-ml-needs' } : null,
    head.lead !== 'drafting' && head.drafting > 0 ? { key: 'drafting', text: g.chipDrafting(head.drafting), href: '#af-ml-needs' } : null,
    head.predraft > 0 ? { key: 'predraft', text: g.chipPredraft(head.predraft), href: '#af-ml-predraft' } : null,
  ].filter((c): c is { key: string; text: string; href: string } => c !== null)
  const why = narrowed || (head.lead === 'clear' && needs.size) ? null :
    head.lead === 'fix' ? g.whyFix
      : head.lead === 'questionable' ? g.whyQuestionable
        : head.lead === 'drafting' ? g.whyDrafting
          : head.lead === 'clear' ? g.whyClear
            : null


  const CHIPS: Array<{ key: ChipKey; label: string; count: number }> = [

    { key: 'playing', label: 'In season', count: counts.playing },

    { key: 'drafting', label: 'Drafting soon', count: counts.drafting },
    { key: 'dynasty', label: 'Dynasty', count: counts.dynasty },
    { key: 'quiet', label: 'Quiet', count: counts.quiet },
  ]

  const activeChip = CHIPS.find(c => c.key === chip)
  const sortOption = LEAGUE_SORT_OPTIONS.find(o => o.value === effectiveSort)
  const applied = [
    ...(prefs.source !== 'all' ? [{ label: prefs.source === 'hosted' ? playoffCopy.hostedSource : playoffCopy.syncedSource, clear: () => change({ source: 'all' }) }] : []),
    ...(onlyLive ? [{ label: playoffCopy.filterLabel('live'), clear: () => change({ rail: 'all' }) }] : []),
    ...(onlyFavorites ? [{ label: playoffCopy.favoritesHeading, clear: () => change({ favorites: false }) }] : []),
    ...(platform !== 'all' ? [{ label: platformLabel(platform), clear: () => setPlatform('all') }] : []),
    ...(activeChip ? [{ label: copy(activeChip.label), clear: () => setChip(null) }] : []),
    ...(effectiveSort !== 'default' && sortOption ? [{ label: copy(sortOption.label), clear: () => changeSort('default') }] : []),
    ...(showHistory ? [{ label: copy('Live + history'), clear: () => setShowHistory(false) }] : []),
  ]

  const showNeeds = needs.size > 0 || chip === 'needs'
  const showScope = leagues.length > 0 && (showNeeds || counts.commissioner > 0)

  if (readFailed) {
    return (
      <div className="af-core af-ml">
        <div className="af-ml-notice af-mlr-failed" role="alert" data-testid="my-leagues-read-failed">
          <div>
            <h1 className="af-ml-notice-t">{g.readFailedTitle}</h1>
            <p className="af-ml-notice-p">{g.readFailedBody}</p>
          </div>
          {/* A full reload: the read runs on the server, so a client re-render would not retry it. */}
          <a href="/core/leagues" className="af-ml-btn">
            {g.tryAgain}
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="af-core af-ml af-directory">
      {viewerId && leagues.length > 0 && <SavedLeagueViews key={viewerId} view={prefs} update={update}
        apply={filters => { setQuery(''); setLinked(false); update(filters) }}
        commissioner={leagues.filter(l => !hiddenSet.has(l.id) && l.isCommissioner).length}
        needs={leagues.filter(l => !hiddenSet.has(l.id) && (l.tier === 'needs' ||
          attention.get(l.id)?.some(kind => kind === 'offer' || kind === 'lineup'))).length}
        contenders={leagues.filter(l => !hiddenSet.has(l.id) && matchesPlayoffFilter('active', null, brackets[l.id])).length} />}
      {canFocus && (
        <div className="af-hgl-view" role="group" aria-label={copy('My leagues')}>
          <button type="button" aria-pressed={focused} onClick={() => chooseView(false)}>{view.focusView}</button>
          <button type="button" aria-pressed={!focused} onClick={() => chooseView(true)}>{view.fullView}</button>
        </div>
      )}
      <PageHeader
        className="af-ml-head af-mlg-head"
        headlineClassName="af-ml-headline"
        titleClassName="af-ml-title af-mlg-title"
        subClassName="af-ml-sub af-mlg-sub"
        actionsClassName="af-ml-actions"
        titleAside={counts.live > 0 ? (
          <button className="af-directory-add" type="button" aria-expanded={adding} aria-controls="af-directory-create"
            aria-label={g.addLeague} onClick={() => setAdding(v => !v)}>{adding ? '−' : '+'}</button>
        ) : null}
        eyebrowTestId="my-leagues-eyebrow"
        testId="my-leagues-guide"
        /* The page's name and the one count of live leagues, said once. */
        eyebrow={g.eyebrow(counts.live)}
        title={headline}
        sub={
          <>
            {/* 2026-11-24 (the simplify pass): the page's intro sentence went; only the empty page keeps
                one, because it is the only place that says where leagues come from. */}
            {counts.live === 0 ? <span className="af-mlg-intro">{g.introEmpty}</span> : null}
            {headChips.length > 0 ? (
              <span className="af-mlg-chips">
                {headChips.map((c) => (
                  <a key={c.key} className="af-mlg-chip" data-chip={c.key} href={c.href}>
                    {c.text}
                  </a>
                ))}
              </span>
            ) : null}
          </>
        }
        actions={
          <div id="af-directory-create" data-open={adding || !counts.live}>
            <Link href="/create-league" className="af-ml-btn af-ml-btn--ghost">
              {g.createLeague}
            </Link>
            <Link href={importHref} className="af-ml-btn">
              {g.importLeague}
            </Link>
          </div>
        }
      />

      {/* ── Search and sport stay in view; everything else folds ─────────── */}
      <div className="af-directory-tools">
        <div className="af-ml-controls af-mlg-controls">
          <label className="af-ml-search">
            <span className="af-ml-search-icon" aria-hidden>
              <CoreNavIcon navKey="players" size={18} />
            </span>
            <input
              type="search"
              ref={searchInput}
              value={query}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  e.stopPropagation()
                  setQuery('')
                }
                if (e.key === 'Enter' && q) {
                  e.currentTarget.closest('.af-directory')?.querySelector<HTMLElement>('a[data-league-id]')?.focus()
                }
              }}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={playoffs !== 'all' || Object.values(countsByPosition).some(Boolean) ? copy('Search leagues') : showHistory ? g.historySearch(counts.all) : g.leagueSearch}
              aria-label={copy('Search leagues')}
              className="af-ml-search-input"
            />
          </label>
          <PlayoffFilterSelect value={playoffs} counts={countsByPosition} onChange={setPlayoffs} />
        </div>

        {showScope && (
          <div className="af-ml-scope" role="group" aria-label={copy('My leagues')}>
            <button type="button" aria-pressed={!narrowed} onClick={resetFilters}>
              {copy('All leagues')}
            </button>
            {showNeeds && <button type="button" aria-pressed={chip === 'needs'} onClick={() => setChip(chip === 'needs' ? null : 'needs')}>
              {g.needsTitle} <span>{needs.size}</span>
            </button>}
            {counts.commissioner > 0 && (
              <button type="button" aria-pressed={running} onClick={() => change({ rail: running ? 'all' : 'commissioner' })}>
                {g.leaguesIRun} <span aria-hidden="true">{counts.commissioner}</span>
              </button>
            )}
          </div>
        )}
        {sportTabs.length > 1 ? (
          <ScrollableTabs>
            <div className="af-ml-chips af-ml-sports" role="group" aria-label={copy('Filter by sport')}>
              <button
                type="button"
                className="af-ml-chip"
                data-on={sport === undefined}
                onClick={() => setSport(undefined)}
                aria-pressed={sport === undefined}
              >
                {copy('All sports')}
              </button>
              {sportTabs.map((s) => (
                <button
                  key={s.key ?? 'other'}
                  type="button"
                  className="af-ml-chip"
                  data-on={sport === s.key}
                  onClick={() => setSport(sport === s.key ? undefined : s.key)}
                  aria-pressed={sport === s.key}
                >
                  {leagueSportLabel(s.key)} <span className="af-ml-chip-n af-num">{s.count}</span>
                </button>
              ))}
            </div>
          </ScrollableTabs>
        ) : null}

        <details className="af-mlg-filters" data-testid="my-leagues-filters">
          <summary>
            {g.filterMore}
            {applied.length > 0 ? <span className="af-mlg-on af-num">{applied.length}</span> : null}
          </summary>
          <div className="af-mlg-filters-body">
            <div className="af-ml-controls">
              <label className="af-ml-select">
                <span className="af-ml-select-label">{copy('Result')}</span>
                <select aria-label={copy('Filter by result')} value={resultFilter} onChange={e => change({ result: e.target.value as LeagueView['result'] })}>
                  <option value="all">{copy('All results')}</option>
                  <option value="playing">{copy('Playing')}</option>
                  <option value="bye">{copy('Bye Week')}</option>
                  <option value="out">{copy('Out')}</option>
                  <option value="advanced">{copy('Advanced')}</option>
                  <option value="won">{copy('Winners')}</option>
                </select>
              </label>
            <label className="af-ml-select">
              <span className="af-ml-select-label">{copy('Platform')}</span>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                aria-label="Filter by platform"
              >
                <option value="all">{copy('All platforms')}</option>
                {platforms.map((p) => (
                  <option key={p} value={p}>
                    {platformLabel(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="af-ml-select">
              <span className="af-ml-select-label">{copy('Sort')}</span>
              <select
                value={effectiveSort}
                onChange={(event) => changeSort(event.target.value as LeagueSortMode)}
                aria-label={copy('Sort leagues')}
              >
                {LEAGUE_SORT_OPTIONS.map((option) => {
                  const available = hasLeagueSortMetric(leagues, option.value)
                  return (
                    <option key={option.value} value={option.value} disabled={!available}>
                      {copy(option.value === 'default' ? 'Needs you first' : option.label)}
                      {available ? '' : ` (${copy('data unavailable')})`}
                    </option>
                  )
                })}
              </select>
            </label>
            <button
              type="button"
              className="af-ml-toggle"
              data-on={showHistory}
              onClick={() => setShowHistory(!showHistory)}
              aria-pressed={showHistory}
            >
              {copy(showHistory ? 'Live + history' : '+ history')}
            </button>
            </div>
            {/* Filter chips — counts are the whole account, so they stay stable as you filter. */}
            <div className="af-ml-chips">
              {CHIPS.filter((c) => c.count > 0).map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className="af-ml-chip"
                  data-on={chip === c.key}
                  onClick={() => setChip(chip === c.key ? null : c.key)}
                  aria-pressed={chip === c.key}
                >
                  {copy(c.label)} <span className="af-ml-chip-n af-num">{c.count}</span>
                </button>
              ))}
              {chip ? (
                <button type="button" className="af-ml-chip af-ml-chip--clear" onClick={() => setChip(null)}>
                  {copy('Clear filter')}
                </button>
              ) : null}
            </div>
            {/* "Why it matters" is one closed row under the headline (2026-11-24): read once, it was a
                paragraph on every visit. It sits outside the header because the header's sub is a <p>. */}
            {why ? (
              <details className="af-hg-whyfold af-mlg-whyfold" data-testid="my-leagues-why">
                <summary>{head.lead === 'clear' ? g.whyClearLabel : g.whyLabel}</summary>
                <p>{why}</p>
              </details>
            ) : null}
            <div className="af-mlg-links">
              <Link href="/brackets/my" className="af-ml-btn af-ml-btn--ghost">
                {language?.startsWith('es') ? 'Mis cuadros' : 'My brackets'}
              </Link>
              {/*
                ⚠ ONLY WHEN THERE IS SOMEWHERE TO GO. /leagues/sync is retired, so
                this renders nothing rather than pointing at /import beside a button
                that already says "Import a league".
              */}
              {syncHref ? (
                <Link href={syncHref} className="af-ml-btn af-ml-btn--ghost">
                  {copy('Sync & connect')}
                </Link>
              ) : null}
              {/*
                ⚠ OUTSIDE THE `syncHref` CONDITIONAL, deliberately: pairing two
                already-imported leagues has nothing to do with whether a sync
                destination exists.
              */}
              <Link href="/core/connect-leagues" className="af-ml-btn af-ml-btn--ghost">
                {copy('Connect two leagues')}
              </Link>
            </div>
          </div>
        </details>
      </div>
      {(narrowed || showHistory || effectiveSort !== 'default') && (
        <div className="af-directory-summary">
          {applied.map(({ label, clear }) => (
            <button type="button" key={label} aria-label={g.removeFilter(label)}
              onClick={() => { clear(); searchInput.current?.focus() }}>
              {label} <span aria-hidden>×</span>
            </button>
          ))}
          <div className="af-directory-result">
            <span role="status">{g.results(matching)}</span>
            {!nothingMatches && <button type="button" onClick={() => { resetFilters(); searchInput.current?.focus() }}>{g.clearAll}</button>}
          </div>
        </div>
      )}

      {/*
        The account-wide "nothing has ever been read" notice — one fact about the
        account, stated once, rather than once per league. Repeating it per row is
        what produced the original 604-issue flood this screen exists to replace.
      */}
      {notice ? (
        <div className="af-ml-notice" role="status">
          <div>
            <strong className="af-ml-notice-t">{notice.title}</strong>
            <p className="af-ml-notice-p">{notice.body}</p>
          </div>
          {notice.href ? (
            <Link href={notice.href} className="af-ml-btn af-ml-btn--ghost">
              {notice.label ?? 'Check your connections'}
            </Link>
          ) : null}
        </div>
      ) : null}

      {nothingMatches ? (
        <div className="af-ml-empty">
          <p className="af-ml-empty-t">{copy('Nothing matches those filters')}</p>
          <p className="af-ml-empty-p">
            {counts.live === 0
              ? 'No leagues are connected to this account yet.'
              : 'Try a different platform, clear the chip filter, or turn on “+ history” to search past seasons.'}
          </p>
          <div className="af-ml-empty-actions">
            <Link href="/create-league" className="af-ml-btn">
              Create a league
            </Link>
            {counts.live === 0 ? (
              <>
                <Link href={importHref} className="af-ml-btn">
                  {copy('Import a league')}
                </Link>
                {/* No league yet: a free public chopped league that fills and starts by itself. */}
                <Link href="/find-league#open-chopped" className="af-ml-btn af-ml-btn--ghost" data-testid="my-leagues-join-chopped">
                  Join a chopped league
                </Link>
              </>
            ) : (
              <button
                type="button"
                className="af-ml-btn af-ml-btn--ghost"
                onClick={resetFilters}
              >
                {copy('Reset filters')}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* No league connected yet: the import card, until its second dismissal (lib/import-nudge). */}
      {nothingMatches && counts.live === 0 ? <ImportOtherLeaguesCard placement="hub_empty" /> : null}

      {effectiveSort !== 'default' && sortedCards.length > 0 ? (
        <section className="af-hgl-block af-mlr-tier" id="af-ml-sorted" data-tier="quiet">
          <div className="af-hgl-block-head">
            <h2>
              {copy('All leagues')} <span className="af-num">{filtered.length}</span>
            </h2>
          </div>
          <LeagueRows leagues={sortedCards} islandsOf={islandsOf} />
        </section>
      ) : null}

      {/* ── The urgency groups remain the default view, every league listed ─ */}
      {focused ? (
        <DirectoryFocus key={JSON.stringify([running, sport, platform])} leagues={tiers.flatMap(t => byTier[t])} islandsOf={islandsOf} />
      ) : effectiveSort === 'default' ? tiers.map((tier) => {
        const all = byTier[tier]
        if (all.length === 0) return null
        const title = tier === 'needs' ? g.needsTitle : tier === 'playing' ? g.playingTitle : tier === 'predraft' ? g.predraftTitle : g.quietTitle
        const blurb = tier === 'needs' ? g.needsBlurb : tier === 'playing' ? g.playingBlurb : tier === 'predraft' ? g.predraftBlurb : g.quietBlurb

        return (
          <section key={tier} className="af-hgl-block af-mlr-tier" id={TIER_ANCHOR[tier]} data-tier={tier}>
            <div className="af-hgl-block-head af-mlr-tier-head">
              <h2>
                {title} <span className="af-num">{all.reduce((n, l) => n + 1 + (islandsOf.get(l.id)?.length ?? 0), 0)}</span>
              </h2>
              <span className="sr-only">{blurb}</span>
            </div>
            <LeagueRows leagues={all} islandsOf={islandsOf} />
          </section>
        )
      }) : null}

      {/* ── Hidden ─────────────────────────────────────────────────────────── */}
      {hiddenLeagues.length > 0 ? (
        <details className="af-hgl-block af-mlr-tier af-mlr-hidden" id="af-ml-hidden" data-testid="my-leagues-hidden">
          <summary className="af-hgl-block-head af-mlr-tier-head">
            <h2>
              {copy('Hidden leagues')} <span className="af-num">{hiddenLeagues.length}</span>
            </h2>
            <p className="af-mlr-blurb">
              Hidden from your lists, still counted in your totals.{' '}
              <Link href="/settings?tab=preferences&returnTo=%2Fleagues">Manage in Settings</Link>
            </p>
          </summary>
          <LeagueRows leagues={sortLeagues(hiddenLeagues, effectiveSort)} islandsOf={new Map()} />
        </details>
      ) : null}

      {/* ── History ──────────────────────────────────────────────────────── */}
      {showHistory && filteredHistory.length > 0 ? (
        <section className="af-ml-tier" id="af-ml-history">
          <div className="af-ml-tier-head">
            <h2 className="af-ml-tier-title">
              {copy('Past seasons')} <span className="af-ml-tier-n af-num">{filteredHistory.length}</span>
            </h2>
            <p className="af-ml-tier-blurb">
              Finished seasons from your career import. These are records, not leagues you play —
              they live in Career &amp; Legacy.
            </p>
          </div>
          <LeagueHistoryVirtualList rows={filteredHistory} />
        </section>
      ) : null}

      {/*
        ── Past seasons and what we can't see yet, folded at the foot ──────────
        ⚠ THE WITHHELD LIST STAYS PART OF THE SCREEN, NOT A DEV NOTE: it says
        plainly which things are not wired, so a reader can tell "we have nothing
        to show" from "nothing is happening". It is reference, so it folds.

        2026-11-20 — "More detail" (owner: the core site is confusing). This was already the page's one
        foot fold; it is now the shared <MoreDetail>, so it reads "More detail" like every /core page,
        with its old summary as the note and its class and test id kept. Contents unchanged. The
        filters fold and Hidden leagues stay where they are: they are part of using the list.
      */}
      <MoreDetail className="af-mlg-foot" testId="my-leagues-foot" note={g.footSummary(counts.history)}>
        <div className="af-mlg-foot-body">
          <p className="af-ml-foot-p">{counts.history > 0 ? g.footHistory : g.footNoHistory}</p>
          <div className="af-ml-foot-actions">
            <Link href="/core/career" className="af-ml-btn af-ml-btn--ghost">
              {copy('Browse history')}
            </Link>
            <Link href={importHref} className="af-ml-btn af-ml-btn--ghost">
              {copy('Import more')}
            </Link>
          </div>
          {coverage.length > 0 ? (
            <section className="af-ml-cover" aria-labelledby="af-ml-cover-h">
              <h2 className="af-ml-cover-h" id="af-ml-cover-h">
                {g.notWatched}
              </h2>
              <ul className="af-ml-cover-list">
                {coverage.map((c) => (
                  <li key={c.label}>
                    <strong>{c.label}</strong> — {c.reason}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </MoreDetail>
    </div>
  )
}

/**
 * One group's leagues as rows. An Exile Island rides directly under its Survivor league, indented, in
 * that league's group — it is part of that game, not a league of its own.
 */
function LeagueRows({
  leagues,
  islandsOf,
}: {
  leagues: MyLeaguesLeague[]
  islandsOf: ReadonlyMap<string, MyLeaguesLeague[]>
}) {
  return (
    <ul className="af-hgl-list af-mlr-list">
      {leagues.map((l) => {
        const islands = islandsOf.get(l.id)
        return (
          <Fragment key={l.id}>
            <li data-testid={islands ? 'leagues-exile-pair' : undefined}>
              <MyLeaguesRow league={l} />
            </li>
            {islands?.map((island) => (
              <li key={island.id} data-exile="true">
                <MyLeaguesRow league={island} exile />
              </li>
            ))}
          </Fragment>
        )
      })}
    </ul>
  )
}

function DirectoryFocus({ leagues, islandsOf }: Parameters<typeof LeagueRows>[0]) {
  const positions = useContext(PlayoffPositions)
  const g = useMessages(myLeaguesGuideMessages)
  const view = useMessages(homeGlanceMessages)
  const copy = useMessages(railRowMessages)
  // Partition once in urgency order. Keep paired islands attached to their parent.
  const brackets = useContext(PlayoffBrackets)
  const confirmed: MyLeaguesLeague[] = []
  const inside: MyLeaguesLeague[] = []
  const needs: MyLeaguesLeague[] = []
  const rest: MyLeaguesLeague[] = []
  for (const league of leagues) {
    const bracket = brackets[league.id]
    if (matchesPlayoffFilter('active', null, bracket)) confirmed.push(league)
    else if (!bracket && playoffSide(directoryPosition(league, positions[league.id])) === 'inside') inside.push(league)
    else if (league.tier === 'needs') needs.push(league)
    else rest.push(league)
  }
  const count = (rows: MyLeaguesLeague[]) => rows.reduce((n, row) => n + 1 + (islandsOf.get(row.id)?.length ?? 0), 0)
  const primary = confirmed.length ? [...confirmed, ...inside] : inside.length ? inside : needs.length ? needs : rest
  const title = confirmed.length ? copy.playoffPriorities : inside.length ? copy.playoffInside : needs.length ? g.needsTitle : g.allLeagues
  const more = primary.slice(3)
  function folded(rows: MyLeaguesLeague[], label: string) {
    if (!rows.length || rows === primary) return null
    return (
      <details className="af-hgl-block af-mlr-tier af-directory-fold">
        <summary className="af-hgl-block-head"><h2>{label} <span className="af-num">{count(rows)}</span></h2></summary>
        <LeagueRows leagues={rows} islandsOf={islandsOf} />
      </details>
    )
  }
  if (!primary.length) return null
  return (
    <div className="af-directory-focus">
      <section className="af-hgl-block af-mlr-tier" data-tier={confirmed.length || inside.length ? 'playing' : primary[0].tier}>
        <div className="af-hgl-block-head af-mlr-tier-head">
          <h2>{title} <span className="af-num">{count(primary)}</span></h2>
        </div>
        <LeagueRows leagues={primary.slice(0, 3)} islandsOf={islandsOf} />
        {more.length > 0 && (
          <details className="af-hgl-more">
            <summary>
              <span className="af-hgl-when-closed">{view.showMore(count(more))}</span>
              <span className="af-hgl-when-open">{view.showFewer}</span>
            </summary>
            <LeagueRows leagues={more} islandsOf={islandsOf} />
          </details>
        )}
      </section>
      {folded(needs, g.otherNeeds)}
      {folded(rest, g.quietTitle)}
    </div>
  )
}

export default MyLeaguesV4
