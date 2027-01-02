'use client'

import { prepareCanvasFonts } from '@/lib/fonts/prepareCanvasFonts'
import { useState, type RefObject } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { commissionerSnapshotMessages } from '@/lib/core-app/messages/commissionerSnapshot'
import { csvRow, downloadTextFile } from '@/lib/commissioner-ui/utils/csv'

import { renderCommissionerChartImage, renderCommissionerChartSvg, renderVisibleChartSvg, rasterizeChartSvg, type ChartExportCell as ChartCell, type ChartImageLayout } from './commissionerChartImage'

/** Names from leagues and providers go into plain cells in Sheets and Excel. */
export function commissionerChartCsv(rows: readonly (readonly ChartCell[])[]) {
  return rows.map((row) => csvRow(row.map((cell) =>
    typeof cell === 'string' && /^[\s\uFEFF]*[=+@-]/.test(cell) ? "'" + cell : cell))).join('\r\n')
}

export function CommissionerChartExport({ title, filename, rows, layout, plotRef }: {
  title: string
  filename: string
  rows: readonly (readonly ChartCell[])[]
  layout: ChartImageLayout
  plotRef?: RefObject<SVGSVGElement | null>
}) {
  const m = useMessages(commissionerSnapshotMessages)
  const [image, setImage] = useState<'idle' | 'loading' | 'copied' | 'saved' | 'error'>('idle')

  async function copyImage() {
    setImage('loading')
    try {
      await prepareCanvasFonts()
      const plot = plotRef?.current
      const canvas = plot ? await rasterizeChartSvg(renderVisibleChartSvg(title, plot)) : renderCommissionerChartImage(title, layout, rows)
      const png = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Chart image unavailable')), 'image/png'))
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
          setImage('copied')
          return
        } catch {
          // The browser can refuse clipboard access even with a user gesture.
        }
      }
      const url = URL.createObjectURL(png)
      const link = document.createElement('a')
      link.href = url
      link.download = filename + '.png'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      setImage('saved')
    } catch {
      setImage('error')
    }
  }

  return <details className="af-ch-export">
    <summary aria-label={m.exportChart + ' · ' + title}>{m.exportChart}</summary>
    <div className="af-ch-visual-actions">
      <button type="button" className="af-btn af-btn--ghost" disabled={image === 'loading'} onClick={() => void copyImage()}>
        {image === 'loading' ? m.preparingImage : m.copyChartImage}
      </button>
      <button type="button" className="af-btn af-btn--ghost"
        onClick={() => downloadTextFile(commissionerChartCsv(rows), filename + '.csv', 'text/csv;charset=utf-8')}>
        {m.downloadCsv}
      </button>
      <button type="button" className="af-btn af-btn--ghost"
        onClick={() => {
          const plot = plotRef?.current
          downloadTextFile(plot ? renderVisibleChartSvg(title, plot) : renderCommissionerChartSvg(title, layout, rows),
            filename + '.svg', 'image/svg+xml;charset=utf-8')
        }}>
        {m.downloadSvg}
      </button>
      {image !== 'idle' && image !== 'loading' && <span role="status">
        {image === 'copied' ? m.chartCopied : image === 'saved' ? m.chartDownloaded : m.imageFailed}
      </span>}
    </div>
  </details>
}
