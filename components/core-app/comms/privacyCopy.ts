import { defineMessages } from '@/lib/i18n/messages'

/**
 * The DM and Huddle disclosures — one copy, shown wherever those conversations open (the comms
 * drawer and the league page's Messages tab). Trust copy that exists in two places drifts.
 */
export const chatPrivacyMessages = defineMessages({
  en: {
    huddle:
      'Private group conversation. Only members of this Huddle can read its messages. ' +
      'League rosters and trades are not automatically shared here.',
    dm:
      'AllFantasy DMs are separate from Sleeper and ESPN messages. We do not read them, mirror them, or send ' +
      'anything back to those platforms.',
  },
  es: {
    huddle:
      'Conversación grupal privada. Solo los miembros de este grupo pueden leer sus mensajes. ' +
      'Las plantillas y los intercambios de la liga no se comparten aquí automáticamente.',
    dm:
      'Los mensajes de AllFantasy son independientes de los de Sleeper y ESPN. No leemos ni copiamos los de esas ' +
      'plataformas, ni les enviamos nada.',
  },
})

export const HUDDLE_PRIVACY: string = chatPrivacyMessages.en.huddle
export const DM_PRIVACY: string = chatPrivacyMessages.en.dm
