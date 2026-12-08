import Link from 'next/link'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { readCommissionerEvidence } from '@/lib/core-app/commissioner/evidenceReads'
import { commissionerHubHref } from '@/lib/core-app/commissioner/hubLinks'

export async function CommissionerCurrentEvidence({ leagueId }: { leagueId: string }) {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  if (!session?.user?.id) return null
  const evidence = await readCommissionerEvidence(leagueId, session.user.id).catch(() => null)
  if (!evidence || (!evidence.cards.length && !evidence.partial)) return null
  return (
    <section aria-label="Needs you now" data-testid="commissioner-os-current-evidence">
      <h2>Needs you now</h2>
      {evidence.partial && <p role="status">Some league evidence is temporarily unavailable.</p>}
      <ul>
        {evidence.cards.slice(0, 5).map((card) => (
          <li key={card.id}>
            <strong>{card.title}</strong>
            <p>{card.detail}</p>
            {card.action && <Link href={card.action.href}>{card.action.label}</Link>}
          </li>
        ))}
      </ul>
      <Link href={commissionerHubHref(leagueId, 'af-lsh-needs')}>Open Commissioner Hub</Link>
    </section>
  )
}
