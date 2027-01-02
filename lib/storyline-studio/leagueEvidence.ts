import type { PrismaClient } from '@prisma/client'
import { readKothRecord, kothReignLength } from '@/lib/king-of-the-hill/state'
import type { StoryData, StoryHook, HookKind } from './types'

// Optional ledgers are independent. An unavailable specialty table must never invent a result.
async function rows<T>(read: () => Promise<T[]>): Promise<T[]> {
  try { return await read() } catch { return [] }
}
const object = (o: unknown) => o && typeof o === 'object' && !Array.isArray(o) ? o as Record<string, unknown> : {}

export async function loadCallbacks(db: PrismaClient, data: StoryData) {
  const prior = await rows(() => db.leagueChatMessage.findMany({
    where: { leagueId: data.leagueId, messageSubtype: 'storyline', isPrivate: false, visibleToUserId: null },
    orderBy: { createdAt: 'desc' }, take: 250, select: { metadata: true },
  }))
  data.previousStories = prior.flatMap(row => {
    const { teams, week, season, kind } = object(object(row.metadata).storyline)
    if (!Array.isArray(teams) || !teams.every(t => typeof t === 'string' && data.teams.has(t)) ||
        typeof week !== 'number' || typeof season !== 'number' || typeof kind !== 'string') return []
    return [{ teams, week, season, kind }]
  })
}

export async function loadLeagueEvidence(db: PrismaClient, data: StoryData, roster: Map<string,string>, seasons: Map<string,number>) {
  const { leagueId, season, window, week } = data
  if (!window) return
  const weekly = window.phase === 'weekly'
  const since = new Date(window.since)
  const [state, caps, raids, logs, cuts, tribal, house, verdicts, drafts] = await Promise.all([
    rows(() => db.specialtyPhaseState.findMany({ where: { leagueId }, select: { metadata: true } })),
    rows(() => db.salaryCapTeamLedger.findMany({ where: { leagueId, capYear: season },
      select: { rosterId: true, capSpace: true, deadMoneyHit: true, updatedAt: true }, orderBy: { capSpace: 'asc' } })),
    rows(() => db.pirateClaim.findMany({ where: { leagueId, status: 'transferred', reversedAt: null, transferredAt: { not: null },
      seasonId: { in: [...seasons.keys()] } }, orderBy: { transferredAt: 'desc' }, take: 200,
      select: { id:true, seasonId:true, winnerRosterId:true, loserRosterId:true, playerId:true, week:true, transferredAt:true } })),
    weekly && window.format === 'elimination' ? rows(() => db.guillotineSurvivalLog.findMany({
      where: { leagueId, season: { season, leagueId } }, orderBy: { scoringPeriod: 'desc' },
      select: { rosterId:true, scoringPeriod:true, rankAmongActive:true, teamsActiveThisPeriod:true, marginAboveChopLine:true, wasInDangerZone:true },
    })) : [],
    weekly && window.format === 'elimination' ? rows(() => db.guillotineElimination.findMany({
      where: { leagueId, season: { season, leagueId } }, select: { scoringPeriod:true, eliminatedRosterId:true },
    })) : [],
    rows(() => db.survivorGuillotineChop.findMany({ where: { leagueId, reversedAt:null, createdAt: { gte:since } },
      select: { id:true, period:true, rosterId:true, score:true, createdAt:true }, orderBy: { createdAt:'desc' }, take:10 })),
    rows(() => db.bigBrotherCycle.findMany({ where: { leagueId, closedAt:{ gte:since }, evictedRosterId:{ not:null } },
      select: { id:true, week:true, evictedRosterId:true, vetoUsed:true, vetoSavedRosterId:true, closedAt:true }, take:5 })),
    rows(() => db.survivorAuditEntry.findMany({ where: { leagueId, action:'council_verdict_published', isVisibleToPublic:true, createdAt:{ gte:since } },
      select: { relatedEntityId:true, createdAt:true }, orderBy:{ createdAt:'desc' }, take:10 })),
    rows(() => db.redraftDraftPick.findMany({ where:{ leagueId, draft:{ leagueId, season:{ gte:season-3, lte:season } }, selectedPlayerId:{ not:null }, pickedAt:{ not:null } },
      select:{ draft:{select:{season:true}}, round:true, pickNumber:true, rosterId:true, selectedPlayerId:true, selectedPlayerName:true } })),
  ])
  const names = new Map(data.playerNames)
  const draftPicks = drafts.flatMap(p => {
    const team = p.rosterId && roster.get(p.rosterId)
    if (!team || !p.selectedPlayerId) return []
    if (p.selectedPlayerName) names.set(p.selectedPlayerId, p.selectedPlayerName)
    return [{ team, playerId:p.selectedPlayerId, round:p.round, pick:p.pickNumber, season:p.draft.season }]
  })
  if (draftPicks.length) {
    data.draftPicks = draftPicks
    data.sources.draftPicks = 'redraft_draft_picks'
  }
  data.playerNames = names
  const highlights: NonNullable<StoryData['highlights']> = []
  const label = (team: string) => data.teams.get(team)?.name
  function add(kind: HookKind, id: string, teams: string[], source: string, details: Record<string,string|number>,
    text: string, spanish: string, at?: Date | null, matchup: StoryHook['matchup'] = null) {
    if (!teams.length || teams.some(t => !label(t)) || (at && at.getTime() > window!.now)) return
    const facts = Object.entries(details).map(([key,value]) => ({key,value,source}))
    teams.forEach((t,i) => facts.push({key:i ? 'otherTeam':'team',value:label(t)!,source:'league rosters'}))
    highlights.push({ kind, id:kind+':'+id, score:kind === 'cap' ? 75 : 105, season, week, teams, players:[], facts,
      text, spanish, matchup, ...(at ? { event:{ key:kind+':'+id, at:at.getTime(), significant:kind !== 'cap' } } : {}) })
  }

  const crown = readKothRecord(state[0]?.metadata)
  if (crown?.season === season && crown.king) {
    const team = roster.get(crown.champion?.rosterId ?? crown.king)
    const last = crown.entries.at(-1)
    if (team && last) {
      const name = label(team)
      const reign = kothReignLength(crown)
      const bonus = last.bonus?.rosterId === crown.king ? last.bonus.points : null
      const event = new Date(crown.champion?.crownedAt ?? last.decidedAt)
      if (Number.isFinite(event.getTime())) add('crown', season+'-'+last.week,[team],'kingOfTheHill', {season,reign,...(bonus != null ? {bonus}:{})},
        crown.champion ? 'King of the Hill · ' + name + ' took the ' + season + ' crown. Who can dethrone them next season?'
        : 'King of the Hill · ' + name + ' holds the crown. Reign length — ' + reign + (bonus != null ? '. Next bonus — ' + bonus : '') + '. Who takes the hill next?',
        crown.champion ? 'Rey de la colina · ' + name + ' ganó la corona de ' + season + '. ¿Quién le destronará?'
        : 'Rey de la colina · ' + name + ' lleva la corona. Duración del reinado — ' + reign + (bonus != null ? '. Próximo bono — ' + bonus : '') + '. ¿Quién sigue?',event)
    }
  }
  for (const c of caps) {
    const team = roster.get(c.rosterId)
    if (!team) continue
    add('cap',season+'-'+team,[team],'salary_cap_team_ledger',{ season, space:c.capSpace, dead:c.deadMoneyHit },
      'Salary Cap · ' + label(team) + ' has ' + c.capSpace + ' in cap space for ' + season + ' and ' + c.deadMoneyHit + ' in dead money. Who stays and who hits the market?',
      'Tope salarial · ' + label(team) + ' tiene ' + c.capSpace + ' de espacio para ' + season + ' y ' + c.deadMoneyHit + ' de dinero muerto. ¿Quién se queda?',c.updatedAt)
  }
  for (const r of raids) {
    const a = roster.get(r.winnerRosterId), b = roster.get(r.loserRosterId), year = seasons.get(r.seasonId)
    const player = r.playerId && names.get(r.playerId)
    if (!a || !b || !year || !player || !r.transferredAt) continue
    const m = data.matchups.find(m => (m.a === a && m.b === b) || (m.b === a && m.a === b))
    if (!m && r.transferredAt < since) continue
    const points = data.playerWeeks.filter(p => p.team === a && p.playerId === r.playerId && p.starter &&
      p.season === year && p.week > r.week).reduce((sum,p) => sum+p.points,0)
    const total = points ? points.toFixed(1) : ''
    add('raid',r.id,[a,b],'pirate_claims + '+data.sources.playerWeeks,{player, year, period:r.week,total},
      label(a)+' took '+player+' from '+label(b)+' in '+year+' W'+r.week+'. '+(total ? total+' starter points for the new crew later that season. ' : '')+(m?'Time for payback?':'Who raids next?'),
      label(a)+' le quitó a '+player+' a '+label(b)+' en '+year+' S'+r.week+'. '+(total ? total+' puntos de titular después esa temporada. ' : '')+(m?'¿Hora de revancha?':'¿Quién sigue?'),r.transferredAt,m)
  }
  const period = Math.max(0,...cuts.map(c => c.scoringPeriod))
  for (const l of logs.filter(l => l.scoringPeriod === period && l.rankAmongActive > l.teamsActiveThisPeriod-3)) {
    const team = roster.get(l.rosterId)
    if (!team || cuts.some(c=>c.eliminatedRosterId===l.rosterId) || l.marginAboveChopLine < 0) continue
    const danger = logs.filter(p => p.rosterId === l.rosterId && p.scoringPeriod <= period && p.rankAmongActive > p.teamsActiveThisPeriod-3).length
    const margin = l.marginAboveChopLine.toFixed(2)
    add('escape',period+'-'+team,[team],'guillotine_survival_logs',{period,margin,danger},
      'Blade watch · '+label(team)+' survived period '+period+' by '+margin+' points. Bottom-three finishes so far — '+danger+'. What changes before the next cut?',
      'Al límite · '+label(team)+' sobrevivió al periodo '+period+' por '+margin+' puntos. Veces entre los últimos tres — '+danger+'. ¿Qué cambiará?')
  }
  for (const c of tribal) {
    const team = roster.get(c.rosterId)
    if (team) add('elimination',c.id,[team],'survivor_guillotine_chops',{period:c.period,points:String(c.score)},
      'Survivor Guillotine · '+label(team)+' was cut in period '+c.period+' with '+c.score+'. Who needs a new plan?',
      'Guillotina Survivor · '+label(team)+' cayó en el periodo '+c.period+' con '+c.score+'. ¿Quién necesita otro plan?',c.createdAt)
  }
  if (weekly && tribal.length) {
    const period = tribal[0].period
    const results = await rows(() => db.teamWeekResult.findMany({
      where:{leagueId, season, week:period, status:'final'}, select:{rosterId:true,totalPoints:true},
      orderBy:{totalPoints:'asc'},
    }))
    const chopped = new Set(tribal.map(t => t.rosterId))
    for (const r of results.slice(0,3)) {
      const team = roster.get(r.rosterId)
      if (!team || chopped.has(r.rosterId)) continue
      add('escape',period+'-'+team,[team],'team_week_results / survivor_guillotine_chops',{period,score:String(r.totalPoints)},
        'Survivor Guillotine · '+label(team)+' finished in the bottom three with '+r.totalPoints+' in period '+period+' and escaped the cut. What changes now?',
        'Guillotina Survivor · '+label(team)+' quedó entre los últimos tres con '+r.totalPoints+' en el periodo '+period+' y sobrevivió. ¿Qué cambiará?')
    }
  }
  for (const h of house) {
    const team = h.evictedRosterId && roster.get(h.evictedRosterId)
    if (team) add('house',h.id,[team],'big_brother_cycles',{period:h.week},
      'Big Brother · '+label(team)+' left the house in week '+h.week+'. Who takes control now?',
      'Gran Hermano · '+label(team)+' salió en la semana '+h.week+'. ¿Quién toma el control?',h.closedAt)
  }
  // isRevealed alone only means the first scroll is visible. Require the public verdict.
  const ids = verdicts.flatMap(v => v.relatedEntityId ? [v.relatedEntityId] : [])
  const councils = ids.length ? await rows(() => db.survivorTribalCouncil.findMany({
    where:{leagueId,id:{in:ids},isRevealed:true,isTie:false,eliminatedUserId:{not:null}},
    select:{id:true,week:true,revealSequence:true,eliminatedUserId:true},
  })) : []
  for (const c of councils) {
    const stamp = verdicts.find(v => v.relatedEntityId === c.id)?.createdAt
    if (!stamp || !Array.isArray(c.revealSequence)) continue
    const ballots = c.revealSequence.map(object)
    for (const target of new Set(ballots.map(b=>b.targetUserId))) {
      if (typeof target !== 'string' || target === c.eliminatedUserId) continue
      const team = 'owner:'+target
      for (const status of ['blocked_by_idol','blocked_by_shot']) {
        const count = ballots.filter(b=>b.targetUserId===target && b.status===status).length
        if (!count) continue
        const tool = status === 'blocked_by_idol' ? 'Immunity Idol' : 'Shot in the Dark'
        add('council',c.id+':'+team+':'+status,[team],'public council verdict',{count,tool,period:c.week},
          label(team)+' survived week '+c.week+'. '+tool+' blocked '+count+' vote(s). What’s the plan for the next council?',
          label(team)+' sobrevivió la semana '+c.week+'. '+tool+' bloqueó '+count+' voto(s). ¿Y en el próximo consejo?',stamp)
      }
    }
  }
  data.highlights = highlights
}
