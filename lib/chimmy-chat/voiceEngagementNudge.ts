import { toast } from 'sonner'
import { chimmyShellMessages } from '@/lib/core-app/messages/chimmyShell'
import { messagesFor } from '@/lib/i18n/messages'

const SESSION_KEY = 'chimmy_voice_listen_nudge_v1'

/**
 * One gentle prompt per browser tab session when the user gets a substantive reply
 * but has voice toggled off — does not block or nag repeatedly.
 */
export function triggerChimmyVoiceListenNudge(params: {
  ttsAvailable: boolean
  voiceEnabled: boolean
  replyText: string
  /** True for premium gate, error, or upgrade CTA responses */
  skipForContent: boolean
  language?: string | null
}): void {
  const { ttsAvailable, voiceEnabled, replyText, skipForContent, language } = params
  if (!ttsAvailable || voiceEnabled || skipForContent) return
  const len = replyText.trim().length
  if (len < 160) return
  try {
    if (typeof sessionStorage === 'undefined') return
    if (sessionStorage.getItem(SESSION_KEY) === '1') return
    sessionStorage.setItem(SESSION_KEY, '1')
    const m = messagesFor(chimmyShellMessages, language)
    toast.message(m.nudgeTitle, {
      description: m.nudgeBody,
      duration: 7000,
    })
  } catch {
    /* ignore */
  }
}
