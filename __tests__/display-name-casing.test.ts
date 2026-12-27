import { describe, expect, it } from 'vitest'
import { betterCasedName, displayPlayName, repairHyphenCasing, tidyPlayerName } from '@/lib/player-match/displayNameCasing'
import { composePlayerIdentities } from '@/lib/core-app/playerIdentityCompose'

describe('repairHyphenCasing', () => {
  it('capitalises the letter after a hyphen', () => {
    expect(repairHyphenCasing('Jaxon Smith-njigba')).toBe('Jaxon Smith-Njigba')
    expect(repairHyphenCasing('Amon-ra St. Brown')).toBe('Amon-Ra St. Brown')
  })
  it('control: leaves correct names and lowercase particles after a SPACE alone', () => {
    expect(repairHyphenCasing('Jaxon Smith-Njigba')).toBe('Jaxon Smith-Njigba')
    expect(repairHyphenCasing('Kenneth van Lier')).toBe('Kenneth van Lier')
  })
})

describe('tidyPlayerName', () => {
  it('repairs the word-by-word casing one vendor sends', () => {
    expect(tidyPlayerName('James Cook Iii', 'NFL')).toBe('James Cook III')
    expect(tidyPlayerName('Ahmad Henderson ii', 'NCAAB')).toBe('Ahmad Henderson II')
    expect(tidyPlayerName('Dj Turner Ii', 'NFL')).toBe('DJ Turner II')
    expect(tidyPlayerName('Ej Horton Jr.', 'NFL')).toBe('EJ Horton Jr.')
    expect(tidyPlayerName('Will Mcdonald Iv', 'NFL')).toBe('Will McDonald IV')
    expect(tidyPlayerName("Ja'Shonte Wright-Mcleish", 'NCAAB')).toBe("Ja'Shonte Wright-McLeish")
    expect(tidyPlayerName('Stantley Thomas-oliver Iii', 'NFL')).toBe('Stantley Thomas-Oliver III')
  })
  it('repairs dotted initials and the letter after "O\'"', () => {
    expect(tidyPlayerName('C.j. Stroud', 'NFL')).toBe('C.J. Stroud')
    expect(tidyPlayerName('J.j. Mccarthy', 'NFL')).toBe('J.J. McCarthy')
    expect(tidyPlayerName('A.j. Green III', 'NFL')).toBe('A.J. Green III')
    expect(tidyPlayerName("Aidan O'connell", 'NFL')).toBe("Aidan O'Connell")
    expect(tidyPlayerName("O'cyrus Torrence", 'NFL')).toBe("O'Cyrus Torrence")
    expect(tidyPlayerName('Mark O’mahony', 'SOCCER')).toBe('Mark O’Mahony')
  })
  it('control: leaves names that are already right alone', () => {
    for (const name of ['James Cook III', 'DJ Moore', 'Al Horford', 'Bo Nix', 'Ty Johnson', 'Pita Vi', 'Mckinley Jackson', 'Patrick Mahomes II', 'Archie Roseman V', 'Christian McCaffrey', 'Amon-Ra St. Brown', 'C.J. Stroud', 'Jr. Clay', "Henry To'oto'o", "D'angelo Ponds", "De'Von Achane"]) {
      expect(tidyPlayerName(name, 'NFL')).toBe(name)
    }
  })
  it('leaves a hyphen alone outside football and college basketball, where a lowercase second half can be right', () => {
    expect(tidyPlayerName('Lee Hyun-jung', 'NBA')).toBe('Lee Hyun-jung')
    expect(tidyPlayerName('Lee Kang-in', 'SOCCER')).toBe('Lee Kang-in')
    expect(tidyPlayerName('Lee Kang-in')).toBe('Lee Kang-in')
  })
  it('returns a missing name as it is instead of throwing', () => {
    expect(tidyPlayerName(undefined as unknown as string, 'NFL')).toBeUndefined()
    expect(tidyPlayerName('', 'NFL')).toBe('')
  })
})

describe('betterCasedName / displayPlayName', () => {
  it('prefers the better-cased spelling of the same name, keeping the first on a tie', () => {
    expect(betterCasedName('Jaxon Smith-njigba', 'Jaxon Smith-Njigba')).toBe('Jaxon Smith-Njigba')
    expect(betterCasedName('Jaxon Smith-Njigba', 'Jaxon Smith-njigba')).toBe('Jaxon Smith-Njigba')
    expect(betterCasedName('A B', 'C D')).toBe('A B')
  })
  it('uses the canonical name only for a short form of the same person', () => {
    expect(displayPlayName('A.St', 'Amon-Ra St. Brown')).toBe('Amon-Ra St. Brown')
    expect(displayPlayName('Myers', 'Jason Myers')).toBe('Jason Myers')
    expect(displayPlayName('Courtland Sutton', 'Courtland Sutton')).toBe('Courtland Sutton')
    // Two different names: the play is the primary record.
    expect(displayPlayName('Josh Jobe', 'Somebody Else')).toBe('Josh Jobe')
    expect(displayPlayName('S.La', null)).toBe('S.La')
  })
})

describe('composePlayerIdentities — name no longer first-row-wins', () => {
  const row = (name: string) => ({ sleeperId: '9493', name, position: 'WR', team: 'SEA', sport: 'NFL', imageUrl: null })
  it('the better-cased spelling wins in either order', () => {
    expect(composePlayerIdentities([row('Jaxon Smith-njigba'), row('Jaxon Smith-Njigba')]).get('9493')!.name).toBe('Jaxon Smith-Njigba')
    expect(composePlayerIdentities([row('Jaxon Smith-Njigba'), row('Jaxon Smith-njigba')]).get('9493')!.name).toBe('Jaxon Smith-Njigba')
  })
  it('a lone mis-cased row is repaired too', () => {
    expect(composePlayerIdentities([row('James Cook Iii')]).get('9493')!.name).toBe('James Cook III')
    expect(composePlayerIdentities([row('Jaxon Smith-njigba')]).get('9493')!.name).toBe('Jaxon Smith-Njigba')
  })
})
