'use client'

import { useCallback, useMemo, useState } from 'react'
import { TradeOfferReviewPanel } from '@/components/core-app/screens/TradeOfferReviewPanel'
import { draftAfterChange, type DraftChange } from '@/lib/league-trade-engine/draftCounterEdit'
import { TradeDropsPicker } from '@/components/trades/TradeDropsPicker'
import { readTradeDropsNeeded, type TradeDropsNeeded } from '@/lib/league-trade-engine/tradeDropsClient'
import { rosterPlayerAsset, type PickedAsset } from '@/components/core-app/screens/TradeAssetPicker'
import { counterIdeaToPickedAssets } from '@/components/core-app/screens/TradePartnerSuggestions'
import type { LeagueRoster, RosterPlayer } from '@/components/core-app/screens/useLeagueRosters'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { PickTermsEditor, usePickTermsView, type OfferPick } from '@/components/core-app/PickTermsEditor'
import { parseFuturePickRef, type PickTerms } from '@/lib/league-trade-engine/pickTerms'

/**
 * Phase 4 — send the deal on the board as a real proposal.
 *
 * This is the first write in the Trade Center, and it is deliberately the
 * smallest honest one.
 *
 * ⚠ IT CANNOT GO TO SLEEPER, AND THAT IS NOT A GAP WE CAN CLOSE. Sleeper's
 * public API has no write endpoint at all — reading pending offers works,
 * creating one does not exist. So "propose" here writes an ALLFANTASY-native
 * proposal, and it only reaches someone who has an AllFantasy account holding
 * that roster. On an imported league nobody does, and the panel says so rather
 * than writing a row into a table the counterparty will never open.
 *
 * ⚠ THE BOARD AND THE PROPOSABLE DEAL ARE DIFFERENT SETS. The builder searches
 * a market feed; the trade engine validates against actual rosters — a player
 * must be ON the sending roster by id, a pick must be owned by pick id. So the
 * panel reconciles the two and refuses to send a PARTIAL deal. Sending the
 * subset that happened to map would propose a trade nobody built.
 *
 * ⚠ NO OPTIMISTIC SUCCESS. The button reports what the server said, including
 * the server's own refusal text. A write that silently fails is worse than a
 * button that is not there.
 *
 * ⚠ NO NEW API ROUTE. Posts to `/api/leagues/<id>/trades`, already live behind
 * the `[section]` dispatcher. The rosters it reasons about are fetched once by
 * the screen and passed in, because the picker and the counterparty selector
 * need the same answer.
 */

/** One asset in the shape `TradeAssetInput` accepts. */
type ProposalAsset = {
  itemType: 'player' | 'faab' | 'rookie_pick' | 'future_pick'
  itemReference?: string | null
  fromRosterId: string
  toRosterId: string
  faabAmount?: number
  /** Conditional and protected picks (lib/league-trade-engine/pickTerms.ts) ride here as `pickTerms`. */
  metadata?: Record<string, unknown>
}

/**
 * Loose enough to survive punctuation and a suffix, strict enough that two
 * different players do not collide.
 */
export function normalizeName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/[-]/g, ' ')
    .replace(/\s+(jr|sr|ii|iii|iv|v)$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function proposalBlockCopy(message: string, language: string): string {
  if (language !== 'es') return message
  const pickPlatform = message.match(/^(.+) — this league trades its picks on its own platform, not here$/)
  if (pickPlatform) return `${pickPlatform[1]} — esta liga intercambia sus selecciones en su propia plataforma.`
  const typedPick = message.match(/^(.+) — typed by hand, so the league has no pick to match it to$/)
  if (typedPick) return `${typedPick[1]} — se escribió manualmente y no coincide con ninguna selección registrada.`
  const ambiguous = message.match(/^(.+) — more than one player by that name on (your|their) roster$/)
  if (ambiguous) return `${ambiguous[1]} — hay más de un jugador con ese nombre en ${ambiguous[2] === 'your' ? 'tu plantilla' : 'la plantilla rival'}.`
  const absent = message.match(/^(.+) — not on (your|their) roster$/)
  if (absent) return `${absent[1]} — no está en ${absent[2] === 'your' ? 'tu plantilla' : 'la plantilla rival'}.`
  return message
}

/**
 * Turn the board into a proposal, and name everything that cannot go.
 *
 * ⚠ AN AMBIGUOUS NAME IS A REFUSAL, NOT A GUESS. Two players on one roster can
 * share a name, and picking the first would send away a player the manager
 * never chose. Losing the wrong asset is not recoverable by undo.
 */
export function reconcileProposal(args: {
  give: PickedAsset[]
  get: PickedAsset[]
  myRosterId: string
  theirRosterId: string
  myPlayers: RosterPlayer[]
  theirPlayers: RosterPlayer[]
}): { assets: ProposalAsset[]; blocked: string[] } {
  const assets: ProposalAsset[] = []
  const blocked: string[] = []

  const match = (players: RosterPlayer[], name: string): RosterPlayer | 'ambiguous' | null => {
    const target = normalizeName(name)
    const hits = players.filter((p) => normalizeName(p.name) === target)
    if (hits.length === 1) return hits[0]!
    if (hits.length > 1) return 'ambiguous'
    return null
  }

  const walk = (
    side: PickedAsset[],
    fromRosterId: string,
    toRosterId: string,
    fromPlayers: RosterPlayer[],
    whose: string,
  ) => {
    for (const a of side) {
      if (a.kind === 'faab') {
        assets.push({ itemType: 'faab', fromRosterId, toRosterId, faabAmount: a.amount })
        continue
      }
      if (a.kind === 'pick') {
        /*
         * A pick picked off a roster carries the id the engine matches on. A
         * hand-typed year and round does not, and no reference can be invented
         * for it — the league only recognises a pick it already holds.
         */
        if (a.pickId) {
          assets.push({
            itemType: a.itemType ?? 'rookie_pick',
            itemReference: a.pickId,
            fromRosterId,
            toRosterId,
          })
        } else if (a.proposable === false) {
          // Listed from an imported league's pick table: real, but traded on the league's own platform.
          blocked.push(`${a.label} — this league trades its picks on its own platform, not here`)
        } else {
          blocked.push(`${a.label} — typed by hand, so the league has no pick to match it to`)
        }
        continue
      }
      const hit = match(fromPlayers, a.name)
      if (hit === 'ambiguous') {
        blocked.push(`${a.name} — more than one player by that name on ${whose} roster`)
        continue
      }
      if (!hit) {
        blocked.push(`${a.name} — not on ${whose} roster`)
        continue
      }
      assets.push({ itemType: 'player', itemReference: hit.id, fromRosterId, toRosterId })
    }
  }

  walk(args.give, args.myRosterId, args.theirRosterId, args.myPlayers, 'your')
  walk(args.get, args.theirRosterId, args.myRosterId, args.theirPlayers, 'their')

  return { assets, blocked }
}

export function TradeProposePanel(props: {
  leagueId: string | null
  /** Leaves the viewer's roster. */
  give: PickedAsset[]
  /** Arrives on the viewer's roster. */
  get: PickedAsset[]
  /** Fetched once by the screen — null until it has loaded. */
  rosters: LeagueRoster[] | null
  viewerRosterId: string | null
  /** The counterparty chosen in the builder. One selection, one meaning. */
  partnerRosterId: string | null
  onChoosePartner: (rosterId: string) => void
  onDraftEdit?: (side: 'give' | 'get', assets: PickedAsset[]) => void
  sport?: string | null
  /**
   * When set, sending posts a COUNTER to this trade instead of creating a fresh
   * one — `/trades/<id>/counter` rather than `/trades`.
   *
   * ⚠ A COUNTER IS A WHOLE NEW DEAL, NOT A VERDICT ON THE OLD ONE. The route takes
   * the same body as a proposal; the parent id is what makes the engine flip the
   * offer being answered to 'countered' and chain the two together. So everything
   * below — reconciliation, the partial-deal refusal, the blocked list — applies
   * unchanged, and the only difference is the URL and what the button says.
   */
  counteringTradeId?: string | null
  /** Label of the offer being answered, for the line above the button. */
  counteringLabel?: string | null
  onCancelCounter?: () => void
  /** Fired after the league accepts the write, so the screen can refetch what changed. */
  onSent?: () => void
}) {
  const language = useOptionalLanguage().language
  const copy = useCallback((value: string) => coreUiCopy(value, language), [language])
  const { leagueId, give, get, counteringTradeId = null, onSent } = props

  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null)
  const [dropsNeeded, setDropsNeeded] = useState<TradeDropsNeeded | null>(null)
  const [offerMessage, setOfferMessage] = useState('')
  const [pickTerms, setPickTerms] = useState<Record<string, PickTerms | undefined>>({})
  const pickTermsView = usePickTermsView(leagueId)

  const hasDeal = give.length + get.length > 0
  const unpriced = [...give, ...get].filter((asset) => asset.kind !== 'faab' && asset.value == null)
  const playersOut = give.filter((asset) => asset.kind === 'player')
  const playersIn = get.filter((asset) => asset.kind === 'player')

  const rosters = props.rosters ?? []
  const myRosterId = props.viewerRosterId
  const mine = rosters.find((r) => r.rosterId === myRosterId) ?? null
  const partners = rosters.filter((r) => r.rosterId !== myRosterId)
  const reachable = partners.filter((r) => r.canReceiveProposal)
  const partner = partners.find((r) => r.rosterId === props.partnerRosterId) ?? null

  const reconciled = useMemo(() => {
    if (!mine || !partner) return null
    return reconcileProposal({
      give,
      get,
      myRosterId: mine.rosterId,
      theirRosterId: partner.rosterId,
      myPlayers: mine.players,
      theirPlayers: partner.players,
    })
  }, [mine, partner, give, get])

  /** This league's future picks in the deal, which may carry terms. */
  const offerPicks = useMemo<OfferPick[]>(() => {
    const labels = new Map([...give, ...get].flatMap((a) => (a.kind === 'pick' && a.pickId ? [[a.pickId, a.label] as const] : [])))
    return (reconciled?.assets ?? []).flatMap((a) => {
      const ref = String(a.itemReference ?? '')
      const p = parseFuturePickRef(ref)
      return p ? [{ pickId: ref, label: labels.get(ref) ?? `${p.season} round ${p.round}`, round: p.round, originalRosterId: p.originalRosterId }] : []
    })
  }, [reconciled, give, get])

  const offerAssets = useMemo(() => reconciled?.assets.map((a) => {
    const terms = a.itemReference ? pickTerms[a.itemReference] : undefined
    return terms ? { ...a, metadata: { ...(a.metadata ?? {}), pickTerms: terms } } : a
  }) ?? [], [reconciled, pickTerms])

  function applyCounter(change: DraftChange) {
    if (sending || outcome?.ok || dropsNeeded || !props.onDraftEdit || !mine ||
      !partner?.canReceiveProposal || !reconciled || reconciled.blocked.length) return false
    const sentBy = (roster: LeagueRoster) => reconciled.assets.filter((a) => a.fromRosterId === roster.rosterId)
    const sends = (roster: LeagueRoster) => {
      const ids = (pick: boolean) => sentBy(roster).flatMap((a) => (a.itemReference && a.itemType.endsWith('_pick') === pick ? [a.itemReference] : []))
      return { roster, now: { players: ids(false), picks: ids(true), faab: sentBy(roster).find((a) => a.itemType === 'faab')?.faabAmount ?? 0 } }
    }
    const edit = draftAfterChange(change, sends(mine), sends(partner))
    if (!edit) return false
    const giving = edit.side === 'give'
    const from = giving ? mine : partner
    const sent = sentBy(from)
    const drafted = giving ? give : get
    if (drafted.length !== sent.length) return false
    // What stays keeps its own row on the board. Only what is new is read from the roster.
    const wanted = [...edit.next.players, ...edit.next.picks]
    const stays = drafted.filter((_, i) => sent[i]!.itemReference != null && wanted.includes(sent[i]!.itemReference!))
    const others = change[edit.side].filter((a) => a.kind !== 'player' && (a.kind === 'faab' || !sent.some((s) => s.itemReference === a.id)))
    const added = counterIdeaToPickedAssets({ give: others, get: [] }, from, null)
    if (added.dropped.length) return false
    const draft = [...stays,
      ...from.players.filter((p) => edit.next.players.includes(p.id) && !sent.some((s) => s.itemReference === p.id)).map((p) => rosterPlayerAsset(p, props.sport)),
      ...added.give]
    // The board also accepts name-only market rows. Reject ambiguous or remapped identities.
    const checked = reconcileProposal({ give: giving ? draft : give, get: giving ? get : draft,
      myRosterId: mine.rosterId, theirRosterId: partner.rosterId, myPlayers: mine.players, theirPlayers: partner.players })
    const ids = checked.assets.flatMap((a) => (a.fromRosterId === from.rosterId && a.itemReference ? [a.itemReference] : []))
    if (checked.blocked.length || ids.length !== wanted.length || wanted.some((id) => !ids.includes(id))) return false
    setOutcome(null)
    props.onDraftEdit(edit.side, draft)
    return true
  }

  const propose = useCallback(async (proposerDrops?: string[]) => {
    if (!leagueId || !mine || !partner || !reconciled || reconciled.blocked.length > 0) return
    setSending(true)
    setOutcome(null)
    try {
      /*
       * The counter route is the same contract with a parent attached. Building the
       * URL here rather than branching the whole call keeps one reconciliation, one
       * refusal path, and one place that reads the server's error text.
       */
      const url = counteringTradeId
        ? `/api/leagues/${encodeURIComponent(leagueId)}/trades/${encodeURIComponent(counteringTradeId)}/counter`
        : `/api/leagues/${encodeURIComponent(leagueId)}/trades`
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposerRosterId: mine.rosterId,
          receiverRosterId: partner.rosterId,
          assets: offerAssets,
          metadata: offerMessage.trim() ? { offerMessage: offerMessage.trim() } : undefined,
          ...(proposerDrops?.length ? { proposerDrops } : {}),
        }),
      })
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      // Over the roster limit: choose who to drop, then send it again (lib/league-trade-engine/tradeDrops.ts).
      const needed = r.status === 409 ? readTradeDropsNeeded(j) : null
      if (needed) {
        setDropsNeeded(needed)
        return
      }
      setDropsNeeded(null)
      if (!r.ok || !j.ok) {
        /*
         * The engine's own message, verbatim. It says things like "Trade
         * deadline has passed" and "Player is not on the sending roster" —
         * paraphrasing those into "something went wrong" throws away the only
         * useful part of the failure.
         */
        setOutcome({ ok: false, message: j.error ?? copy('The league refused this proposal.') })
        return
      }
      setOutcome({
        ok: true,
        message: counteringTradeId
          ? `${copy('Counter sent to')} ${partner.ownerName ?? copy('them')}. ${copy('Their original offer is now closed, and yours expires in 48 hours.')}`
          : `${copy('Sent to')} ${partner.ownerName ?? copy('them')}. ${copy('It is pending until they answer, and it expires in 48 hours.')}`,
      })
      /*
       * Only after a confirmed 200. Firing this on the attempt would refetch a panel
       * that has not changed and, worse, would clear counter mode on a send the
       * league refused — leaving the manager looking at a deal they think went out.
       */
      onSent?.()
    } catch {
      setOutcome({
        ok: false,
        message: counteringTradeId
          ? copy('The counter did not reach the league.')
          : copy('The proposal did not reach the league.'),
      })
    } finally {
      setSending(false)
    }
  }, [leagueId, mine, partner, reconciled, counteringTradeId, offerMessage, offerAssets, onSent, copy])

  if (!leagueId || !hasDeal) return null

  return (
    <section className="af-tc-propose">
      <div className="af-label">{copy(counteringTradeId ? 'Send this as a counter' : 'Send this as a proposal')}</div>

      <div className="af-tc-review" aria-label={copy('Review this trade before sending')}>
        <h3>{copy('Review this deal')}</h3>
        <p><strong>{copy('Roster impact')}:</strong> {playersOut.length} {playersOut.length === 1 ? copy('player out') : copy('players out')}, {playersIn.length} {playersIn.length === 1 ? copy('player in') : copy('players in')}
          {mine && reconciled && reconciled.blocked.length === 0
            ? ` · ${mine.players.length} players now, ${mine.players.length - playersOut.length + playersIn.length} if completed`
            : ` · ${copy('Roster size estimate waits for asset validation')}`}.
        </p>
        <p><strong>{copy('Value coverage')}:</strong> {unpriced.length === 0
          ? copy('Every selected player or pick has a market value on file. Values are estimates, not a guarantee of league approval.')
          : `${unpriced.length} selected assets have no market value. Do not read a partial total as a complete grade.`}
        </p>
        <p><strong>{copy('League rules')}:</strong> {copy('The league validates asset ownership, eligibility and trade rules when you send. Review the result before treating this as a pending offer.')}</p>
      </div>

      {mine && partner?.canReceiveProposal && reconciled && !reconciled.blocked.length && (
        <TradeOfferReviewPanel leagueId={leagueId} proposerRosterId={mine.rosterId}
          receiverRosterId={partner.rosterId} partnerName={partner.ownerName}
          onApply={props.onDraftEdit && !sending && !outcome?.ok && !dropsNeeded ? applyCounter : undefined}
          assets={offerAssets} parentTradeId={counteringTradeId} />
      )}
      {counteringTradeId ? (
        /*
         * ⚠ SAYING WHICH OFFER THIS ANSWERS IS NOT DECORATION. Sending a counter
         * CLOSES the offer being answered — the engine flips it to 'countered'. A
         * manager who thinks they are building a second, independent proposal would
         * be destroying the first one without being told. The way out is next to the
         * claim, so backing out costs one click rather than a reload.
         */
        <p className="af-tc-row-sub">
          {copy('Answering')} {props.counteringLabel ?? copy('their offer')}. {copy('Sending this closes theirs.')}{' '}
          {props.onCancelCounter ? (
            <button type="button" className="af-tc-linklike" onClick={props.onCancelCounter}>
              {copy('Send as a new proposal instead.')}
            </button>
          ) : null}
        </p>
      ) : null}

      {props.rosters == null ? (
        <p className="af-tc-row-sub">{copy('Checking who can receive it…')}</p>
      ) : null}

      {/*
        ⚠ THREE REFUSALS, THREE DIFFERENT ANSWERS. "You do not hold a roster
        here", "nobody here has an account", and "this deal has an asset we
        cannot send" are not the same problem and only one of them is about the
        deal on the board.
      */}
      {props.rosters != null && !mine ? (
        <p className="af-tc-row-sub">
          {copy('A proposal has to come from a roster you hold in AllFantasy, and none here is registered to your account. On an imported league that is normal — the rosters belong to the platform, so trades are made there.')}
        </p>
      ) : null}

      {props.rosters != null && mine && reachable.length === 0 ? (
        <p className="af-tc-row-sub">
          {copy('Nobody else in this league has an AllFantasy account yet, so a proposal sent from here would sit where they cannot see it. Build the deal, then send it to them where they play.')}
        </p>
      ) : null}

      {props.rosters != null && mine && reachable.length > 0 ? (
        <>
          {/*
            ⚠ ONE COUNTERPARTY SELECTION FOR THE WHOLE SCREEN. The builder above
            already asks who this deal is with, and that same choice drives the
            verdict's counterparty layer. A second picker here could disagree
            with it, and then the deal being analysed and the deal being sent
            would be to two different managers.
          */}
          {!partner ? (
            <p className="af-tc-row-sub">
              {copy('Choose who you are trading with above, and this can go to them.')}
            </p>
          ) : !partner.canReceiveProposal ? (
            <p className="af-tc-row-sub">
              {partner.ownerName ?? copy('That manager')} {copy('is not on AllFantasy, so a proposal sent from here would sit where they cannot see it. Send it to them where they play.')}{' '}
              {reachable.length > 0 ? (
                <button
                  type="button"
                  className="af-tc-linklike"
                  onClick={() => {
                    props.onChoosePartner(reachable[0]!.rosterId)
                    setOutcome(null)
                  }}
                >
                  {reachable.length === 1
                    ? `${reachable[0]!.ownerName ?? copy('One manager')} ${copy('can receive one.')}`
                    : `${reachable.length} ${copy('managers here can receive one.')}`}
                </button>
              ) : null}
            </p>
          ) : null}

          {/*
            Managers we CAN see but cannot reach are counted rather than hidden.
            A manager who knows there are eleven other teams is owed the reason
            only three of them can be sent anything.
          */}
          {partners.length > reachable.length ? (
            <p className="af-tc-row-sub">
              {partners.length - reachable.length} {copy(partners.length - reachable.length === 1 ? 'other manager is not on AllFantasy yet, so a proposal cannot reach them.' : 'other managers are not on AllFantasy yet, so a proposal cannot reach them.')}
            </p>
          ) : null}

          {partner?.canReceiveProposal && reconciled ? (
            reconciled.blocked.length > 0 ? (
              <>
                <p className="af-tc-row-sub">
                  {copy('This deal can’t be sent as it stands:')}
                </p>
                <ul className="af-tc-list">
                  {reconciled.blocked.map((b) => (
                    <li key={b}>{proposalBlockCopy(b, language)}</li>
                  ))}
                </ul>
                <p className="af-tc-row-sub">
                  {copy('Nothing partial gets sent — a trade missing a piece is a different trade.')}
                </p>
              </>
            ) : (
              <p className="af-tc-row-sub">
                {reconciled.assets.length}{' '}
                {copy(reconciled.assets.length === 1 ? 'asset ready to send to' : 'assets ready to send to')}{' '}
                {partner.ownerName ?? copy('them')}. {copy('They answer it in AllFantasy.')}
              </p>
            )
          ) : null}

          {partner?.canReceiveProposal && pickTermsView && reconciled && reconciled.blocked.length === 0 ? (
            <PickTermsEditor
              view={pickTermsView}
              picks={offerPicks}
              value={pickTerms}
              onChange={(pickId, terms) => setPickTerms((t) => ({ ...t, [pickId]: terms }))}
            />
          ) : null}

          {partner?.canReceiveProposal ? (
            <label className="af-tc-offer-message">
              <span className="af-label">{copy('Message to')} {partner.ownerName ?? copy('the other manager')}</span>
              <textarea
                value={offerMessage}
                maxLength={500}
                rows={3}
                onChange={(event) => setOfferMessage(event.target.value)}
                placeholder={copy('Explain why this helps both teams, or invite a counter.')}
              />
              <span className="af-tc-row-sub">{offerMessage.length}/500 · {copy('You can edit this before sending.')}</span>
            </label>
          ) : null}

          {outcome ? (
            <p className={outcome.ok ? 'af-tc-row-sub' : 'af-tc-nosignal'}>{outcome.message}</p>
          ) : null}
          {dropsNeeded ? (
            <TradeDropsPicker
              needed={dropsNeeded}
              busy={sending}
              confirmLabel={copy(counteringTradeId ? 'Send counter' : 'Send offer')}
              onConfirm={(ids) => void propose(ids)}
              onCancel={() => setDropsNeeded(null)}
            />
          ) : null}

          <button
            type="button"
            className="af-btn"
            onClick={() => void propose()}
            disabled={
              sending ||
              !partner ||
              !partner.canReceiveProposal ||
              !reconciled ||
              reconciled.blocked.length > 0 ||
              reconciled.assets.length === 0 ||
              outcome?.ok === true
            }
          >
            {copy(sending
              ? 'Sending…'
              : outcome?.ok
                ? 'Sent successfully'
                : counteringTradeId
                  ? 'Send counter'
                  : 'Propose this trade')}
          </button>
        </>
      ) : null}
    </section>
  )
}
