import { chimmyRubricMessages } from '@/lib/core-app/messages/chimmyEvidence'
import { messagesFor } from '@/lib/i18n/messages'

const en = chimmyRubricMessages.en
const FIXED = (Object.keys(en) as Array<keyof typeof en>).filter((k) => typeof en[k] === 'string')

/**
 * One phrase of the confidence rubric (`lib/chimmy-chat/confidence-rubric.ts`) in the reader's language.
 * The rubric runs on the server and writes English; a phrase it did not write is shown as it came.
 */
export function rubricPhrase(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  const m = messagesFor(chimmyRubricMessages, language)
  const stop = english.endsWith('.') ? '.' : ''
  const text = stop ? english.slice(0, -1) : english
  const key = FIXED.find((k) => en[k] === text)
  if (key) return `${m[key] as string}${stop}`
  const referenced = /^(\d+) data sources? referenced$/.exec(text)
  if (referenced) return `${m.referenced(Number(referenced[1]))}${stop}`
  const model = /^model-reported confidence (raised|lowered) score by (\d+(?:\.\d+)?)$/.exec(text)
  if (model) return `${(model[1] === 'raised' ? m.modelRaised : m.modelLowered)(Number(model[2]))}${stop}`
  const past = /^past calls at this confidence were right (\d+)% of the time \((\d+) checked\), so the score was (raised|lowered) by (\d+(?:\.\d+)?)$/.exec(text)
  if (past) return `${m.pastCalls(Number(past[1]), Number(past[2]), past[3] === 'raised', Number(past[4]))}${stop}`
  return english
}

/** The whole rationale: the rubric's phrases joined with "; ". */
export function rubricRationale(english: string, language: string | null | undefined): string {
  if (language !== 'es') return english
  return english.split('; ').map((p) => rubricPhrase(p, language)).join('; ')
}
