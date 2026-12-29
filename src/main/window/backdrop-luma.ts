import { BrowserWindow, type WebContents } from 'electron'
import type { BackdropLumaGrid, BackdropLumaSampleRequest } from '@shared/ipc'

function isValidRequest(raw: unknown): raw is BackdropLumaSampleRequest {
  if (!raw || typeof raw !== 'object') return false
  const req = raw as Record<string, unknown>
  return (
    typeof req.x === 'number' &&
    Number.isFinite(req.x) &&
    typeof req.y === 'number' &&
    Number.isFinite(req.y) &&
    typeof req.width === 'number' &&
    Number.isFinite(req.width) &&
    req.width >= 2 &&
    typeof req.height === 'number' &&
    Number.isFinite(req.height) &&
    req.height >= 2
  )
}

/**
 * Captures the requested viewport region at low resolution and returns only a
 * compact perceptual luminance grid (0..255). Raw screenshot bytes never leave
 * the main process.
 */
export async function sampleBackdropLuma(
  sender: WebContents,
  raw: unknown
): Promise<BackdropLumaGrid | null> {
  if (sender.isDestroyed()) return null
  const win = BrowserWindow.fromWebContents(sender)
  if (!win || win.isDestroyed() || win.isMinimized()) return null
  if (!isValidRequest(raw)) return null

  const zoom = sender.getZoomFactor() || 1
  const [contentW, contentH] = win.getContentSize()
  const dipX = Math.max(0, Math.floor(raw.x * zoom))
  const dipY = Math.max(0, Math.floor(raw.y * zoom))
  const dipRight = Math.min(contentW, Math.ceil((raw.x + raw.width) * zoom))
  const dipBottom = Math.min(contentH, Math.ceil((raw.y + raw.height) * zoom))
  const dipW = dipRight - dipX
  const dipH = dipBottom - dipY
  if (dipW < 2 || dipH < 2) return null

  const cellSize = Math.min(
    32,
    Math.max(
      6,
      Math.round(
        typeof raw.cellSize === 'number' && Number.isFinite(raw.cellSize) ? raw.cellSize : 10
      )
    )
  )
  const cols = Math.min(64, Math.max(4, Math.ceil(raw.width / cellSize)))
  const rows = Math.min(96, Math.max(4, Math.ceil(raw.height / cellSize)))

  let image: Electron.NativeImage
  try {
    image = await sender.capturePage({ x: dipX, y: dipY, width: dipW, height: dipH })
  } catch {
    return null
  }
  if (image.isEmpty()) return null

  const resized = image.resize({ width: cols, height: rows, quality: 'good' })
  const bmp = resized.toBitmap({ scaleFactor: 1 })
  const totalPixels = Math.floor(bmp.length / 4)
  if (totalPixels <= 0) return null

  const luma = new Uint8Array(cols * rows)
  const toLuma = (offset: number) => {
    const b = bmp[offset]
    const g = bmp[offset + 1]
    const r = bmp[offset + 2]
    return Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)))
  }

  if (totalPixels === cols * rows) {
    for (let i = 0; i < luma.length; i += 1) {
      luma[i] = toLuma(i * 4)
    }
  } else {
    const scale = Math.sqrt(totalPixels / (cols * rows))
    const actualCols = Math.max(1, Math.round(cols * scale))
    const actualRows = Math.max(1, Math.floor(totalPixels / actualCols))
    for (let r = 0; r < rows; r += 1) {
      const srcRow = Math.min(actualRows - 1, Math.floor(((r + 0.5) / rows) * actualRows))
      for (let c = 0; c < cols; c += 1) {
        const srcCol = Math.min(actualCols - 1, Math.floor(((c + 0.5) / cols) * actualCols))
        luma[r * cols + c] = toLuma((srcRow * actualCols + srcCol) * 4)
      }
    }
  }

  return {
    x: dipX / zoom,
    y: dipY / zoom,
    width: dipW / zoom,
    height: dipH / zoom,
    cols,
    rows,
    luma
  }
}
