import { defineMessages } from '@/lib/i18n/messages'

/** The two headings of the "What runs itself" section, shared by both commissioner screens (hub/RunsItself.tsx). */
export const runsItselfHeadings = defineMessages({
  en: { done: 'What AllFantasy did this week', runs: 'What runs itself', on: (n: number) => `${n} on` },
  es: { done: 'Lo que hizo AllFantasy esta semana', runs: 'Lo que funciona solo', on: (n: number) => `${n} activas` },
})
