import type { StoryData, StoryHook, HookLanguage, HookFact } from './types'

export function feature(data: StoryData, m: NonNullable<StoryHook['matchup']>, hooks: StoryHook[], lang: HookLanguage): StoryHook | null {
  const { a, b } = m
  const names = [a, b].map(k => data.teams.get(k)?.name)
  if (!names[0] || !names[1] || a === b || !data.window || data.week == null) return null
  const es = lang === 'es'
  const facts: HookFact[] = []
  const f = (key: string, value: string | number, source = data.sources.fixtures) => {
    facts.push({ key, value, source })
    return value
  }
  const lines: string[] = []
  const pair = (x: string, y: string) => (a === x && b === y) || (a === y && b === x)
  const prior = data.fixtures.filter(g => g.final && pair(g.a, g.b) &&
    (g.season < data.season || (g.season === data.season && g.week < data.week!)))
    .sort((x,y) => y.season - x.season || y.week - x.week)
  const last = prior[0]
  const raid = hooks.find(h => h.kind === 'raid')
  const trade = hooks.find(h => h.kind === 'trade_rematch')
  const memory = data.previousStories?.find(p => p.teams.length === 2 && pair(p.teams[0], p.teams[1]) &&
    (p.season < data.season || (p.season === data.season && p.week < data.week!)))
  const playoff = data.playoffPhase
  const previousPlayoff = data.playoffs.find(g => pair(g.winner, g.loser) && g.season < data.season)
  const title = playoff ? (es ? 'Duelo de playoffs' : 'Playoff showdown')
    : raid ? (es ? 'Revancha pirata' : 'Pirate’s Revenge')
    : trade ? (es ? 'La revancha del intercambio' : 'Trade Receipts Bowl')
    : previousPlayoff ? (es ? 'La revancha' : 'Redemption Bowl')
    : prior.length >= 2 ? (es ? 'Semana de rivalidad' : 'Rivalry Week')
    : (es ? 'Cara a cara' : 'Tale of the Tape')
  lines.push(title + ' · ' + f('teamA', names[0]) + ' vs ' + f('teamB', names[1]))
  if (memory) {
    const when = f('published', memory.season + ' · ' + (es ? 'semana ' : 'week ') + memory.week, 'league chat · storyline')
    lines.push(es ? 'Ya hablamos de este duelo en ' + when + '.' : 'Last featured in league chat in ' + when + '.')
  }
  if (last) {
    const wins = (team: string) => prior.filter(g => g.a === team ? g.scoreA > g.scoreB : g.scoreB > g.scoreA).length
    const record = f('series', [wins(a), wins(b), prior.length - wins(a) - wins(b)].join('-'))
    const when = f('lastMeeting', last.season + ' W' + last.week)
    const result = f('score', last.a === a ? last.scoreA + '–' + last.scoreB : last.scoreB + '–' + last.scoreA)
    lines.push(es ? 'Serie (G-P-E) ' + record + '. Último cruce (' + when + ') ' + result + '.'
      : 'Series (W-L-T) ' + record + '. Last meeting (' + when + ') ' + result + '.')
  }
  const run = hooks.find(h => h.kind === 'rivalry_record' && h.facts.some(f => f.key === 'streak'))
  if (run) {
    lines.push(run.text)
    facts.push(...run.facts)
  }
  const anchor = raid ?? trade ?? hooks.find(h => ['title_rematch','playoff_history','streak'].includes(h.kind))
  if (anchor) {
    lines.push(anchor.text)
    facts.push(...anchor.facts)
  }
  // Trace only documented transfers. A round alone cannot identify a traded pick.
  const deals = (data.events ?? []).filter(e => (e.kind === 'trade' || e.kind === 'picks') &&
    pair(e.team,e.from) && e.season >= data.season - 3 && e.season < data.season)
    .sort((x,y) => x.season - y.season || (x.at ?? 0) - (y.at ?? 0))
  const first = deals[0]
  if (first) {
    const assets = deals.filter(e => e.id === first.id)
    const receipts: string[] = []
    for (const asset of assets) {
      if (asset.kind !== 'trade' && asset.kind !== 'picks') continue
      const picks = asset.kind === 'picks' && asset.pickNumber != null
        ? data.draftPicks.filter(p => p.season === asset.pickYear && p.team === asset.team && p.pick === asset.pickNumber && p.round === asset.round)
        : []
      const playerId = asset.kind === 'trade' ? asset.playerId : picks.length === 1 ? picks[0].playerId : null
      const name = playerId && data.playerNames.get(playerId)
      const pick = asset.kind === 'picks' ? asset.pickYear + ' R' + asset.round : ''
      if (!name && !pick) continue
      const stats = data.playerWeeks.filter(p => p.season > asset.season && p.season <= data.season &&
        p.starter && p.team === asset.team && p.playerId === playerId && Number.isFinite(p.points))
      const onward = (data.events ?? []).find(e => e.kind === 'trade' && e.playerId === playerId && e.from === asset.team &&
        e.season > asset.season && e.season <= data.season && data.teams.has(e.team))
      const receipt = data.teams.get(asset.team)?.name + ' ← ' + [pick,name].filter(Boolean).join(' → ') +
        (stats.length ? ' (' + stats.reduce((n,p) => n+p.points,0).toFixed(1) + (es ? ' pts de titular' : ' starter pts') + ')' : '') +
        (onward ? ' → ' + data.teams.get(onward.team)?.name : '')
      receipts.push(String(f('asset'+receipts.length, receipt, asset.source + ' / ' + data.sources.playerWeeks + ' / ' + data.sources.draftPicks)))
      if (receipts.length === 4) break
    }
    if (receipts.length) lines.push((es ? 'Tras la temporada ' : 'Seasons after ') + f('dealYear',first.season,first.source) + ' · ' + receipts.join(' · '))
  }
  for (const [i, team] of [a,b].entries()) {
    const row = data.standings.find(r => r.team === team)
    const played = row ? row.wins + row.losses + row.ties : 0
    const previous = data.fixtures.filter(g => g.final && g.season === data.season - 1 && [g.a,g.b].includes(team))
    const parts: string[] = []
    if (row && played) parts.push((es ? 'ahora ' : 'now ') + f('current'+i, [row.wins,row.losses,row.ties].join('-'), data.sources.standings))
    if (previous.length) {
      const diffs = previous.map(g => g.a === team ? g.scoreA-g.scoreB : g.scoreB-g.scoreA)
      const old = [diffs.filter(d => d>0).length,diffs.filter(d => d<0).length,diffs.filter(d => d===0).length].join('-')
      parts.push((es ? 'año pasado ' : 'last year ') + f('prior'+i, old))
      if (row && played && data.window.format === 'head-to-head') {
        const avg = previous.reduce((sum,g) => sum + (g.a === team ? g.scoreA : g.scoreB), 0) / previous.length
        const change = Math.round((row.pointsFor/played-avg)*10)/10
        if (Number.isFinite(change) && change) parts.push(f('trend'+i, (change>0?'+':'')+change, data.sources.standings + ' / ' + data.sources.fixtures) + (es ? ' pts por juego' : ' pts/game vs last year'))
      }
    }
    const moves = (data.events ?? []).filter(e => e.team === team && e.season === data.season &&
      (e.kind === 'waiver' || e.kind === 'trade') && e.at != null && e.at <= data.window!.now)
      .sort((x,y) => y.at! - x.at!)
    const move = moves.find(e => 'playerId' in e && data.playerNames.has(e.playerId))
    if (move && 'playerId' in move) {
      const how = move.kind === 'waiver' ? (es ? 'reclamó ' : 'claimed ') : (es ? 'recibió ' : 'traded for ')
      parts.push(how + f('addition'+i, data.playerNames.get(move.playerId)!, move.source))
    }
    const pick = data.draftPicks.filter(p => p.team === team && p.season === data.season-1 && data.playerNames.has(p.playerId))
      .sort((x,y) => x.pick-y.pick)[0]
    if (pick) parts.push((es ? 'draft anterior ' : 'last draft ') + f('draft'+i, data.playerNames.get(pick.playerId)! + ' (R' + pick.round + ')', data.sources.draftPicks))
    if (parts.length) lines.push(names[i] + ' · ' + parts.join(', ') + '.')
  }
  const projection = m.matchupId && data.projections?.get(m.matchupId)
  if (projection && data.window.format === 'head-to-head') {
    const score = f('projection', projection.map(n => n.toFixed(1)).join('–'), 'redraft_matchups · projected')
    lines.push((es ? 'Proyección ' : 'Projected score ') + score + '.')
  }
  if (lines.length === 1 && !playoff) return null
  lines.push(last ? (es ? '¿Se repite la historia o cambia el guion?' : 'Same ending or a new chapter? Call it in chat.')
    : (es ? '¿A quién eliges?' : 'Who’s your pick?'))
  if (lines.join('\n').length > 850) lines.splice(2, lines.length-3)
  return { id: 'feature:' + JSON.stringify([a,b]), kind: 'feature', score: playoff ? 129 : anchor || memory ? 114 : last ? 94 : 52,
    season: data.season, week: data.week, matchup: m, teams: [a,b], players: anchor?.players ?? [], facts, text: lines.join('\n') }
}

export function leagueFeatures(data: StoryData, lang: HookLanguage) {
  const es = lang === 'es'
  const out: StoryHook[] = []
  if (data.window?.phase === 'offseason') {
    const final = data.playoffs.filter(p => p.title && p.season <= data.season && p.season >= data.season - 1)
      .sort((a,b) => b.season-a.season)[0]
    const team = final && data.teams.get(final.winner)?.name
    if (team) out.push({kind:'champion', id:'champion:'+final.season, score:50, season:data.season, week:null,
      teams:[final.winner],players:[],matchup:null,
      facts:[{key:'team',value:team,source:data.sources.playoffs},{key:'year',value:final.season,source:data.sources.playoffs}],
      text: es ? team+' ganó el título de '+final.season+'. ¿Qué movimiento cambiaría el equilibrio de la liga?'
        : team+' took the '+final.season+' title. Which offseason move could stop a repeat?'})
  }
  const last = data.elimination
  if (last && data.window?.phase === 'weekly' && !data.highlights?.some(h => h.kind === 'escape')) {
    const cut = data.events?.some(e => e.kind === 'elimination' && e.week === last.week && e.season === data.season)
    for (const row of cut ? last.scores.slice().sort((a,b) => a.points - b.points).slice(0,2) : []) {
      const name = data.teams.get(row.team)?.name
      if (!name) continue
      out.push({ kind: 'escape', id: 'escape:' + last.week + ':' + row.team, season: data.season, week: data.week,
        matchup: null, teams: [row.team], players: [], score: 102,
        facts: [{key:'team',value:name,source:last.source},{key:'points',value:String(row.points),source:last.source},{key:'period',value:last.week,source:last.source}],
        text: es ? name + ' sobrevivió con ' + row.points + ' puntos en el periodo ' + last.week + '. ¿Qué vas a cambiar?'
          : name + ' survived period ' + last.week + ' with ' + row.points + ' points, among the lowest survivors. What changes before the next cut?' })
    }
  }
  if (data.window?.bestBall && data.week) {
    const top = data.playerWeeks.filter(p => p.season === data.season && p.week === data.week! - 1 && p.starter && data.playerNames.has(p.playerId) && data.teams.has(p.team))
      .sort((a,b) => b.points-a.points)[0]
    if (top) {
      const team = data.teams.get(top.team)!.name, player = data.playerNames.get(top.playerId)!
      out.push({ kind: 'best_ball', id: 'best:' + top.week + ':' + top.playerId, season: data.season, week: data.week,
        teams:[top.team], matchup:null, players:[top.playerId], score:93,
        facts: Object.entries({team,player,points:String(top.points),week:top.week}).map(([key,value]) => ({key,value,source:data.sources.playerWeeks})),
        text: es ? 'Best Ball · ' + player + ' aportó ' + top.points + ' puntos para ' + team + ' en la semana ' + top.week + '. ¿Quién será el próximo?'
          : 'Best Ball · ' + player + ' put up ' + top.points + ' for ' + team + ' in week ' + top.week + '. Who breaks out next?' })
    }
  }
  return out
}
