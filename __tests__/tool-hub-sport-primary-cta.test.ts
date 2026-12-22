// @vitest-environment node
/**
 * The hub's sport filter must keep the tool a sport's own primary button opens.
 *
 * NCAA basketball's primary button goes to /brackets. /brackets was removed from that sport's
 * `toolHrefs` so its landing page would not list one link twice, and the filter, which read
 * `toolHrefs` alone, then hid the Bracket Challenge card for the one sport it belongs to. The
 * nightly `tool-hub-click-audit` caught it as "No tools match these filters".
 */
import { describe, expect, it } from 'vitest'
import { SPORT_CONFIG } from '@/lib/seo-landing/config'
import { getToolSlugsForSport } from '@/lib/tool-hub/SportToolFilterResolver'
import { getToolsInCategory } from '@/lib/tool-hub/ToolHubService'

describe('tool hub sport filter and the sport primary button', () => {
  it('NCAA basketball still has a primary button to /brackets that toolHrefs does not repeat', () => {
    const config = SPORT_CONFIG['ncaa-basketball-fantasy']
    expect(config.primaryCta?.href).toBe('/brackets')
    expect(config.toolHrefs.map((entry) => entry.href)).not.toContain('/brackets')
  })

  it('the NCAA basketball filter includes Bracket Challenge', () => {
    expect(getToolSlugsForSport('ncaa-basketball-fantasy')).toContain('bracket-challenge')
  })

  it('NCAA basketball + the Bracket category is not empty', () => {
    const forSport = new Set(getToolSlugsForSport('ncaa-basketball-fantasy'))
    const visible = getToolsInCategory('bracket').map((tool) => tool.slug).filter((slug) => forSport.has(slug))
    expect(visible).toContain('bracket-challenge')
  })

  it('a sport with no bracket link does not gain the bracket tool', () => {
    expect(getToolSlugsForSport('fantasy-football')).not.toContain('bracket-challenge')
  })
})
