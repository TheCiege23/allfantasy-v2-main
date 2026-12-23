import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { nflScoringDifferences, type ScoringDifference } from '@/lib/core/forecast/scoringDifferences'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import type { CoreIssue } from '../outstandingIssues'

const messages = defineMessages({
  en: {
    title: 'Review scoring differences',
    action: 'Review league settings',
    ppr: 'reception', interceptionThrown: 'interception thrown', passingYards: 'passing yard',
    rushingYards: 'rushing yard', receivingYards: 'receiving yard', passingTouchdown: 'passing touchdown',
    rushingTouchdown: 'rushing touchdown', receivingTouchdown: 'receiving touchdown', fumbleLost: 'lost fumble',
    rule: (stat: string, effective: number, stored: number) =>
      `Games use ${effective} per ${stat}. Setup lists ${stored}.`,
    more: (count: number) => count === 1 ? 'One more rule differs.' : `${count} more rules differ.`,
  },
  es: {
    title: 'Revisa las diferencias de puntuación',
    action: 'Revisar ajustes de la liga',
    ppr: 'recepción', interceptionThrown: 'intercepción lanzada', passingYards: 'yarda de pase',
    rushingYards: 'yarda de carrera', receivingYards: 'yarda de recepción', passingTouchdown: 'touchdown de pase',
    rushingTouchdown: 'touchdown de carrera', receivingTouchdown: 'touchdown de recepción', fumbleLost: 'balón perdido',
    rule: (stat, effective, stored) =>
      `Los partidos usan ${effective} por ${stat}. La configuración indica ${stored}.`,
    more: (count) => count === 1 ? 'Hay otra regla diferente.' : `Hay ${count} reglas más que difieren.`,
  },
})

type ReviewLeague = {
  sport: string; season: number; settings: unknown; leagueType: string | null
  platform: string | null; leagueVariant: string | null
  guillotineMode?: boolean | null; bestBallMode?: boolean | null; isDynasty?: boolean
}

export function supportsScoringReview(row: ReviewLeague) {
  return isNativePlatform(row.platform) && row.sport === 'NFL' && row.leagueType === 'redraft' &&
    !row.guillotineMode && !row.bestBallMode && !row.isDynasty &&
    // A King of the Hill league scores as its Redraft base does; the crown bonus is added after scoring.
    ['', 'standard', 'redraft', 'king_of_the_hill'].includes(row.leagueVariant ?? '')
}

export function scoringLabel(field: ScoringDifference['field'], language?: string) {
  return messagesFor(messages, language)[field]
}

export function scoringReviewDifferences(row: ReviewLeague, language?: string) {
  if (!supportsScoringReview(row)) return []
  const m = messagesFor(messages, language)
  return nflScoringDifferences(row.settings, row.season).map(d => ({ ...d, label: m[d.field] }))
}

// The overview already checked commissioner access. Never change a scoring rule.
export function scoringReview(row: ReviewLeague & { id: string }, native: boolean, name: string, language?: string): CoreIssue[] {
  if (!native) return []
  const differences = scoringReviewDifferences(row, language)
  if (!differences.length) return []
  const m = messagesFor(messages, language)
  const details = differences.slice(0, 2).map(d => m.rule(d.label, d.effective, d.stored))
  if (differences.length > 2) details.push(m.more(differences.length - 2))
  return [{
    id: 'scoring-differences', severity: 'warn', glyph: '≠', title: m.title,
    meta: details.join(' '),
    leagueId: row.id, leagueName: name, platform: row.platform, deadline: null,
    action: { label: m.action, href: '/core/league-settings?league=' + encodeURIComponent(row.id), external: false },
  }]
}
