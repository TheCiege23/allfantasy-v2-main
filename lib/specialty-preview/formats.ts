/**
 * The public page for King of the Hill, /formats/king-of-the-hill.
 *
 * ✅ KING OF THE HILL IS LIVE (2026-12-23). It was a "coming soon" preview here while it had art and no engine
 * (audited 2026-10-18: only trade pricing for imported leagues, and two rule sets that disagreed). The owner then
 * settled the rules and the engine was built: lib/king-of-the-hill (crown, bonus, drops to FAAB waivers, playoff
 * champion), creatable in the wizard for all seven sports as a Redraft or Keeper league. So this page now states
 * the rules, and it takes them from `kingOfTheHillRuleLines`, the same lines the create screen and League
 * Settings show. Never write a rule here by hand: a second copy drifts from the engine.
 *
 * The page stays at /formats/king-of-the-hill because every link to it already points here. Pirate went the
 * other way when it shipped (#2852): /formats/pirate 308s to /league-types/pirate (next.config.js).
 */

import { KOTH_PUBLIC_BONUS_LINE } from '@/lib/king-of-the-hill/creation'
import { KOTH_DEFAULT_RULES, kingOfTheHillRuleLines } from '@/lib/king-of-the-hill/rules'

type SpecialtyPreviewSlug = 'king-of-the-hill'

type SpecialtyPreviewPoint = {
  /** Public path of a 64px status icon, when the art set has one that fits. */
  icon?: string
  label: string
  body: string
}

export type SpecialtyPreviewFormat = {
  slug: SpecialtyPreviewSlug
  /** Concept id used elsewhere in the repo (`conceptCatalog.ts`). */
  conceptId: 'king_of_the_hill'
  /** Key into the shared shell's SPECIALTY_THEMES (components/league/specialty/theme.ts). */
  shellFormat: 'koth' | 'pirate'
  name: string
  art: { banner: string; emblem: string }
  tagline: string
  points: SpecialtyPreviewPoint[]
  /** The season in order, with the default rules, from the engine's own description. */
  rules: string[]
  /** What AllFantasy genuinely does for this format today, so the page never overstates. */
  today: string
  /** Opens the create-a-league wizard with this format picked (lib/create-league-v2/requestedFormat.ts). */
  createHref: string
}

export const KOTH_PUBLIC_BASE_LINE = 'A Redraft or Keeper league with a crown: you pick which when you create it, and one team wears the crown each week.'

export const SPECIALTY_PREVIEW_FORMATS: Record<SpecialtyPreviewSlug, SpecialtyPreviewFormat> = {
  'king-of-the-hill': {
    slug: 'king-of-the-hill',
    conceptId: 'king_of_the_hill',
    shellFormat: 'koth',
    name: 'King of the Hill',
    art: { banner: '/specialty/koth/banner.svg', emblem: '/specialty/koth/emblem.svg' },
    tagline: 'One manager wears the crown. Everyone else is playing to take it.',
    points: [
      { icon: '/specialty/koth/icon-crown.svg', label: 'The crown', body: 'One team holds it at a time. The King scores a bonus every week they keep it, and league chat names the King each week.' },
      { icon: '/specialty/koth/icon-challenge.svg', label: 'The chase', body: 'When the King falls, the crown goes to that week’s highest scorer.' },
      { icon: '/specialty/koth/icon-defend.svg', label: 'The price', body: 'A King who loses the crown loses their best players of that week to waivers, where the whole league can bid on them.' },
    ],
    // The engine's lines for the default rules. Two are replaced, because this page is for every league: the
    // first names one base (Redraft or Keeper), and the third one sport's bonus.
    rules: kingOfTheHillRuleLines(KOTH_DEFAULT_RULES).map((line, i) => (i === 0 ? KOTH_PUBLIC_BASE_LINE : i === 2 ? KOTH_PUBLIC_BONUS_LINE : line)),
    today:
      'King of the Hill is live for NFL, NBA, NHL, MLB, college football, college basketball and soccer, as a Redraft or Keeper league. The commissioner picks the crown rule, the King’s bonus and what a dethroned King loses, and can change them in League Settings.',
    createHref: '/create-league?type=king_of_the_hill',
  },
}

export function getSpecialtyPreview(slug: string | null | undefined): SpecialtyPreviewFormat | null {
  if (slug === 'king-of-the-hill') return SPECIALTY_PREVIEW_FORMATS[slug]
  return null
}
