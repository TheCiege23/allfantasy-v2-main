'use client'

import { useState } from 'react'
import { csvRow, downloadTextFile } from '@/lib/commissioner-ui/utils/csv'

import { renderCommissionerChartImage, type ChartExportCell as ChartCell, type ChartImageLayout } from './commissionerChartImage'

/** Names from leagues and providers go into plain cells in Sheets and Excel. */
export function commissionerChartCsv(rows: readonly (readonly ChartCell[])[]) {
  return rows.map((row) => csvRow(row.map((cell) =>
    typeof cell === 'string' && /^[\s\uFEFF]*[=+@-]/.test(cell) ? "'" + cell : cell))).join('\r\n')
}

export function CommissionerChartExport({ chartId, filename, rows, layout }: {
  chartId: string
  filename: string
  rows: readonly (readonly ChartCell[])[]
  layout: ChartImageLayout
}) {
  const [image, setImage] = useState<'idle' | 'loading' | 'copied' | 'saved' | 'error'>('idle')

  async function copyImage() {
    const chart = document.getElementById(chartId)
    if (!chart) return
    setImage('loading')
    try {
      const title = chart.querySelector('h3, h4')?.textContent?.trim() ||
        (layout === 'rotisserie' ? 'Rotisserie category ranks' : 'Commissioner Hub')
      const canvas = renderCommissionerChartImage(title, layout, rows)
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

  return <div className="af-ch-visual-actions">
    <button type="button" className="af-btn af-btn--ghost" disabled={image === 'loading'} onClick={() => void copyImage()}>
      {image === 'loading' ? 'Preparing image…' : 'Copy chart image'}
    </button>
    <button type="button" className="af-btn af-btn--ghost"
      onClick={() => downloadTextFile(commissionerChartCsv(rows), filename + '.csv', 'text/csv;charset=utf-8')}>
      Download CSV
    </button>
    {image !== 'idle' && image !== 'loading' && <span role="status">
      {image === 'copied' ? 'Chart copied.' : image === 'saved' ? 'Chart downloaded.' : 'Could not prepare the image. Try again.'}
    </span>}
  </div>
}
