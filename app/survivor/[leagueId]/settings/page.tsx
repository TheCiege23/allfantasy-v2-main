import { redirect } from 'next/navigation'

/**
 * Survivor's settings live on the league's Settings page now (2026-12-02), the one settings page every format
 * shares: League Setup → Survivor Rules opens this same screen in its card (hub/InlineSettingsEditor `survivor-rules`).
 * This route forwards there, so a bookmark, a notification or an old link still lands on the rules.
 */
export default async function SurvivorSettingsPage({ params }: { params: Promise<{ leagueId: string }> }) {
  const { leagueId } = await params
  redirect(`/league/${encodeURIComponent(leagueId)}?view=settings&settingsPanel=survivor-rules`)
}
