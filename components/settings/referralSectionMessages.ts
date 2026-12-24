import { defineMessages } from '@/lib/i18n/messages'

/** What Settings › Referrals says when something does not work. Its labels are in `settings.referral.*`. */
export const referralSectionMessages = defineMessages({
  en: {
    copyFailed: "Couldn't copy automatically — the text is selected, so copy it from the field.",
    claimFailed: "Couldn't redeem that reward. Please try again.",
    claimOffline: "Couldn't redeem that reward. Check your connection and try again.",
    alreadyClaimed: 'That reward was already claimed.',
    notReady: "That reward isn't ready to claim yet.",
    tooMany: 'Too many claims at once. Try again in a few minutes.',
  },
  es: {
    copyFailed: 'No se pudo copiar automáticamente. El texto está seleccionado: cópialo desde el campo.',
    claimFailed: 'No se pudo canjear esa recompensa. Inténtalo de nuevo.',
    claimOffline: 'No se pudo canjear esa recompensa. Revisa tu conexión e inténtalo de nuevo.',
    alreadyClaimed: 'Esa recompensa ya se canjeó.',
    notReady: 'Esa recompensa aún no se puede canjear.',
    tooMany: 'Demasiados canjes seguidos. Inténtalo de nuevo en unos minutos.',
  },
})

type Messages = (typeof referralSectionMessages)['en']

/** The redeem route answers in English sentences (lib/referral/RewardDistributionService). */
export function claimErrorText(m: { [K in keyof Messages]: string }, error: string | undefined): string {
  switch (error) {
    case 'Already claimed':
      return m.alreadyClaimed
    case 'Reward is not claimable yet':
      return m.notReady
    case 'Too many claims; try again shortly':
      return m.tooMany
    default:
      return m.claimFailed
  }
}
