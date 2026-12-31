import { defineMessages } from '@/lib/i18n/messages'

/** /league/[leagueId]/downsize: the old downsizing tool's address, which now says where teams are removed. */
export const removeTeamsGuideMessages = defineMessages({
  en: {
    title: 'Remove teams',
    hosted: 'Remove teams in League settings, under General › Number of teams. Their players and picks go into a dispersal draft for the teams that stay.',
    hostedWhen: 'It opens in the offseason: after the championship, until next season’s rookie draft starts.',
    hostedOther: 'Change the number of teams in League settings, under General. Do it before drafting: only empty seats can be removed.',
    openSettings: 'Open League settings',
    imported: (platform: string | null): string =>
      `This league runs on ${platform ?? 'another site'}. Remove the teams there, and AllFantasy picks up the change.`,
    back: 'Back to league',
    loading: 'Loading…',
    failed: 'We could not open this league. Try again.',
    retry: 'Try again',
    howTo: 'How to remove teams',
    howToHint: 'Remove the teams in League settings. That starts this draft for you.',
  },
  es: {
    title: 'Quitar equipos',
    hosted: 'Quita los equipos en la configuración de la liga, en General › Número de equipos. Sus jugadores y selecciones pasan a un draft de dispersión para los equipos que siguen.',
    hostedWhen: 'Se abre en la temporada baja: después del campeonato y hasta que empiece el draft de novatos de la próxima temporada.',
    hostedOther: 'Cambia el número de equipos en la configuración de la liga, en General. Hazlo antes del draft: solo se pueden quitar plazas vacías.',
    openSettings: 'Abrir configuración de la liga',
    imported: (platform: string | null): string =>
      `Esta liga se juega en ${platform ?? 'otro sitio'}. Quita los equipos allí y AllFantasy recogerá el cambio.`,
    back: 'Volver a la liga',
    loading: 'Cargando…',
    failed: 'No pudimos abrir esta liga. Inténtalo de nuevo.',
    retry: 'Reintentar',
    howTo: 'Cómo quitar equipos',
    howToHint: 'Quita los equipos en la configuración de la liga. Eso inicia este draft por ti.',
  },
})
