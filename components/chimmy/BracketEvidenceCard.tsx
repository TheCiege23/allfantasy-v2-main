'use client'

import { readerLocale } from '@/lib/i18n/appLocale'
import { useMessages } from '@/components/i18n/useMessages'
import { chimmyBracketMessages } from '@/lib/core-app/messages/chimmyInlineCards'
import type { BracketEvidence } from '@/lib/chimmy/bracketEvidence'

const time = (value: string) => new Date(value).toLocaleString(readerLocale(), {
  dateStyle: 'medium', timeStyle: 'short',
})

export function BracketEvidenceCard({ evidence }: { evidence: BracketEvidence }) {
  const m = useMessages(chimmyBracketMessages)
  return (
    <aside data-testid="chimmy-bracket-evidence" aria-label={m.label}
      className="mt-3 rounded-xl border border-cyan-400/25 bg-cyan-500/[0.07] px-3 py-2 text-xs text-white/70">
      <div className="font-semibold text-cyan-200">{m.title}</div>
      <a href={evidence.href} className="mt-1 inline-block text-white underline decoration-cyan-300/50 hover:text-cyan-200">
        {evidence.entryName} · {evidence.poolName}
      </a>
      <div className="mt-1">{m.updated(time(evidence.entryUpdatedAt), time(evidence.readAt))}</div>
      <div>{evidence.scoreUpdatedAt
        ? (evidence.format === 'world_cup' ? m.challengeSynced : m.boardUpdated)(time(evidence.scoreUpdatedAt))
        : evidence.format === 'playoff'
          ? m.playoffNone
          : evidence.format === 'world_cup' ? m.challengeUnknown : m.boardUnknown}</div>
      <div className="mt-1 text-white/50">{m.note}</div>
    </aside>
  )
}
