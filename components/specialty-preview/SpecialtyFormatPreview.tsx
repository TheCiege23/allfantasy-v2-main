import {
  SpecialtyActionButton,
  SpecialtyCard,
  SpecialtyFeed,
  SpecialtyHero,
  SpecialtyShell,
  spStyles,
} from '@/components/league/specialty/SpecialtyShell'
import type { SpecialtyPreviewFormat } from '@/lib/specialty-preview/formats'

/**
 * The public page for a specialty format, built on the shared specialty shell (components/league/specialty/).
 * King of the Hill is live, so the page states its rules (the engine's own lines, lib/king-of-the-hill/rules.ts)
 * and links straight into creating one.
 *
 * It deliberately has no countdown, no live mechanic panel and no signature moment: those need a real league's
 * data, and this page belongs to no league.
 */
export function SpecialtyFormatPreview({ format }: { format: SpecialtyPreviewFormat }) {
  return (
    <main data-format={format.slug} data-testid="specialty-format-preview" style={{ minHeight: '100vh', background: '#07080d' }}>
      <SpecialtyShell format={format.shellFormat}>
        <SpecialtyHero
          format={format.shellFormat}
          bannerSrc={format.art.banner}
          emblemSrc={format.art.emblem}
          emblemAlt={`${format.name} emblem`}
          chips={['Specialty format', 'Live now']}
          title={format.name}
          blurb={format.tagline}
        />
        <SpecialtyCard label="The idea" testId="specialty-preview-idea">
          <SpecialtyFeed items={format.points.map((p) => ({ id: p.label, icon: p.icon, title: p.label, sub: p.body }))} />
        </SpecialtyCard>
        <SpecialtyCard label="How a season plays" aside={<span className={spStyles.prop}>Default rules</span>} testId="specialty-preview-rules">
          <ol style={{ margin: 0, paddingLeft: 20, listStyle: 'decimal', maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 8, color: '#c4c9db', fontSize: 14 }}>
            {format.rules.map((rule) => <li key={rule}>{rule}</li>)}
          </ol>
        </SpecialtyCard>
        <SpecialtyCard label="Today on AllFantasy" testId="specialty-preview-today">
          <p style={{ margin: 0, maxWidth: 680, color: '#c4c9db', fontSize: 14 }}>{format.today}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
            <SpecialtyActionButton action={{ label: `Create a ${format.name} league`, href: format.createHref, primary: true, testId: 'specialty-preview-create' }} />
            <SpecialtyActionButton action={{ label: 'My leagues', href: '/leagues' }} />
          </div>
        </SpecialtyCard>
      </SpecialtyShell>
    </main>
  )
}
