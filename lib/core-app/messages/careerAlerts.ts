import { englishOrdinal, numberIn } from '@/lib/i18n/countText'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * The Career alerts, in each person's own language: a title won, a new award, a career-wins mark
 * (lib/core-app/careerMilestoneEvents.ts) and Tuesday's weekly story (lib/core-app/weeklyStoryNotify.ts).
 * The same words go to the bell, the phone and the email.
 */
const enN = numberIn('en')
const esN = numberIn('es')

export const careerAlertMessages = defineMessages({
  en: {
    titleWon: (league: string) => `You won ${league}`,
    titleBody: (season: number, record: string | null, ring: number) =>
      `${season} champion${record ? ` at ${record}` : ''}. That's the ${englishOrdinal(ring)} title of your career.`,
    awardTitle: (award: string, tier: string) => `New award: ${award} ${tier}`,
    winsTitle: (mark: number) => `${enN(mark)} career wins`,
    winsBody: (wins: number) => `You're at ${enN(wins)} wins across every finished season you've played.`,
    openAwards: 'See your awards',
    openCareer: 'See your career',

    storyTitle: 'Your weekly story is ready',
    storyBody: 'Every league, last week — one card at a time. Chimmy has a line for you.',
    storyOpen: 'Open your story',
  },
  es: {
    titleWon: (league) => `Ganaste ${league}`,
    titleBody: (season, record, ring) =>
      `Campeón de ${season}${record ? ` con ${record}` : ''}. ${ring === 1 ? 'Es el primer título' : `Es el título n.º ${ring}`} de tu trayectoria.`,
    awardTitle: (award, tier) => `Nuevo premio: ${award} ${tier}`,
    winsTitle: (mark) => `${esN(mark)} victorias en tu trayectoria`,
    winsBody: (wins) => `Llevas ${esN(wins)} victorias en total, contando todas tus temporadas terminadas.`,
    openAwards: 'Ver tus premios',
    openCareer: 'Ver tu trayectoria',

    storyTitle: 'Tu historia semanal está lista',
    storyBody: 'Todas tus ligas de la semana pasada, tarjeta por tarjeta. Chimmy también te dejó unas palabras.',
    storyOpen: 'Abrir tu historia',
  },
})
