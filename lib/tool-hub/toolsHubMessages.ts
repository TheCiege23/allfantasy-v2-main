import { defineMessages } from '@/lib/i18n/messages'
import { TOOLS_HUB_DESCRIPTION, TOOLS_HUB_TITLE } from '@/lib/seo-landing/config'

/**
 * The Tools Hub's own headings and badges. The rest of the page is `toolsHub.*` in the shared catalog;
 * what each tool is called in Spanish is lib/seo-landing/toolTextEs.ts, so a card and the page it opens
 * share one name.
 */
export const toolsHubMessages = defineMessages({
  en: {
    title: TOOLS_HUB_TITLE,
    description: TOOLS_HUB_DESCRIPTION,
    trending: 'Trending tools',
    trendingBadge: 'Trending',
    quickLaunch: 'Quick launch',
    bestTool: 'Best tool for me',
    bestToolHint: 'Ask Chimmy which tool to use next based on your context.',
    badge: (badge: string): string => badge,
  },
  es: {
    title: 'Herramientas de fantasy: todas las herramientas y deportes | AllFantasy',
    description:
      'Todas las herramientas de fantasy de AllFantasy en un solo lugar: analizador de intercambios, mock drafts, agentes libres, simulaciones, Power Rankings, brackets y Chimmy, para siete deportes.',
    trending: 'Herramientas populares',
    trendingBadge: 'Popular',
    quickLaunch: 'Acceso rápido',
    bestTool: 'La mejor herramienta para mí',
    bestToolHint: 'Pregúntale a Chimmy qué herramienta te conviene ahora.',
    badge: (badge) => (badge === 'Live' ? 'En vivo' : 'Con Chimmy'),
  },
})
