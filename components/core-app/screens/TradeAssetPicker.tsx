'use client'
import { useTradeVisualCopy } from "./useTradeVisualCopy"
import { GroupedRosterRows } from '@/components/trades/TradeParts'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PickCoverage, RosterPick, RosterPlayer, TradePickPolicy } from '@/components/core-app/screens/useLeagueRosters'
import { FIRST_ROUND_IN_MARKET_UNITS, pickValueByOverall } from '@/lib/pick-curve'
import { readPickPreviewValue, type TradePickPreviewBook } from '@/lib/trade-value-console/pickPreview'
import { teamLogoUrl as knownTeamLogoUrl } from '@/lib/core-app/teamLogo'
import { FallbackImg } from '@/components/core-app/FallbackImg'
import { pricedOnAnalysisReason, type UnpricedReason } from '@/lib/trade-value/unpricedReason'

/**
 * The asset picker behind "+ Add asset" on the Trade Center.
 *
 * Three real asset classes — player, pick, FAAB — matching what
 * `TradeConsoleAnalyzeInput` actually accepts. Anything else in the legend
 * (Survivor idols, Zombie weapons and serums) is documented there but cannot be
 * added yet, and this says so rather than offering a control that would build an
 * asset the engine will reject.
 *
 * ⚠ NO NEW API ROUTE. Search posts to the existing
 * `/api/trade-value/player-search`, which was already built for exactly this and
 * returns `{ name, position, team, value, playerId, sport }`.
 */

export type PickedAsset =
  | {
      kind: 'player'
      playerId: string | null
      providerIdentity?: { provider: 'sleeper' | 'yahoo'; id: string; position?: string; team?: string }
      name: string
      position: string | null
      team: string | null
      value: number | null
      /**
       * ⚠ OPTIONAL AND OFTEN ABSENT, WHICH IS WHY THE GLYPH SURVIVES. A player picked off a
       * roster has one — the rosters route resolves it for 241 of 241. A player found by
       * SEARCH does not: `SearchRow` carries no image, so those rows keep the coloured
       * initial rather than rendering a broken frame.
       */
      imageUrl?: string | null
      teamLogoUrl?: string | null
      seasonStatsSummary?: string[]
      /** 30-day direction. Null is unmeasured; 'flat' is measured and unmoved. */
      stock?: 'up' | 'down' | 'flat' | null
      stockDelta?: number | null
      /** `form` outside the NFL (rosters route, 2026-11-30): the arrow is recent games, not market value. */
      stockBasis?: 'market' | 'form'
      stockForm?: { recentPerGame: number; earlierPerGame: number; games: number } | null
      sportHint?: string
      /** Why `value` is null, as the list that offered him explained it. */
      unpricedReason?: UnpricedReason | null
      /**
       * AllFantasy's own weekly projection under this league's scoring, as the roster offered it.
       * DISPLAY ONLY — `toInput` in TradeCenter never sends it, so it cannot reach the grade.
       */
      afProjection?: number | null
    }
  /**
   * `pickId` is present only when the pick came off a real roster. A hand-typed
   * year and round can be priced but never proposed — the trade engine matches a
   * pick by its stored id, so there is nothing for an offer to point at.
   */
  | {
      kind: 'pick'
      year: number
      round: number
      label: string
      pickId?: string | null
      itemType?: 'rookie_pick' | 'future_pick'
      /**
       * ⚠ NULL IS "NOT PRICED", never 0 — the same contract a player carries. A pick typed by
       * hand and roster picks use the server league quote when a league is selected.
       */
      value?: number | null
      /**
       * Set when the roster route could not place this pick on the curve. The builder reads it to
       * leave the pick unpriced: `round` is defaulted to 1 when picked, and pricing that default
       * would show a pick with no round as a first-rounder.
       */
      unpricedReason?: UnpricedReason | null
      /**
       * False for an imported league's pick: it is on the roster and valued, but the league trades
       * its picks on its own platform, so an offer cannot carry it. `pickId` is null for those.
       */
      proposable?: boolean
      /** Whose pick it is, from the roster it was picked from. Absent on a pick typed by hand. */
      originalRosterId?: string
    }
  | { kind: 'faab'; amount: number }

export function rosterPlayerAsset(player: RosterPlayer, sport?: string | null): Extract<PickedAsset, { kind: 'player' }> {
  return {
    kind: 'player',
    playerId: player.id,
    name: player.name,
    position: player.position,
    team: player.team,
    value: player.value,
    imageUrl: player.imageUrl,
    teamLogoUrl: player.teamLogoUrl,
    seasonStatsSummary: player.seasonStatsSummary,
    stock: player.stock,
    stockDelta: player.stockDelta,
    stockBasis: player.stockBasis,
    stockForm: player.stockForm ?? null,
    sportHint: sport ?? undefined,
    unpricedReason: player.unpricedReason ?? null,
    afProjection: player.afProjection ?? null,
  }
}

/**
 * The em dash an unpriced asset shows in a list, carrying its reason as a tooltip and as the
 * accessible name. Visible text is kept for the deal itself: a league that rosters defenders would
 * otherwise print the same sentence on a third of every roster.
 */
/**
 * A pick off a real roster, as the deal builder holds it. ONE mapping for every surface that adds a
 * roster pick — this picker's list and the dynasty draft-capital panel (DynastyPickCapitalPanel.tsx) —
 * so a pick cannot be priced one way in one place and proposed another way in the other.
 */
export function rosterPickAsset(p: RosterPick, leagueId: string | null | undefined, book: TradePickPreviewBook | null | undefined): Extract<PickedAsset, { kind: 'pick' }> {
  const value = leagueId
    ? (p.round == null ? null : readPickPreviewValue({ leagueId, book, year: p.season ?? new Date().getFullYear(), round: p.round,
        originalRosterId: p.originalRosterId }))
    : p.value
  const reason = value == null ? p.unpricedReason ?? pricedOnAnalysisReason() : null
  return {
    kind: 'pick',
    year: p.season ?? new Date().getFullYear(),
    round: p.round ?? 1,
    label: p.label,
    // An imported pick's id is for display only; an offer must never reference it.
    pickId: p.proposable === false ? null : p.pickId,
    itemType: p.itemType,
    value,
    unpricedReason: reason,
    proposable: p.proposable !== false,
    ...(p.originalRosterId ? { originalRosterId: p.originalRosterId } : {}),
  }
}

export function UnpricedValue(props: { reason?: UnpricedReason | null }) {
  const {copy}=useTradeVisualCopy()

  const label = props.reason ? `No value: ${props.reason.label}` : 'No value'
  return (
    <span className="af-tc-row-value" data-unpriced="true" title={copy(label)} aria-label={copy(label)}>
      {'—'}
    </span>
  )
}

type SearchRow = {
  kind: 'player'
  sport: string
  playerId: string | null
  providerIdentity?: { provider: 'sleeper' | 'yahoo'; id: string; position?: string; team?: string }
  name: string
  position: string | null
  team: string | null
  value: number | null
  /**
   * ⚠ THE ROUTE ALWAYS SENT A headshotUrl FIELD; THIS TYPE DID NOT DECLARE IT, SO THE CLIENT
   * DROPPED IT. That is why a searched player showed a coloured initial while the same player
   * picked off a roster showed a face. A type that omits a field the server sends is not a
   * smaller contract, it is a silent discard.
   */
  headshotUrl?: string | null
  teamLogoUrl?: string | null
  seasonStatsSummary?: string[]
  stock?: 'up' | 'down' | 'flat' | null
  stockDelta?: number | null
  stockBasis?: 'market' | 'form'
  stockForm?: { recentPerGame: number; earlierPerGame: number; games: number } | null
  unpricedReason?: UnpricedReason | null
}

/** Long enough that a fast typist does not fire a request per keystroke. */
const DEBOUNCE_MS = 250
const MIN_QUERY = 2

/**
 * The stock mark: a direction and nothing else.
 *
 * 🛑 THREE STATES, NOT TWO, AND THE THIRD IS THE ONE THAT EARNS ITS PLACE. Up and down are easy.
 * `flat` means MEASURED AND UNMOVED, which is a real answer a manager can act on. A player with no
 * reading at all renders NOTHING — collapsing the two would state a fact about a kicker nobody
 * tracks.
 *
 * Exported so the trade builder renders the identical mark from the identical rule: the same
 * player must not be rising in the picker and flat two inches away in the deal.
 */
export function StockMark(props: {
  stock?: 'up' | 'down' | 'flat' | null
  delta?: number | null
  /** `form` outside the NFL (owner 2026-11-30): recent games vs earlier ones, never market value. */
  basis?: 'market' | 'form'
  form?: { recentPerGame: number; earlierPerGame: number; games: number } | null
}) {
  const {copy,locale}=useTradeVisualCopy()

  if (!props.stock) return null
  const glyph = props.stock === 'up' ? '\u2191' : props.stock === 'down' ? '\u2193' : '\u2194'
  const label = props.basis === 'form' && props.form
    ? stockFormLabel(props.stock, props.form, locale)
    : props.stock === 'flat'
      ? '30-day value: no real change'
      : `30-day value ${props.stock === 'up' ? 'up' : 'down'}${
          typeof props.delta === 'number' ? ` ${Math.abs(Math.round(props.delta)).toLocaleString(locale)}` : ''
        }`
  return (
    <span className="af-tc-stock" data-dir={props.stock} title={copy(label)} aria-label={copy(label)}>
      {copy(glyph)}
    </span>
  )
}

/** The form arrow's words: the rates themselves, so "up" is never mistaken for market value. */
export function stockFormLabel(
  stock: 'up' | 'down' | 'flat',
  form: { recentPerGame: number; earlierPerGame: number; games: number },
  locale?: string,
): string {
  const n = (v: number) => v.toLocaleString(locale, { maximumFractionDigits: 1 })
  if (stock === 'flat') return `Form steady: ${n(form.recentPerGame)} pts/game over the last ${form.games} games`
  return `Form ${stock}: ${n(form.recentPerGame)} pts/game over the last ${form.games} games, ${n(form.earlierPerGame)} before`
}

/**
 * One roster player, as a clickable row.
 *
 * ⚠ EXPORTED AND SHARED WITH THE TRADE SCREEN. This markup used to live only inside the picker,
 * which is why a manager could not see what either team held without opening a modal. It is one
 * component rather than two copies for the same reason `StockMark` is: the same player must not
 * look different in the list and in the deal.
 */
/**
 * Position colour, the same assignment the league Trades tab uses for its
 * trade-block cards, so a WR reads the same colour on every trade surface.
 */
const POSITION_TONE: Record<string, string> = {
  QB: 'qb',
  RB: 'rb',
  WR: 'wr',
  TE: 'te',
  DL: 'dl',
  DE: 'dl',
  DT: 'dl',
  NT: 'dl',
  LB: 'lb',
  DB: 'db',
  CB: 'db',
  S: 'db',
  SS: 'db',
  FS: 'db',
  K: 'k',
  DEF: 'def',
  DST: 'def',
}
export function positionTone(position: string): string {
  return POSITION_TONE[position.toUpperCase()] ?? 'other'
}

/** What the headshot circle says when there is no headshot: the position, short enough to fit. */
export function positionGlyph(position: string | null | undefined, name: string): string {
  const p = (position ?? '').toUpperCase()
  if (!p) return name.slice(0, 1)
  return p.length <= 2 ? p : p.slice(0, 2)
}

export function RosterPlayerRow(props: {
  player: RosterPlayer
  sport?: string | null
  onAdd: () => void
  /** Already in the deal — shown, but not addable twice. */
  added?: boolean
}) {
  const {copy,locale}=useTradeVisualCopy()

  const p = props.player
  const logo = p.teamLogoUrl ?? teamLogoUrl(p.team, props.sport)
  return (
    <button
      type="button"
      className="af-tc-row af-tc-row--button af-tc-row--player"
      onClick={props.onAdd}
      disabled={props.added}
      data-added={props.added ? 'true' : undefined}
      aria-label={copy(props.added ? `${p.name} is already in this trade` : `Add ${p.name}`)}
    >
      {/*
        A headshot is optional and often absent. Without one the circle carries the POSITION in its
        colour rather than the first letter of the name: "B" said nothing a manager could use, and
        a grey letter beside every row read as unfinished. Row height is identical either way.
      */}
      <span className="af-tc-headshot" aria-hidden="true" data-pos={p.position ? positionTone(p.position) : undefined}>
        {p.imageUrl ? (
          <FallbackImg
            src={p.imageUrl}
            alt={copy("")}
            loading="lazy"
            fallback={<span className="af-tc-headshot-fallback">{copy(positionGlyph(p.position, p.name))}</span>}
          />
        ) : (
          <span className="af-tc-headshot-fallback">{copy(positionGlyph(p.position, p.name))}</span>
        )}
      </span>

      <span className="af-tc-row-body">
        <span className="af-tc-row-name">
          {p.name}
          {p.injuryStatus ? (
            <span className="af-tc-injury" title={copy(p.injuryStatus)}>
              {copy(p.injuryStatus)}
            </span>
          ) : null}
        </span>
        <span className="af-tc-row-sub">
          {p.position ? <span className="af-tc-pos" data-pos={positionTone(p.position)}>{copy(p.position)}</span> : null}
          {/*
            ⚠ `af-tc-row-team`, NOT `af-tc-team` — the latter is the TEAM CARD in TradeCenter.
            Carrying it here inherited `flex-direction: column`, 14px of padding and a border from
            a component this chip has nothing to do with, stacking the logo above the abbreviation
            and making every roster row ~130px tall against an intended ~48px. The DOM was correct
            and the tests passed throughout: a textContent assertion cannot see a layout.
          */}
          {p.team ? (
            <span className="af-tc-row-team">
              {logo ? <FallbackImg src={logo} alt={copy("")} loading="lazy" fallback={null} /> : null}
              {copy(p.team)}
            </span>
          ) : null}
          {/*
            ⚠ ONLY WHEN KNOWN. A null bye means "we do not know"; rendering it as a week — or as
            0 — states a fact a manager could plan around and be wrong.
          */}
          {p.byeWeek != null ? <span className="af-tc-bye">{copy("BYE ")}{copy(p.byeWeek)}</span> : null}
          {/* AllFantasy's own projection for this week, under this league's scoring. */}
          {p.afProjection != null ? (
            <span className="af-tc-af" title={copy("AllFantasy projection this week, under this league's scoring")}>{copy(" AF ")}{copy(p.afProjection.toFixed(1))}
            </span>
          ) : null}
          {props.added ? <span className="af-tc-tag">{copy("In this trade")}</span> : null}
        </span>
        {p.seasonStatsSummary?.length ? <span className="af-tc-row-sub">{p.seasonStatsSummary.join(' · ')}</span> : null}
      </span>

      <StockMark stock={p.stock} delta={p.stockDelta} basis={p.stockBasis} form={p.stockForm} />
      {/* Unpriced shows an em dash, and says why. The picker must never imply zero. */}
      {p.value == null ? (
        <UnpricedValue reason={p.unpricedReason} />
      ) : (
        <span className="af-tc-row-value">{copy(p.value.toLocaleString(locale))}</span>
      )}
    </button>
  )
}

/**
 * Team logo from the abbreviation. Null for an unknown team or sport, which is why the
 * abbreviation is rendered BESIDE the logo rather than replaced by it.
 */
function teamLogoUrl(team: string | null, sport?: string | null): string | null {
  /*
   * ⚠ THIS SAID "NULL FOR AN UNKNOWN TEAM" AND CALLED A RESOLVER THAT GUESSES: it built an ESPN
   * path for any abbreviation, so a free agent ("FA") got a 404 and a broken image. The core
   * helper returns a crest only for a club the registry actually knows.
   */
  return knownTeamLogoUrl(sport ?? 'NFL', team)
}


export function TradeAssetPicker(props: {
  onPick: (asset: PickedAsset) => void
  onClose: () => void
  /** Restricts search when the league is single-sport. */
  sport?: string | null
  /** Uses the same league chart as the roster and analyzer. */
  leagueId?: string | null
  /**
   * The picks actually held by the roster this side is sending from, when we
   * know whose roster it is. Empty means we do not know — which is a different
   * thing from "they hold none", and the copy below keeps them apart.
   */
  rosterPicks?: RosterPick[]
  pickPreviewBook?: TradePickPreviewBook | null
  /** Whose picks these are, for the label. */
  rosterLabel?: string | null
  /** True once a counterparty is chosen, so "we do not know" can be said precisely. */
  rosterKnown?: boolean
  /**
   * `traded_only` when the league's rookie-draft size is unknown, so the list above holds only
   * picks that changed hands. Said on screen: a short list must not read as "they hold no picks".
   */
  pickCoverage?: PickCoverage
  /**
   * Which picks the league may trade. In a redraft league (`redraft_current_draft`) only this
   * season's draft trades: the hand-entry year is pinned to that season and the reason is shown.
   */
  pickPolicy?: TradePickPolicy | null
  /**
   * League size, used only to price a hand-typed pick.
   *
   * ⚠ ABSENT IS FINE: `pickValueByOverall` falls back to its reference league size, so a
   * missing count costs precision, never the price. Refusing to price without it would
   * reproduce the exact blank this field exists to remove.
   */
  teamCount?: number | null
  /**
   * The players on the roster this side sends from.
   *
   * 🛑 THE REASON THIS PICKER STOPPED BEING A SEARCH BOX. Every field it needs was already fetched
   * by `/api/leagues/[id]/trades/rosters` and discarded on the wire, so the only way to name a
   * player was to type him. Passing the roster in makes the common case — offering someone you
   * already own — a click.
   *
   * ⚠ EMPTY IS NOT "NO PLAYERS". It also means the roster has not loaded or is not known yet, and
   * the copy below keeps those apart rather than telling a manager their team is empty.
   */
  rosterPlayers?: RosterPlayer[]
  /**
   * FAAB left to spend, from the roster row.
   *
   * ⚠ NULL MEANS THE LEAGUE TRACKS NO BUDGET — not $0 available. Offering a $0 input for a league
   * with no FAAB invites a bid that cannot be made, so the two render differently.
   */
  faabAvailable?: number | null
  /** Manager identity for the header, so it is obvious whose assets these are. */
  managerName?: string | null
  managerAvatarUrl?: string | null
  managerRecord?: { wins: number; losses: number; ties: number } | null
}) {
  const {copy,locale}=useTradeVisualCopy()

  const [tab, setTab] = useState<'player' | 'pick' | 'faab'>('player')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<SearchRow[]>([])
  const [searching, setSearching] = useState(false)

  const currentDraftOnly = props.pickPolicy?.futurePicksAllowed === false
  const pinnedPickYear = currentDraftOnly ? props.pickPolicy?.season ?? new Date().getFullYear() : null
  const [pickYear, setPickYear] = useState(pinnedPickYear ?? new Date().getFullYear() + 1)
  const effectivePickYear = pinnedPickYear ?? pickYear
  const [pickRound, setPickRound] = useState(1)
  const [faab, setFaab] = useState(10)

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchVersion = useRef(0)

  const roster = props.rosterPlayers ?? []

  /**
   * Local filter over the roster.
   *
   * ⚠ SUBSTRING ACROSS NAME, POSITION AND TEAM, not name alone. A manager types "WR" or "GB" as
   * readily as a surname, and a filter that only matched names would silently return nothing for
   * either — indistinguishable from "you have no receivers".
   */
  const filteredRoster = (() => {
    const q = query.trim().toLowerCase()
    if (!q) return roster
    return roster.filter((p) =>
      [p.name, p.position, p.team].some((f) => f?.toLowerCase().includes(q)),
    )
  })()

  const rosterHeading = props.managerName ? `${props.managerName} — roster` : 'On this roster'

  /**
   * The FAAB amount actually offered, clamped to the balance.
   *
   * 🛑 DERIVED, NOT JUST CLAMPED ON CHANGE — and a test caught the difference. `faab` initialises
   * to 10, so a manager with $0 available saw a $10 field and an enabled button without touching
   * anything: an onChange clamp never runs if nothing changes. Clamping at the point of USE means
   * the displayed value, the disabled state and the submitted amount cannot disagree.
   */
  const effectiveFaab = props.faabAvailable != null ? Math.min(faab, props.faabAvailable) : faab

  const search = useCallback(
    async (q: string) => {
      const version = ++searchVersion.current
      if (q.trim().length < MIN_QUERY) {
        setRows([])
        setSearching(false)
        return
      }
      setSearching(true)
      try {
        const sport = props.sport ? props.sport.toUpperCase() : 'ALL'
        const r = await fetch(
          `/api/trade-value/player-search?q=${encodeURIComponent(q)}&sport=${encodeURIComponent(sport)}${props.leagueId ? `&leagueId=${encodeURIComponent(props.leagueId)}` : ''}`,
        )
        const j = (await r.json().catch(() => [])) as SearchRow[]
        if (version === searchVersion.current) setRows(Array.isArray(j) ? j : [])
      } catch {
        /* A failed search shows nothing rather than a stale list. */
        if (version === searchVersion.current) setRows([])
      } finally {
        if (version === searchVersion.current) setSearching(false)
      }
    },
    [props.sport, props.leagueId],
  )

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    setRows([])
    timer.current = setTimeout(() => void search(query), DEBOUNCE_MS)
    return () => {
      if (timer.current) clearTimeout(timer.current)
      searchVersion.current++
    }
  }, [query, search])

  return (
    <div className="af-tc-picker">
      <div className="af-tc-picker-tabs">
        {(['player', 'pick', 'faab'] as const).map((t) => (
          <button
            key={t}
            type="button"
            className="af-tc-picker-tab"
            data-on={tab === t}
            onClick={() => setTab(t)}
          >
            {copy(t === 'faab' ? 'FAAB' : t === 'pick' ? 'Pick' : 'Player')}
          </button>
        ))}
        <span className="af-tc-spacer" />
        <button type="button" className="af-tc-remove" onClick={props.onClose} aria-label={copy("Close")}>{copy(" × ")}</button>
      </div>

      {/*
        ── WHOSE ASSETS THESE ARE ───────────────────────────────────────────────────────────────
        Both columns open an identical-looking picker, and picking from the wrong one offers an
        asset the manager does not hold — which the engine refuses only at send. Naming the manager
        here makes that mistake visible before it is made.

        ⚠ A 0-0-0 RECORD IS RENDERED, NOT HIDDEN. Pre-season every team genuinely is 0-0-0, and
        suppressing it would read as "no record available" in the month this gets most use.
      */}
      {props.managerName || props.managerRecord ? (
        <div className="af-tc-picker-manager">
          <span className="af-tc-manager-avatar" aria-hidden="true">
            {props.managerAvatarUrl ? (
              <FallbackImg
                src={props.managerAvatarUrl}
                alt={copy("")}
                loading="lazy"
                fallback={<span className="af-tc-headshot-fallback">{copy((props.managerName ?? '?').slice(0, 1))}</span>}
              />
            ) : (
              <span className="af-tc-headshot-fallback">
                {copy((props.managerName ?? '?').slice(0, 1))}
              </span>
            )}
          </span>
          <span className="af-tc-manager-body">
            <span className="af-tc-manager-name">{copy(props.managerName ?? 'This manager')}</span>
            {props.managerRecord ? (
              <span className="af-tc-row-sub">
                {copy(props.managerRecord.wins)}{copy("-")}{copy(props.managerRecord.losses)}
                {copy(props.managerRecord.ties > 0 ? `-${props.managerRecord.ties}` : '')}
              </span>
            ) : null}
          </span>
        </div>
      ) : null}

      {tab === 'player' ? (
        <>
          <input
            className="af-tc-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={copy(roster.length > 0 ? 'Filter this roster, or search anyone…' : 'Search a player…')}
            autoFocus
          />

          {/*
            ── THE ROSTER, WHICH IS THE COMMON CASE ─────────────────────────────────────────────
            Offering someone you already own is what a manager does most of the time, so it comes
            first and needs no typing. The filter is LOCAL — instant, and it cannot hide a player
            because a remote search was slow or failed.
          */}
          {roster.length > 0 ? (
            <>
              <span className="af-label">
                {copy(rosterHeading)}
                {copy(filteredRoster.length === roster.length
                  ? ` · ${roster.length}`
                  : ` · ${filteredRoster.length} of ${roster.length}`)}
              </span>
              {filteredRoster.length === 0 ? (
                <p className="af-tc-row-sub">{copy("Nobody on this roster matches that.")}</p>
              ) : null}
              <GroupedRosterRows players={filteredRoster} render={(p) => (
                <RosterPlayerRow
                  key={p.id}
                  player={p}
                  sport={props.sport}
                  onAdd={() => props.onPick(rosterPlayerAsset(p, props.sport))}
                />
              )} />
            </>
          ) : props.rosterKnown ? (
            <p className="af-tc-row-sub">{copy(" No players are listed on this roster yet. You can still search for anyone below. ")}</p>
          ) : null}

          {/*
            Search stays, as the way to reach a player NOT on this roster — valuing a waiver add,
            or a hypothetical. Labelled so it reads as a second section rather than competing with
            the list above.
          */}
          {roster.length > 0 && query.trim().length >= MIN_QUERY ? (
            <span className="af-label">{copy("Anyone else")}</span>
          ) : null}
          {searching ? <p className="af-tc-row-sub">{copy("Searching…")}</p> : null}
          {!searching && query.trim().length >= MIN_QUERY && rows.length === 0 ? (
            <p className="af-tc-row-sub">{copy(" Nobody matched that. Search covers players our value feed knows — a defender or kicker may not appear even though he is rosterable. ")}</p>
          ) : null}
          {rows.map((r) => (
            <button
              key={`${r.name}-${r.playerId ?? r.team}`}
              type="button"
              className="af-tc-row af-tc-row--button"
              onClick={() =>
                props.onPick({
                  kind: 'player',
                  playerId: r.playerId,
                  providerIdentity: r.providerIdentity,
                  name: r.name,
                  position: r.position,
                  team: r.team,
                  value: r.value,
                  imageUrl: r.headshotUrl ?? null,
                  teamLogoUrl: r.teamLogoUrl,
                  seasonStatsSummary: r.seasonStatsSummary,
                  stock: r.stock ?? null,
                  stockDelta: r.stockDelta ?? null,
                  sportHint: r.sport,
                  unpricedReason: r.unpricedReason ?? null,
                })
              }
            >
              {r.headshotUrl ? (
                <span className="af-tc-headshot" aria-hidden="true">
                  <FallbackImg
                    src={r.headshotUrl}
                    alt={copy("")}
                    loading="lazy"
                    fallback={<span className="af-tc-headshot-fallback">{copy(r.name.slice(0, 1))}</span>}
                  />
                </span>
              ) : null}
              <span className="af-tc-row-body">
                <span className="af-tc-row-name">{r.name}</span>
                <span className="af-tc-row-sub">
                  {r.position ? <span>{copy(r.position)}</span> : null}
                  {r.team ? (
                    <span className="af-tc-row-team">
                      {r.teamLogoUrl ? <FallbackImg src={r.teamLogoUrl} alt="" fallback={null} /> : null}
                      {r.team}
                    </span>
                  ) : null}
                </span>
                {r.seasonStatsSummary?.length ? <span className="af-tc-row-sub">{r.seasonStatsSummary.join(' · ')}</span> : null}
              </span>
              <StockMark stock={r.stock} delta={r.stockDelta} basis={r.stockBasis} form={r.stockForm} />
              {/* Unpriced shows an em dash here too — the picker must not imply zero. */}
              {r.value == null ? (
                <UnpricedValue reason={r.unpricedReason} />
              ) : (
                <span className="af-tc-row-value">{copy(r.value.toLocaleString(locale))}</span>
              )}
            </button>
          ))}
        </>
      ) : null}

      {tab === 'pick' ? (
        <div className="af-tc-picker-fields">
          {/*
            ⚠ REAL PICKS FIRST, WHEN THERE ARE ANY. A pick chosen from the roster
            carries the id the trade engine matches on, so it can be both priced
            AND proposed. Everything below it is analysis-only, and says so.
          */}
          {(props.rosterPicks ?? []).length > 0 ? (
            <>
              <span className="af-label">
                {/* The builder passes 'Your' for the viewer's own side: "Your's picks" is not English. */}
                {copy(props.rosterLabel === 'Your'
                  ? 'Your picks'
                  : props.rosterLabel
                    ? `${props.rosterLabel}'s picks`
                    : 'Picks on this roster')}
              </span>
              {(props.rosterPicks ?? []).map((p) => {
                const asset = rosterPickAsset(p, props.leagueId, props.pickPreviewBook)
                const value = asset.value
                const reason = asset.unpricedReason ?? null
                return (
                <button
                  key={p.pickId}
                  type="button"
                  className="af-tc-row af-tc-row--button"
                  onClick={() => props.onPick(asset)}
                >
                  <span className="af-tc-row-body">
                    <span className="af-tc-row-name">{p.label}</span>
                    <span className="af-tc-row-sub">
                      {copy(p.proposable === false ? 'On the roster' : 'On the roster — can be proposed')}
                    </span>
                  </span>
                  {/*
                    A pick is priced in the SAME cell and the same units as a player, because the
                    two are summed into one total. Rendering it anywhere else would invite the
                    reading that picks are a separate currency.
                  */}
                  {value == null ? (
                    <UnpricedValue reason={reason} />
                  ) : (
                    <span className="af-tc-row-value">{copy(value.toLocaleString(locale))}</span>
                  )}
                </button>
                )
              })}
            </>
          ) : props.rosterKnown && currentDraftOnly && props.pickPolicy?.draftClosedReason ? (
            <p className="af-tc-row-sub">{copy(props.pickPolicy.draftClosedReason)}</p>
          ) : props.rosterKnown && currentDraftOnly ? (
            <p className="af-tc-row-sub">{copy('This team holds no unmade picks in this season’s draft.')}</p>
          ) : props.rosterKnown ? (
            <p className="af-tc-row-sub">
              {copy(props.pickCoverage === 'complete'
                ? 'This team holds no picks in the next three drafts.'
                : props.pickCoverage === 'traded_only'
                  ? 'No traded picks are on file for this team.'
                  : 'No picks with an id on this roster. A pick can still be added below for the verdict, but it cannot be sent as part of an offer.')}
            </p>
          ) : null}
          {props.rosterKnown && props.pickCoverage === 'traded_only' ? (
            <p className="af-tc-row-sub">{copy(" Only picks that have changed hands are listed: we could not tell how many rounds this league's rookie draft has, so a team's own picks are not shown. ")}</p>
          ) : null}

          {/*
            A redraft league trades this season's draft only. Future picks are not listed above, and the
            hand-entry year is pinned, with the reason said rather than a year silently refused on send.
          */}
          {currentDraftOnly && props.pickPolicy?.futurePicksReason ? (
            <p className="af-tc-row-sub" data-testid="trade-picker-future-picks-reason">{copy(props.pickPolicy.futurePicksReason)}</p>
          ) : null}
          <span className="af-label">{copy("Add a pick by hand")}</span>
          <label className="af-tc-field">
            <span className="af-label">{copy("Year")}</span>
            <input
              className="af-tc-input"
              type="number"
              value={effectivePickYear}
              min={pinnedPickYear ?? new Date().getFullYear()}
              max={pinnedPickYear ?? new Date().getFullYear() + 5}
              disabled={pinnedPickYear != null}
              title={pinnedPickYear != null ? props.pickPolicy?.futurePicksReason ?? undefined : undefined}
              onChange={(e) => setPickYear(Number(e.target.value))}
            />
          </label>
          <label className="af-tc-field">
            <span className="af-label">{copy("Round")}</span>
            <input
              className="af-tc-input"
              type="number"
              value={pickRound}
              min={1}
              max={10}
              onChange={(e) => setPickRound(Number(e.target.value))}
            />
          </label>
          <button
            type="button"
            className="af-btn"
            onClick={() =>
              props.onPick({
                kind: 'pick',
                year: effectivePickYear,
                round: pickRound,
                label: `${effectivePickYear} round ${pickRound}`,
                /*
                 * 🛑 THIS WAS null AND THE REASONING FOR IT WAS WRONG. The old comment said a
                 * hand-typed pick "has no round we can trust" — but the round comes from a
                 * number input the manager fills in themselves, so it is the one thing we DO
                 * know. Leaving it unpriced put an em dash on the screen and an asterisk on the
                 * total, on the most common way to add a pick.
                 *
                 * ⚠ STILL NOT PROPOSABLE, and that is a different question from priced. Without
                 * a pickId the engine has nothing to point an offer at; the copy below already
                 * says so and is unchanged.
                 */
                value: props.leagueId ? readPickPreviewValue({
                  leagueId: props.leagueId, book: props.pickPreviewBook, year: effectivePickYear, round: pickRound,
                }) : pickValueByOverall({
                  round: pickRound,
                  teams: props.teamCount ?? null,
                  firstRoundValue: FIRST_ROUND_IN_MARKET_UNITS,
                }),
              })
            }
          >{copy(" Add pick ")}</button>
          {/*
            ⚠ NO SLOT FIELD ON PURPOSE. A pick's slot is projected from the
            sending team's record — see pickOutlook.ts — and asking a manager to
            guess it would override a computed answer with a hunch.
          */}
          <p className="af-tc-row-sub">{copy(" Future picks use the league's current round value until an actual slot is known. You can analyze a manually entered pick; proposals require a pick listed on the roster. ")}</p>
        </div>
      ) : null}

      {tab === 'faab' ? (
        <div className="af-tc-picker-fields">
          {/*
            ── WHAT IS ACTUALLY AVAILABLE ───────────────────────────────────────────────────────
            ⚠ NULL AND ZERO ARE DIFFERENT AND MUST READ DIFFERENTLY. Null means this league tracks
            no FAAB budget at all; zero means the manager has spent it. Showing "$0 available" for
            a league with no budget invites an offer that cannot be made, and hiding the control
            for a manager who is genuinely at zero hides a true fact.
          */}
          {props.faabAvailable == null ? (
            <p className="af-tc-row-sub">{copy(" This league does not track a FAAB budget, so there is no balance to offer from. You can still enter an amount if you are pricing a hypothetical. ")}</p>
          ) : (
            <p className="af-tc-row-sub">
              <strong>{copy("$")}{copy(props.faabAvailable.toLocaleString(locale))}</strong>{copy(" available ")}{copy(props.managerName ? ` to ${props.managerName}` : '')}
              {copy(props.faabAvailable === 0 ? ' — nothing left to offer.' : '')}
            </p>
          )}

          <label className="af-tc-field">
            <span className="af-label">{copy("Amount")}</span>
            <input
              className="af-tc-input"
              type="number"
              inputMode="numeric"
              value={effectiveFaab}
              min={0}
              /*
               * Capped at the balance when there IS one, so the field cannot express an offer the
               * league would refuse. Uncapped when the balance is unknown — a cap of 0 there would
               * be a guess presented as a rule.
               */
              {...(props.faabAvailable != null ? { max: props.faabAvailable } : {})}
              onChange={(e) => {
                /*
                 * Numbers only, and clamped on the way in rather than on submit. `Number('')` is 0
                 * and `Number('abc')` is NaN — both would otherwise reach the engine as an amount.
                 */
                const raw = Number(e.target.value)
                if (!Number.isFinite(raw)) return
                const floored = Math.max(0, Math.floor(raw))
                setFaab(props.faabAvailable != null ? Math.min(floored, props.faabAvailable) : floored)
              }}
            />
          </label>
          <button
            type="button"
            className="af-btn"
            /* Nothing to offer is not a trade — the control says so rather than sending a zero. */
            disabled={effectiveFaab <= 0}
            onClick={() => props.onPick({ kind: 'faab', amount: effectiveFaab })}
          >
            {copy(effectiveFaab > 0 ? `Add $${effectiveFaab.toLocaleString(locale)} FAAB` : 'Enter an amount')}
          </button>
        </div>
      ) : null}

      {/*
        ⚠ THE FORMAT-SPECIFIC CLASSES ARE NAMED, NOT OFFERED. Idols, weapons and
        serums are real assets in Survivor and Zombie leagues and they appear in
        the legend — but `TradeConsoleAnalyzeInput` accepts player, pick and faab
        only. A control that built one would produce an asset the engine rejects.
      */}
      <p className="af-tc-row-sub">{copy(" Idols, weapons and serums are tradeable in Survivor and Zombie leagues but cannot be added here yet — the analyzer accepts players, picks and FAAB. ")}</p>
    </div>
  )
}
