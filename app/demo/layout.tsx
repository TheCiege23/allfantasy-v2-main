import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { DemoCoreShell } from '@/components/demo-league/DemoCoreShell'
import { demoRailItems } from '@/lib/demo-league/demoRail'
import { demoMetadata } from '@/lib/demo-league/demoTitle'

/*
 * The fallback title, for a demo page that does not set its own. It claims neither "live" nor
 * "finished week": this layout must not read the database (the per-format samples render without
 * one), so it cannot know. The pages that show the league set the true title themselves
 * (lib/demo-league/demoPageMetadata.ts).
 */
export const metadata: Metadata = demoMetadata('unknown')

const RAIL = demoRailItems()

/**
 * Every /demo page renders inside this layout, so the "Demo league — live sample data"
 * label cannot be forgotten on a new page (DemoCoreShell renders DemoBanner). What a page
 * shows never depends on who is looking: no demo page or loader reads a session. The frame alone does, in
 * the browser, to choose its way out: sign-up for a visitor, home and the import for someone signed in.
 */
export default function DemoLayout({ children }: { children: ReactNode }) {
  return <DemoCoreShell rail={RAIL}>{children}</DemoCoreShell>
}
