import { type JSX } from 'react'
import type { DemoName } from './help'

/**
 * The small animations inside the help cards: pure CSS, no library, no bitmaps — they act out
 * the one idea of "position and length trading off".
 *
 * Only the spots words convey poorly get one (size vs quality trading off, the index moving from
 * tail to head); for the rest a sentence is enough and an animation would be noise. Every demo is
 * aria-hidden: screen readers still get the two sentences above it.
 */
export function HelpDemo({ name }: { name: DemoName }): JSX.Element {
  if (name === 'faststart') {
    return (
      <div className="vcp__demo" aria-hidden="true">
        <div className="vcp__demo-file">
          <span className="vcp__demo-mdat">mdat · media data</span>
          <span className="vcp__demo-moov">moov</span>
        </div>
        <div className="vcp__demo-line">
          <span className="vcp__demo-play">{'▶'}</span>
          <span className="vcp__demo-cap">Index moved to the head: it plays while downloading</span>
        </div>
      </div>
    )
  }

  if (name === 'pixfmt') {
    return (
      <div className="vcp__demo" aria-hidden="true">
        <div className="vcp__demo-chroma vcp__demo-chroma--full">4:4:4</div>
        <div className="vcp__demo-chroma vcp__demo-chroma--half">4:2:0</div>
        <div className="vcp__demo-cap">One chroma layer stretched 2x: luma keeps every sample, chroma keeps one in two</div>
      </div>
    )
  }

  // crf: turn the knob toward "finer" and the file grows; toward "leaner" and it shrinks
  return (
    <div className="vcp__demo" aria-hidden="true">
      <div className="vcp__demo-line">
        <span className="vcp__demo-cap">Finer</span>
        <span className="vcp__demo-track">
          <span className="vcp__demo-knob" />
        </span>
        <span className="vcp__demo-cap">Leaner</span>
      </div>
      <div className="vcp__demo-bar">
        <span className="vcp__demo-fill" />
      </div>
      <div className="vcp__demo-cap">Size moves the opposite way</div>
    </div>
  )
}
