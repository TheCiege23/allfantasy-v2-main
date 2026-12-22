import 'server-only'

import { prisma } from '@/lib/prisma'
import { getC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { collegePlayerIds } from '@/lib/c2c/campusLineup'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { readOpenAnnualC2CDraft, savedSpecialtyDraftSlot } from './openAnnualC2CDraft'
import { prospectDraftSlot } from './prospectDraftSlot'
import { combinedDraftPickValue } from './combinedC2CDraftValue'
import { getC2CPhaseConfig } from '@/lib/merged-devy-c2c/draft/C2CDraftOrchestration'
import { campusPointsToMarket } from './footballCampusTradeValue'
import type { loadSportPointsBase, SportPointsLeague } from './sportPointsContext'
import { gradeSportDynastyDeal, FULL_SEASON_GAMES, genericProspectFloor, genericProspectFloorNote, lowestEvidencedProspectValue, nbaProspectValue, pickDynastyValue, pickLabel, playerDynastyValue, priceSportDynastySides, typicalDynastyStarter, youngPlayerPool } from './sportDynastyValue'
import { meetsSampleBar, type SportPointsContext } from './sportPointsValue'
import { gradeTrade, separateStandingsTradeGrade, type TradeGradeLine, type TradeGradeView } from './tradeGrade'

const collegeId = /^espn:ncaab:(\d+)$/
const playerKey = (asset: TradeAssetInput) => asset.kind === 'player' ? asset.rosterPlayerId ?? asset.playerId ?? '' : ''
const withheld = (reason: string): TradeGradeView => ({ graded: false, reason, basis: null })

/** A real campus board shares the saved roster ids and season with the league. */
function nbaCampusProduction(ctx: SportPointsContext, held: ReadonlySet<string>) {
  const production = new Map<string, { name: string; perGame: number; dynasty: number | null }>()
  for (const id of held) {
    const raw = collegeId.exec(id)?.[1]
    const player = raw ? ctx.rosterIndex?.get(raw) : undefined
    if (!player || !meetsSampleBar(player)) continue
    const replacement = ctx.replacementByPosition.get(player.position.trim().toUpperCase())
    if (!replacement) continue
    const classYear = ctx.dynasty?.classYears?.get(player.id)
    const dynasty = classYear == null ? null : playerDynastyValue({ sport: 'NCAAB', player, collegeSeasons: 5 - classYear, replacementPerGame: replacement.perGame, gamesRemaining: ctx.window.gamesRemaining })
    production.set(id, { name: player.name, perGame: Math.max(0, player.perGame - replacement.perGame), dynasty })
  }
  return production
}

export function createNbaCampusTradeGrader(league: SportPointsLeague, loadBase: typeof loadSportPointsBase) {
  let configPromise: ReturnType<typeof getC2CConfig> | undefined
  let proPromise: ReturnType<typeof loadBase> | undefined
  let combinedProPromise: ReturnType<typeof loadBase> | undefined
  let openDraft: ReturnType<typeof readOpenAnnualC2CDraft> | undefined
  let campusPromise: ReturnType<typeof loadBase> | undefined
  let heldPromise: Promise<{ ids: Set<string>; rosterCount: number }> | undefined

  return async (give: readonly TradeAssetInput[], get: readonly TradeAssetInput[]): Promise<TradeGradeView> => {
    const config = await (configPromise ??= getC2CConfig(league.id))
    if (!config) return withheld('Campus-to-Canton scoring rules are unavailable for this league.')
    const assets = [...give, ...get]
    const onCampus = (asset: TradeAssetInput) => asset.kind === 'pick' ? asset.draftSide === 'campus' : collegeId.test(playerKey(asset))
    const campusCount = assets.filter(onCampus).length
    const picks = assets.filter((asset) => asset.kind === 'pick')
    const combined = picks.filter((pick) => pick.draftSide === 'combined')
    const combinedConfig = getC2CPhaseConfig(config, 'merged_rookie_college')
    if (picks.some((pick) => !pick.draftSide || (pick.draftSide === 'combined') !== config.mergedRookieCollegeDraft)) {
      return withheld('Specify Campus or Canton for separate drafts, or Combined for a merged rookie and college draft.')
    }
    if (combined.length && (config.standingsModel === 'separate' || (combinedConfig.draftType !== 'snake' && combinedConfig.draftType !== 'linear'))) {
      return withheld('Combined picks need shared standings and a numbered draft order to compare college and pro options.')
    }
    const open = combined.length ? await (openDraft ??= readOpenAnnualC2CDraft(league.id).catch(() => null)) : null
    if (picks.some((pick) => pick.round > (pick.draftSide === 'combined' ? (pick.year === open?.year ? open.rounds : combinedConfig.rounds) : onCampus(pick) ? config.collegeDraftRounds : config.rookieDraftRounds))) {
      return withheld('A pick’s round exceeds the league’s configured draft rounds.')
    }
    const campusPicks = picks.some(onCampus)
    if (campusPicks && config.standingsModel !== 'separate') {
      return withheld('Campus pick values need measured college and pro outcomes to grade against the combined standings.')
    }
    const needPro = campusCount < assets.length || config.standingsModel !== 'separate'
    const needsCampus = campusCount > 0 || combined.length > 0
    const [pro, campus, holdings] = await Promise.all([
      needPro ? open
        ? (combinedProPromise ??= loadBase({ sport: 'NBA', league: { ...league, season: open.year, status: 'pre_draft', leagueType: 'dynasty' } }))
        : (proPromise ??= loadBase({ sport: 'NBA', league: { ...league, leagueType: 'dynasty' } })) : null,
      needsCampus ? (campusPromise ??= loadBase({ sport: 'NCAAB', league: { ...league, settings: null, leagueType: 'dynasty' }, campusOnly: true })) : null,
      needsCampus ? (heldPromise ??= prisma.roster.findMany({ where: { leagueId: league.id }, select: { playerData: true } })
        .then((rows) => ({ ids: new Set(rows.flatMap((row) => [...collegePlayerIds(row.playerData)])), rosterCount: rows.length }))) : null,
    ])
    if (pro && !pro.ok) return withheld(pro.reason)
    const dynasty = pro?.ctx.dynasty
    if (needPro && !dynasty) return withheld('Canton dynasty values are unavailable for this league.')

    const onProBoard = (asset: TradeAssetInput) => !onCampus(asset) && (asset.kind !== 'pick' || asset.draftSide !== 'combined')
    const givePro = give.filter(onProBoard)
    const getPro = get.filter(onProBoard)
    const proContext = pro?.ok ? { ...pro.ctx, sport: 'NBA' as const } : null
    if (!needsCampus) return dynasty && proContext ? gradeSportDynastyDeal({ give, get, ctx: proContext, dynasty }) : withheld('Canton values are unavailable.')
    const proGrade = dynasty && proContext && (givePro.length || getPro.length)
      ? priceSportDynastySides({ give: givePro, get: getPro, ctx: proContext, dynasty }) : null
    if (proGrade && !proGrade.graded) return proGrade
    if (!campus?.ok) return withheld(campus?.reason ?? 'Campus projections are unavailable.')
    if (campus.ctx.window.season !== league.season) return withheld('Campus projections must match the league season.')
    if (config.collegeScoringSystem !== 'points') return withheld('The Campus grading board requires the league’s standard college points rules.')

    const held = holdings?.ids ?? new Set<string>()
    if ((combined.length || campusPicks) && (!league.leagueSize || holdings?.rosterCount !== league.leagueSize)) {
      return withheld('The available college draft pool needs the saved rosters for every team in this league.')
    }
    const production = nbaCampusProduction(campus.ctx, held)
    const collegeDraft = campus.ctx.dynasty

    const separate = config.standingsModel === 'separate'
    const pool = dynasty && proContext ? youngPlayerPool(proContext, dynasty) : []
    const rate = separate ? 1 : campusPointsToMarket([...production.values()].map((p) => p.perGame), pool, FULL_SEASON_GAMES.NCAAB)
    if (rate == null) return withheld('The league needs more verified Campus projections and NBA prospects to compare both divisions.')
    const proWeight = config.hybridProWeight ?? 60
    if (config.standingsModel === 'hybrid' && (!(proWeight > 0) || proWeight > 100)) return withheld('The league’s hybrid standings weights are unavailable.')
    const weight = config.standingsModel === 'hybrid' ? (100 - proWeight) / proWeight : 1
    const rights = combined.length || campusPicks ? await prisma.devyRights.findMany({ where: { leagueId: league.id,
      state: { notIn: ['PROMOTED_TO_PRO', 'RIGHTS_EXPIRED'] } }, select: { devyPlayerId: true } }).catch(() => null) : null
    const unavailable = new Set([...held, ...(rights ?? []).map((row) => row.devyPlayerId)])
    const campusPool = campusPicks && collegeDraft && rights ? youngPlayerPool({
      ...campus.ctx, sport: 'NCAAB',
      board: campus.ctx.board.filter((player) => player.rosterAlias && !unavailable.has('espn:ncaab:' + player.rosterAlias)),
    }, collegeDraft) : []
    const combinedCampus = combined.length && dynasty && proContext && rights ? [...(dynasty.nbaProspectRanks ?? [])].flatMap(([id, rank]) => {
      if (unavailable.has(id)) return []
      const raw = collegeId.exec(id)?.[1]
      const player = raw ? campus.ctx.rosterIndex?.get(raw) : undefined
      if (!player || !meetsSampleBar(player) || collegeDraft?.classYears?.get(player.id) !== 1) return []
      const free = campus.ctx.replacementByPosition.get(player.position.trim().toUpperCase())
      if (!free) return []
      const option = nbaProspectValue(rank, { pool, teams: proContext.teams, season: proContext.window.season, nextDraftYear: dynasty.nextDraftYear })
      return option != null ? [Math.max(0, player.perGame - free.perGame) * FULL_SEASON_GAMES.NCAAB * rate * weight + option] : []
    }) : []
    const lines = proGrade?.graded ? [...proGrade.lines] : []
    const proGive = proGrade?.graded ? proGrade.giveTotal : 0
    const proGet = proGrade?.graded ? proGrade.getTotal : 0
    let giveValue = 0
    let getValue = 0
    // A college player with no verified rank gets the generic-prospect floor for his Canton option (owner, 2026-12-03).
    const floored: string[] = []
    let evidencedLowest: number | null | undefined
    for (const [side, items] of [['give', give], ['get', get]] as const) {
      for (const asset of items.filter((asset) => !onProBoard(asset))) {
        if (asset.kind === 'pick' && asset.draftSide === 'combined') {
          const value = dynasty && proContext ? combinedDraftPickValue({
            pick: savedSpecialtyDraftSlot(asset, open), campus: combinedCampus, canton: pool, teams: asset.year === open?.year ? open.teams : proContext.teams,
            nextDraftYear: dynasty.nextDraftYear, rounds: asset.year === open?.year ? open.rounds : combinedConfig.rounds,
          }) : null
          if (value == null) return withheld('The verified Campus and Canton prospect boards do not cover this combined pick.')
          if (side === 'give') giveValue += value
          else getValue += value
          lines.push({ side, name: 'Combined ' + pickLabel(asset), marketValue: value, leagueValue: value, source: 'nba-c2c-combined-pick', valueSource: 'pick_curve', valueAsOf: null })
          continue
        }
        if (asset.kind === 'pick') {
          if (!collegeDraft) return withheld('No verified freshman projections are available for the Campus draft.')
          const slot = prospectDraftSlot(asset, campus.ctx.teams)
          if (!slot || slot.overall > campusPool.length) return withheld('The verified available college projections do not cover this Campus pick’s draft slot.')
          const price = pickDynastyValue({ sport: 'NCAAB', pick: asset, pool: campusPool, teams: campus.ctx.teams, nextDraftYear: collegeDraft.nextDraftYear })
          if (!price.ok) return withheld(price.reason)
          if (side === 'give') giveValue += price.value
          else getValue += price.value
          lines.push({ side, name: 'Campus ' + pickLabel(asset), marketValue: price.value, leagueValue: price.value, source: 'nba-c2c-campus-pick', valueSource: 'pick_curve', valueAsOf: null })
          continue
        }
        const id = playerKey(asset)
        const college = production.get(id)
        if (!college) return withheld(`A verified Campus projection and replacement level are required for ${asset.kind === 'player' ? asset.name ?? 'this player' : 'this pick'}.`)
        const rank = dynasty?.nbaProspectRanks?.get(id)
        let option = separate ? 0 : rank && dynasty && proContext
          ? nbaProspectValue(rank, { pool, teams: proContext.teams, season: proContext.window.season, nextDraftYear: dynasty.nextDraftYear }) : null
        if (option == null && !separate && dynasty && proContext) {
          evidencedLowest ??= lowestEvidencedProspectValue({ sport: 'NBA', pool, teams: proContext.teams, season: proContext.window.season, dynasty })
          const floor = genericProspectFloor({ sport: 'NBA', pool, teams: proContext.teams, nextDraftYear: dynasty.nextDraftYear, draftYear: rank?.draftYear ?? null, evidencedLowest })
          if (floor) {
            option = floor.value
            floored.push(college.name)
          }
        }
        if (option == null) return withheld(`${college.name} needs a verified NBA pre-draft rank to price the Canton option.`)
        const value = separate ? college.dynasty : college.perGame * campus.ctx.window.gamesRemaining * rate * weight + option
        if (value == null) return withheld(`${college.name} needs a verified college class year for the Campus dynasty horizon.`)
        if (side === 'give') giveValue += value
        else getValue += value
        const line: TradeGradeLine = { side, name: college.name, marketValue: value, leagueValue: value, source: separate ? 'nba-c2c-campus' : 'nba-c2c-campus-and-pro', valueSource: 'sport_projection', valueAsOf: rank?.publishedAt ?? null }
        lines.push(line)
      }
    }
    if (separate && proGrade?.graded) {
      return separateStandingsTradeGrade([
        { division: 'Campus', giveValue, getValue },
        { division: 'Canton', giveValue: proGive, getValue: proGet },
      ])
    }
    giveValue += proGive
    getValue += proGet
    if (giveValue <= 0 && getValue <= 0) return withheld('The assets on both sides are at replacement level.')
    const basisText = separate
      ? 'Campus division estimate from college points over replacement for the remaining eligibility years, with future seasons discounted.' + (campusPicks ? ' Picks use current freshmen as a proxy for future entrants and discount later drafts.' : '')
      : 'Campus-to-Canton estimate. Converts the remaining college production above replacement using the observed college and young NBA boards, applies the league standings weights, and includes the discounted pro option from verified NBA draft ranks.' + (combined.length ? ' Combined picks use the ranked union of available projected freshmen with verified NBA ranks and young NBA players as proxies for Canton draft entrants. Later drafts are discounted.' : '')
    const basis = floored.length ? `${basisText} ${genericProspectFloorNote(floored)}` : basisText
    return gradeTrade({
      giveValue: Math.max(0.01, giveValue), getValue: Math.max(0.01, getValue),
      giveMarket: giveValue, getMarket: getValue, unpriced: 0, giveCount: give.length, getCount: get.length,
      typicalStarter: dynasty && proContext ? typicalDynastyStarter(proContext, dynasty) : null,
      basis, scoringApplied: true, needApplied: false, needGap: null, lines, moves: [],
    })
  }
}
