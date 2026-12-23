import { notFound } from 'next/navigation'
import SurvivorLeagueHarnessClient from './SurvivorLeagueHarnessClient'
import { SURVIVOR_HARNESS_PHASES, SURVIVOR_HARNESS_STATUSES, type SurvivorHarnessPhase, type SurvivorHarnessStatus } from './options'

/**
 * DB-free render of a native Survivor league's workspace chrome, for visual review: the real workspace (heading,
 * stage rail, tabs, phone bars) and the real survivor status pill, around a labelled fixture body. Production is
 * refused by app/e2e/layout.tsx (and here, per page). Mode comes from the `af_mode` cookie.
 *
 *   /e2e/survivor-league?phase=in_season&status=immune&role=commissioner
 *   phase:  setup | draft | in_season | playoffs | completed   (the stage rail: Setup, Draft, Island, Finale, Complete)
 *   status: none | immune | out | finalist | winner            (the pill beside the league name)
 *   role:   commissioner | member
 *   name:   a league name, to check a long one
 *
 * Added 2026-12-23. The shared league heading had been device-checked on every format's preview except this one,
 * because app/e2e/survivor/** renders the Survivor screens on their own, without the league workspace.
 */
export default async function SurvivorLeagueHarnessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = await searchParams
  const phase = (SURVIVOR_HARNESS_PHASES as readonly string[]).includes(sp.phase ?? '') ? (sp.phase as SurvivorHarnessPhase) : 'in_season'
  const status = (SURVIVOR_HARNESS_STATUSES as readonly string[]).includes(sp.status ?? '') ? (sp.status as SurvivorHarnessStatus) : 'none'
  const name = (sp.name ?? '').trim().slice(0, 80) || 'Outwit Outplay Outlast'
  return <SurvivorLeagueHarnessClient phase={phase} status={status} member={sp.role === 'member'} name={name} />
}
