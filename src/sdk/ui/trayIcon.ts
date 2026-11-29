/**
 * The tray badge icon.
 *
 * The Windows tray takes a bitmap and the main process cannot draw text, so this paints on a canvas in
 * the render side and hands runtime a PNG dataURL. dagogo uses it to show "how many got checked off today".
 */
export async function renderTrayIcon(
  text: string,
  options: { size?: number; done?: boolean } = {}
): Promise<string> {
  const size = options.size ?? 16
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2D context, cannot build the tray icon')

  const u = size / 16

  // base: a rounded square
  const r = 4.5 * u
  ctx.beginPath()
  ctx.roundRect(0, 0, size, size, r)
  ctx.fillStyle = options.done ? '#4d7a5e' : '#2e3a54'
  ctx.fill()

  // text: the done count, at most two digits
  const label = text.slice(0, 2)
  ctx.fillStyle = '#f0ece2'
  ctx.font = `600 ${Math.round(size * (label.length > 1 ? 0.52 : 0.66))}px "Segoe UI", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, size / 2, size / 2 + size * 0.04)

  return canvas.toDataURL('image/png')
}
