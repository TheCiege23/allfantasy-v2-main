import { describe, expect, it } from 'vitest'
import { clearLauncherOffset } from '@/components/core-app/comms/useLauncherClearance'

const bubble = { left: 322, right: 374, top: 710, bottom: 762 }
const action = (top: number, bottom: number) => ({ top, bottom, left: 200, right: 380 })

describe('chat launcher clearance', () => {
  it('moves above a dashboard link and the control directly above it', () => {
    expect(clearLauncherOffset(bubble, [action(650, 699), action(730, 770)])).toBe(-116)
  })

  it('does not move for an adjacent control or a cleared page', () => {
    expect(clearLauncherOffset(bubble, [{ ...action(710, 762), right: 310 }])).toBe(0)
    expect(clearLauncherOffset(bubble, [])).toBe(0)
  })

  it('uses the space below a remembered position near the header', () => {
    expect(clearLauncherOffset({ ...bubble, top: 90, bottom: 142 }, [action(86, 130)], 72, 760)).toBe(44)
  })

  it('keeps a dragged bubble outside reserved header and tab bar space', () => {
    expect(clearLauncherOffset(bubble, [action(0, 780)], 72, 780)).toBe(0)
  })
})
