import { designationText } from '@/lib/core-app/playerFinderCopy'

/** The feed writes "Out", "OUT" and "Suspension"; the Spanish is Player Finder's word for each. An abbreviation (IR, PUP) stays. */
export function injuryEs(status: string): string {
  const title = status.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
  const word = designationText(title, 'es')
  return word === title ? status : word
}
