import 'server-only'

import { prisma } from '@/lib/prisma'
import { canonicalName } from '@/lib/draft-room/player-canonical-identity'
import { isSupportedSport, type SupportedSport } from '@/lib/sport-scope'

const sports = 'NFL|NCAAF|MLB|NBA|NCAAB|NHL|SOCCER'
const suffix = new RegExp('(?:[ (]| (?:in|en) )(' + sports + ')\\)?$', 'i')
const prefix = new RegExp('^(' + sports + ')\\s+', 'i')
const namePattern = /^[\p{L}\p{M}][\p{L}\p{M} .’'\-]{1,79}$/u

type InjuryQuestion = { player: string; sport: SupportedSport | null; year: number | null }

export function parseStoredInjuryQuestion(message: string): InjuryQuestion | null {
  if (message.length > 190) return null
  const text = message.trim().replace(/[?!.]+$/, '').trim()
  const direct = /^(?:chimmy[, ]+)?(?:(?:what(?:'s| is)|show(?: me)?|list|give me|cu[aá]l es|muestra|dame)\s+)?(?:(?:the|el)\s+)?(?:injury history|historial de lesiones)\s+(?:(?:for|of|de)\s+)?(.+)$/i
  const possessive = /^(?:(?:what(?:'s| is)|show(?: me)?|list)\s+)?(.+?)['’]s injury history(?:\s+(.*))?$/i
  const match = text.match(direct) ?? text.match(possessive)
  if (!match) return null
  let name = [match[1], match[2]].filter(Boolean).join(' ').trim()
  let sport: SupportedSport | null = null
  let year: number | null = null
  const takeSport = () => {
    const token = name.match(suffix)?.[1] ?? name.match(prefix)?.[1]
    if (!token) return
    const key = token.toUpperCase()
    if (isSupportedSport(key)) sport = key
    name = name.replace(suffix, '').replace(prefix, '').trimEnd()
  }
  takeSport()
  const date = name.match(/\s+(?:in|en|during|durante)\s+((?:19|20)\d{2})$/i)
  if (date) {
    year = Number(date[1])
    name = name.slice(0, date.index).trimEnd()
  }
  if (!sport) takeSport()
  if (!namePattern.test(name) || /^(?:my|our|mi|mis|nuestro|el|la|the)\s|\b(?:and|whether|should|today|tonight|score|how many)\b/i.test(name)) return null
  return { player: name, sport, year }
}

const providers = [
  ['rolling_insights', 'rollingInsightsId'], ['espn', 'espnId'],
  ['api_sports', 'apiSportsId'], ['clear_sports', 'clearSportsId'],
] as const

type DatedReport = { date: Date | null; status: string | null; type: string | null; team: string | null; source: string }
const clean = (value: string | null) => value?.replace(/\s+/g, ' ').trim().slice(0, 70) ?? ''

export async function buildStoredInjuryAnswer(question: InjuryQuestion, language?: string, now = new Date()) {
  const tr = (en: string, es: string) => language === 'es' ? es : en
  const identities = await prisma.playerIdentityMap.findMany({
    where: {
      ...(question.sport ? { sport: question.sport } : {}),
      OR: [{ normalizedName: canonicalName(question.player) }, { canonicalName: { equals: question.player, mode: 'insensitive' } }],
    },
    select: { id: true, canonicalName: true, sport: true, currentTeam: true, position: true,
      rollingInsightsId: true, espnId: true, apiSportsId: true, clearSportsId: true },
    take: 10,
  })
  const athletes = identities.filter((row) => canonicalName(row.canonicalName) === canonicalName(question.player))
  if (athletes.length > 1) {
    const choices = [...new Set(athletes.map((row) => [row.sport, row.currentTeam, row.position].filter(Boolean).join(' ')))]
    return tr(
      `I found multiple players named ${question.player}. Which one do you mean? ${choices.join(' · ')}`,
      `Encontré varios jugadores con el nombre ${question.player}. ¿A cuál te refieres? ${choices.join(' · ')}`,
    )
  }
  const athlete = athletes[0]
  if (!athlete) {
    return tr(`I could not identify ${question.player} in the player directory. Try their full name and sport.`,
      `No pude identificar a ${question.player} en el directorio. Prueba con su nombre completo y deporte.`)
  }

  const start = question.year === null ? null : new Date(Date.UTC(question.year, 0, 1))
  const end = question.year === null ? now : new Date(Math.min(now.getTime(), Date.UTC(question.year + 1, 0, 1) - 1))
  const window = { lte: end, ...(start ? { gte: start } : {}) }
  const [liveArchive, canonicalArchive] = await Promise.all([
    prisma.sportsInjury.findMany({
      where: { sport: athlete.sport, date: window, status: { not: null },
        playerName: { equals: athlete.canonicalName, mode: 'insensitive' },
        OR: [
          { playerId: athlete.id },
          ...providers.flatMap(([source, column]) => athlete[column] ? [{ source, playerId: athlete[column] }] : []),
        ],
      },
      select: { date: true, status: true, type: true, team: true, source: true },
      orderBy: [{ date: 'desc' }, { id: 'asc' }], take: 30,
    }),
    prisma.injuryReportRecord.findMany({
      where: { sport: athlete.sport, playerId: athlete.id, reportDate: window },
      select: { reportDate: true, status: true, bodyPart: true, team: true },
      orderBy: [{ reportDate: 'desc' }, { id: 'asc' }], take: 30,
    }),
  ])
  const rows: DatedReport[] = [
    ...liveArchive,
    ...canonicalArchive.map((row) => ({ date: row.reportDate, status: row.status, type: row.bodyPart, team: row.team, source: 'AllFantasy archive' })),
  ]
  const reports = new Map<string, string>()
  for (const row of rows.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))) {
    if (!row.date || !row.status) continue
    const day = row.date.toISOString().slice(0, 10)
    const detail = [clean(row.status), clean(row.type), clean(row.team)].filter(Boolean).join(' · ')
    const key = [day, row.status.trim().toLowerCase(), clean(row.type).toLowerCase()].join('|')
    if (!reports.has(key)) reports.set(key, `- ${day} · ${detail} · ${clean(row.source).replace(/_/g, ' ')}`)
  }
  const period = question.year ? ' · ' + question.year : ''
  if (!reports.size) {
    return tr(
      `I found no dated injury reports I could verify for ${athlete.canonicalName} (${athlete.sport}${period}) in the records available to AllFantasy.`,
      `No encontré informes fechados que pudiera verificar para ${athlete.canonicalName} (${athlete.sport}${period}) en los registros de AllFantasy.`,
    )
  }
  return [
    tr(`Stored injury reports for ${athlete.canonicalName} (${athlete.sport}${period})`, `Informes de lesiones guardados de ${athlete.canonicalName} (${athlete.sport}${period})`),
    ...[...reports.values()].slice(0, 10),
    tr('These dated reports provide partial coverage. They do not establish how many games the player missed or their current status.',
      'Estos informes fechados ofrecen cobertura parcial. No indican cuántos partidos se perdió el jugador ni su estado actual.'),
  ].join('\n')
}
