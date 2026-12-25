import { defineMessages } from '@/lib/i18n/messages'

/** The poll card's own words. The question and its options are somebody's, and stay as written. */
export const chatPollMessages = defineMessages({
  en: {
    noVotes: 'No votes yet',
    votes: (n: number) => `${n} vote${n === 1 ? '' : 's'}`,
    yourVote: ', your vote',
    correctPick: ', correct pick',
    pickMany: ' · pick as many as you like',
    anonymous: ' · votes are anonymous',
    closed: ' · Closed',
    closes: (when: string) => ` · closes ${when}`,
    close: 'Close the poll',
  },
  es: {
    noVotes: 'Aún no hay votos',
    votes: (n) => `${n} ${n === 1 ? 'voto' : 'votos'}`,
    yourVote: ', tu voto',
    correctPick: ', acierto',
    pickMany: ' · elige todas las que quieras',
    anonymous: ' · los votos son anónimos',
    closed: ' · Cerrada',
    closes: (when) => ` · cierra: ${when}`,
    close: 'Cerrar la encuesta',
  },
})
