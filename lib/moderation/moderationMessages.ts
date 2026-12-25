import { defineMessages } from '@/lib/i18n/messages'
import { REPORT_REASON_LABELS, type ReportReason } from './shared'

const REASON_ES: Record<ReportReason, string> = {
  spam: 'Spam',
  harassment: 'Acoso o intimidación',
  hate_speech: 'Discurso de odio',
  violence: 'Violencia o amenazas',
  nudity: 'Desnudos o contenido sexual',
  self_harm: 'Autolesiones',
  impersonation: 'Se hace pasar por otra persona',
  other: 'Otra cosa',
}

/** Report and Block on one message, for the chats that do not use ChatMessageList. */
export const moderationMessages = defineMessages({
  en: {
    reasonLabel: (reason: ReportReason): string => REPORT_REASON_LABELS[reason],
    thisPerson: 'this person',
    optionsFor: (name: string) => `Message options for ${name}`,
    close: 'Close',
    why: 'Why report this?',
    blockAsk: (name: string) => `Block ${name}?`,
    message: 'Message',
    report: 'Report message',
    block: (name: string) => `Block ${name}`,
    reason: 'Reason',
    sendReport: 'Send report',
    blockBody: "You won't see their messages. They aren't told.",
    blockConfirm: 'Block',
    reported: 'Reported. We review reports within 24 hours.',
    done: 'Done',
    cancel: 'Cancel',
  },
  es: {
    reasonLabel: (reason) => REASON_ES[reason],
    thisPerson: 'esta persona',
    optionsFor: (name) => `Opciones del mensaje de ${name}`,
    close: 'Cerrar',
    why: '¿Por qué lo reportas?',
    blockAsk: (name) => `¿Bloquear a ${name}?`,
    message: 'Mensaje',
    report: 'Reportar mensaje',
    block: (name) => `Bloquear a ${name}`,
    reason: 'Motivo',
    sendReport: 'Enviar reporte',
    blockBody: 'No verás sus mensajes. No le avisaremos.',
    blockConfirm: 'Bloquear',
    reported: 'Reporte enviado. Revisamos los reportes en menos de 24 horas.',
    done: 'Listo',
    cancel: 'Cancelar',
  },
})
