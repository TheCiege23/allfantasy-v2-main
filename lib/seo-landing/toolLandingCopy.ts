import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import type { SportSlug, ToolConfig, ToolSlug } from '@/lib/seo-landing/config'

/**
 * The tool intro pages (/tools/<slug>, app/tools/[tool]) in the reader's language.
 *
 * ⚠ A PAGE IS IN ONE LANGUAGE. The frame ("What this tool does", "Who it's for") goes Spanish only for a
 * tool that has its own Spanish text in `TOOL_TEXT_ES`; every other tool's page stays English from top to
 * bottom instead of wearing Spanish headings over English paragraphs. Adding a tool here is all it takes.
 *
 * The English of a tool is `TOOL_CONFIG` itself, which search engines read; nothing here repeats it.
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

/** The parts of a tool's page that are written per tool. */
type ToolText = Pick<ToolConfig, 'title' | 'description' | 'headline' | 'benefitSummary' | 'examples'> & {
  faqs: NonNullable<ToolConfig['faqs']>
  /** What the related tools at the foot of this page are called. */
  relatedNames: Partial<Record<ToolSlug, string>>
}

const TOOL_TEXT_ES: Partial<Record<ToolSlug, ToolText>> = {
  'career-share': {
    title: 'Comparte tu trayectoria: textos de fantasy con Chimmy y recompensas | AllFantasy',
    description:
      'Crea con Chimmy textos para redes sobre tu nivel, tus intercambios, tu puesto en la liga, tus jugadores y tus fichajes de agentes libres. Carga tu informe dynasty, edita el texto y gana tokens por compartir.',
    headline: 'Comparte tu trayectoria',
    benefitSummary:
      'Convierte tus momentos de fantasy en textos listos para publicar: los escribe Chimmy, puedes sumar tu informe dynasty, se adaptan a cada red y compartir tiene recompensa cada día.',
    examples: [
      'Crea una publicación para presumir de tu nivel y tu XP en AllFantasy',
      'Genera textos para debatir intercambios, contar cómo vas en la liga, opinar de un jugador o celebrar un fichaje de agentes libres',
      'Copia o comparte un texto y gana un token al día dentro de AllFantasy',
    ],
    faqs: [
      {
        q: '¿Qué puedo crear aquí?',
        a: 'Hay cinco tipos de publicación: tu nivel, debate de un intercambio, puesto en la liga, valor de un jugador y fichaje de agentes libres.',
      },
      {
        q: '¿Tengo que cargar antes el informe dynasty?',
        a: 'No. El informe dynasty es opcional y se carga aparte, así que puedes crear un texto enseguida sin esperarlo.',
      },
      {
        q: '¿Cómo funcionan los tokens de recompensa?',
        a: 'Al copiar o compartir un texto queda registrada la recompensa del día, que puede darte un token diario.',
      },
    ],
    relatedNames: {
      'social-pulse': 'Social Pulse',
      'manager-compare': 'Comparar mánagers',
      'power-rankings': 'Power Rankings',
      'legacy-dynasty': 'Legacy y Dynasty',
    },
  },
}

export type ToolLandingText = ToolConfig & {
  /** The language the whole page is in: the reader's, or English when this tool has no translation yet. */
  language: 'en' | 'es'
  relatedNames?: ToolText['relatedNames']
}

/** Whether this tool's page can be in anything but English, so whether its language is worth asking for. */
export const isToolTranslated = (slug: ToolSlug): boolean => slug in TOOL_TEXT_ES

export function toolLandingText(config: ToolConfig, language: string | null | undefined): ToolLandingText {
  const text = language === 'es' ? TOOL_TEXT_ES[config.slug] : undefined
  return text ? { ...config, ...text, language: 'es' } : { ...config, language: 'en' }
}

export function sportLinkName(slug: SportSlug, language: string): string {
  return language === 'es' ? SPORT_LINK_ES[slug] : slug.replace(/-/g, ' ')
}

export const toolLandingFrame = (language: string) => messagesFor(toolLandingMessages, language)
