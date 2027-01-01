'use client'

import { useEffect, useState } from 'react'
import { CalendarClock, ChevronRight, Coins, Gavel, Globe, LayoutTemplate, Megaphone, RefreshCw, ShieldCheck, UserPlus, Zap, type LucideIcon } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { leagueOpsViewsFor, opsExtrasOf, type LeagueOpsData, type LeagueOpsView } from '@/lib/league-settings-home/leagueOpsViews'
import { LeagueOpsEditor } from './LeagueOpsEditor'

/**
 * The Commissioner Hub's "League care" card (2026-12-02): the tools that lived only on the old /core/commissioner
 * screen, one row each, opening in place under the row. In place rather than as a settings sub-page because an
 * imported league's hub has no in-place editor — and these tools work for imported leagues too — so every league opens
 * them the same way. A tool is mounted only once its row is opened, so the card fetches nothing until asked.
 */
const ROWS: Record<LeagueOpsView, { label: string; description: string; icon: LucideIcon }> = {
  autopilot: { label: 'Lineup and roster autopilot', description: 'Auto-subs, inactive managers, IR moves, empty starters and orphan teams.', icon: Zap },
  budget: { label: 'Waiver budget', description: 'The FAAB budget trades are graded against; your host does not record it.', icon: Coins },
  public: { label: 'Public standings', description: 'A public page of this league’s standings, to share.', icon: Globe },
  template: { label: 'Format template', description: 'The format your settings follow, and what changing it would do.', icon: LayoutTemplate },
  deadlines: { label: 'Deadline autopilot', description: 'Reminders before lineups lock, waivers run and the trade deadline.', icon: CalendarClock },
  integrity: { label: 'Lineup integrity', description: 'Teams that started empty or injured players at kickoff.', icon: ShieldCheck },
  recap: { label: 'Weekly recap', description: 'Read and edit the league’s recap before it posts.', icon: Megaphone },
  listing: { label: 'Find players for your league', description: 'List open seats so new managers can find the league.', icon: UserPlus },
  disputes: { label: 'Disputes', description: 'Rule on what managers file, with the facts in front of you.', icon: Gavel },
  rollover: { label: 'Next season', description: 'Roll the league over: keep the managers, settings and history.', icon: RefreshCw },
}

export function LeagueOpsList({
  leagueId,
  importedFrom,
  data = null,
  only,
  openView = null,
  testId = 'hub-league-ops',
}: {
  leagueId: string
  importedFrom: string | null
  data?: LeagueOpsData | null
  /** Just these rows, in the list's own order: the Hub splits them across its sections (2026-12-05). */
  only?: readonly LeagueOpsView[]
  /** Opens this row when it is set: "More choices" on a chore in "What runs itself". */
  openView?: LeagueOpsView | null
  testId?: string
}) {
  const { language } = useOptionalLanguage()
  const t = (s: string) => hubText(language, s, null)
  const [open, setOpen] = useState<LeagueOpsView | null>(null)
  useEffect(() => {
    if (openView) setOpen(openView)
  }, [openView])
  return (
    <div className="af-lsh-list" data-variant="nav" data-testid={testId}>
      {leagueOpsViewsFor(importedFrom, opsExtrasOf(data)).filter((v) => !only || only.includes(v)).map((v) => {
        const row = ROWS[v]
        const Icon = row.icon
        const isOpen = open === v
        return (
          <div key={v} data-open={isOpen || undefined}>
            <button
              type="button"
              className="af-lsh-row af-lsh-nav"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : v)}
              data-testid={`hub-ops-${v}`}
            >
              <span className="af-lsh-nav-icon" aria-hidden><Icon size={18} strokeWidth={2} /></span>
              <span className="af-lsh-row-copy">
                <span>{t(row.label)}</span>
                <span>{t(row.description)}</span>
              </span>
              <ChevronRight className="af-lsh-nav-chevron" size={18} aria-hidden style={{ transform: isOpen ? 'rotate(90deg)' : undefined, transition: 'transform .15s' }} />
            </button>
            {isOpen ? (
              <div style={{ padding: '4px 0 16px' }}>
                <LeagueOpsEditor leagueId={leagueId} view={v} native={!importedFrom} data={data} />
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
