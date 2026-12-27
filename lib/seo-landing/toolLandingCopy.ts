import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { SportSlug, ToolConfig } from '@/lib/seo-landing/config'
import { TOOL_TEXT_ES } from '@/lib/seo-landing/toolTextEs'

/**
 * The tool intro pages (/tools/<slug>, app/tools/[tool]) in the reader's language.
 *
 * The frame ("What this tool does", "Who it's for") is here; what each tool says is `TOOL_CONFIG` in English,
 * which search engines read, and `TOOL_TEXT_ES` in Spanish.
 */
export const toolLandingMessages = defineMessages({
  en: {
    back: 'Back to Tools Hub',
    open: (tool: string) => `Open ${tool}`,
    install: 'Install AllFantasy app',
    what: 'What this tool does',
    who: "Who it's for",
    whoBody:
      'Fantasy players in redraft or dynasty leagues who want Chimmy-backed analysis, faster decisions, and league-context aware recommendations. Works across NFL, NBA, MLB, NHL, NCAA, and soccer.',
    sports: 'Supported sports',
    sportsBody: 'AllFantasy supports NFL, NHL, NBA, MLB, NCAA Basketball, NCAA Football, and Soccer.',
    faq: 'FAQ',
    related: 'Explore related tools',
    more: 'More from AllFantasy',
    moreBody: 'Sports App, Bracket Challenge, and Legacy dynasty tools in one platform.',
    home: 'Home',
    allTools: 'All tools',
  },
  es: {
    back: 'Volver a las herramientas',
    open: () => 'Abrir la herramienta',
    install: 'Instalar la app de AllFantasy',
    what: 'Qué hace esta herramienta',
    who: 'Para quién es',
    whoBody:
      'Para quienes juegan fantasy en ligas redraft o dynasty y quieren análisis de Chimmy, decisiones más rápidas y consejos que tienen en cuenta su liga. Sirve para NFL, NBA, MLB, NHL, NCAA y fútbol.',
    sports: 'Deportes disponibles',
    sportsBody: 'AllFantasy incluye NFL, NHL, NBA, MLB, baloncesto y fútbol americano de la NCAA, y fútbol.',
    faq: 'Preguntas frecuentes',
    related: 'Otras herramientas',
    more: 'Más de AllFantasy',
    moreBody: 'La app de deportes, el Bracket Challenge y las herramientas de Legacy y dynasty, en un solo lugar.',
    home: 'Inicio',
    allTools: 'Todas las herramientas',
  },
})

/** The sport links' names. In English they are the slug itself. */
const SPORT_LINK_ES: Record<SportSlug, string> = {
  'fantasy-football': 'fútbol americano',
  'fantasy-basketball': 'baloncesto',
  'fantasy-baseball': 'béisbol',
  'fantasy-hockey': 'hockey',
  'fantasy-soccer': 'fútbol',
  'ncaa-football-fantasy': 'fútbol americano NCAA',
  'ncaa-basketball-fantasy': 'baloncesto NCAA',
}

export type ToolLandingText = ToolConfig & {
  /** The language the whole page is in. */
  language: 'en' | 'es'
}

/** A tool's text in the reader's language: English is `TOOL_CONFIG`, Spanish is lib/seo-landing/toolTextEs.ts. */
export function toolLandingText(config: ToolConfig, language: string | null | undefined): ToolLandingText {
  return language === 'es'
    ? { ...config, ...TOOL_TEXT_ES[config.slug], language: 'es' }
    : { ...config, language: 'en' }
}

export function sportLinkName(slug: SportSlug, language: string): string {
  return language === 'es' ? SPORT_LINK_ES[slug] : slug.replace(/-/g, ' ')
}

export const toolLandingFrame = (language: string) => messagesFor(toolLandingMessages, language)
