import { prisma } from '@/lib/prisma'
import { getLeagueMemberUserIds } from '@/lib/league-chat/leagueMemberIds'
import type { StoryHook } from './types'
import type { StorylineSettings } from './storylineSettings'

export async function audience(leagueId: string, sender: string, teams: string[], everyone: boolean) {
  const members = new Set(await getLeagueMemberUserIds(leagueId))
  if (everyone) return { prefix: '@everyone ', ids: [...members].filter(id => id !== sender) }
  const claims = await prisma.leagueTeam.findMany({
    where: { leagueId, claimedByUserId: { not: null } },
    select: { claimedByUserId: true, externalId: true, platformUserId: true },
  })
  const ids = new Set<string>()
  for (const key of teams) {
    const matches = claims.filter(t => key === t.externalId || key === 'roster:' + t.externalId ||
      key === 'owner:' + t.claimedByUserId || key === 'owner:' + t.platformUserId)
    const id = matches.length === 1 ? matches[0].claimedByUserId : null
    if (id && members.has(id)) ids.add(id)
  }
  const users = await prisma.appUser.findMany({ where: { id: { in: [...ids] } }, select: { id: true, username: true } })
  return { prefix: users.map(u => u.username && /^[\w.-]+$/.test(u.username) && !/^(everyone|here)$/i.test(u.username) ? '@' + u.username + ' ' : '').join(''),
    ids: users.map(u => u.id).filter(id => id !== sender) }
}

export async function narrate(leagueId: string, hook: StoryHook, s: StorylineSettings) {
  // Never change approved copy or spend tokens on a background rewrite.
  if (s.tone === 'template' || s.mode === 'review') return hook.text
  try {
    const { checkLeagueStoryAiGate } = await import('@/lib/league-story-ai/leagueStoryAiGate')
    const gate = await checkLeagueStoryAiGate({ leagueId, kind: 'league_story', lang: s.language })
    if (!gate.ok) return hook.text
    const { rewriteHookInTone } = await import('@/lib/league-story-creator/OneBrainNarrativeComposer')
    const { validateHookRewrite } = await import('@/lib/league-story-creator/StoryFactGuard')
    const { hasProfanity } = await import('@/lib/chat-core/censorProfanity')
    const facts = hook.facts.map(({ key, value }) => ({ key, value }))
    const text = await rewriteHookInTone({ text: hook.text, facts, language: s.language, tone: s.tone, leagueId, userId: gate.commissionerUserId })
    if (text && text.length <= 800 && !text.includes('@') && validateHookRewrite(text, facts, { hasProfanity }).passed) return text
  } catch { /* Keep the verified template when Chimmy is unavailable. */ }
  return hook.text
}
