// The two frames, and the arithmetic between them.
//
// OpenCalque: millimetres, x right and y down the screen; rotations in degrees,
// clockwise on screen. An object is drawn in its own frame and placed by
// flipping its x (`flipX`), then rotating, then moving to its insertion point.
//
// OFP: metres, x right and y up; angles in degrees clockwise from 12 o'clock.
//
// Flipping y keeps the picture, so "clockwise as seen" and "left of the line as
// seen" mean the same in both: rotations carry over as the same number, and so
// do the names of sides.

export const roundTo = (value, step) => {
  const r = Math.round(value / step) * step
  const tidy = Number(r.toFixed(10))
  return Object.is(tidy, -0) ? 0 : tidy
}

// Lengths. OFP writers round to 0.1 mm (spec section 4.1); so does the reverse.
export const mToMm = (m) => roundTo(m * 1000, 0.1)
export const mmToM = (mm) => roundTo(mm / 1000, 0.0001)

export const toOfpPoint = ({ x, y }) => [mmToM(x), mmToM(-y)]
export const toOcPoint = ([x, y]) => ({ x: mToMm(x), y: mToMm(-y) })

// An angle reduced to [0, 360), to 0.001 degree.
export function angle(degrees) {
  const a = roundTo(((degrees % 360) + 360) % 360, 0.001)
  return a === 360 ? 0 : a
}

// OpenCalque's rotation: the usual matrix in y-down coordinates, which turns +x
// towards +y, clockwise on screen.
export function rotate(p, degrees) {
  if (!degrees) return { x: p.x, y: p.y }
  const r = (degrees * Math.PI) / 180
  const [c, s] = [Math.cos(r), Math.sin(r)]
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}

// A point of an object's own frame, placed on the drawing (OpenCalque's
// `applyTransform`).
export function place(p, { x, y, rotation = 0, flipX = false }) {
  const turned = rotate({ x: flipX ? -p.x : p.x, y: p.y }, rotation)
  return { x: turned.x + x, y: turned.y + y }
}

// The point of an object's own frame that `place` takes to `p`.
export function unplace(p, { x, y, rotation = 0, flipX = false }) {
  const back = rotate({ x: p.x - x, y: p.y - y }, -rotation)
  return { x: flipX ? -back.x : back.x, y: back.y }
}

export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y })
export const scale = (a, k) => ({ x: a.x * k, y: a.y * k })
export const dot = (a, b) => a.x * b.x + a.y * b.y
export const cross = (a, b) => a.x * b.y - a.y * b.x
export const length = (a) => Math.hypot(a.x, a.y)
export const unit = (a) => scale(a, 1 / length(a))

// The OpenCalque rotation that turns +x along a→b, on screen.
export const directionOf = (a, b) => angle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI)

// The right of travel along a unit direction on a y-down screen (OpenCalque's
// `perp`). In OFP's y-up frame the same point is still on the right as seen.
export const rightOf = (d) => ({ x: -d.y, y: d.x })

// OFP: the unit vector of an angle (section 4.3), and the angle of a vector.
export const ofpVector = (degrees) => [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
export const ofpAngleOf = ([dx, dy]) => angle((Math.atan2(dx, dy) * 180) / Math.PI)

// Colours: OpenCalque takes any CSS colour, OFP `#rrggbb`. Only hex colours
// are converted; others are left out, which the caller reports.
export function hexColour(css) {
  if (typeof css !== 'string') return undefined
  const s = css.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  if (/^#[0-9a-f]{8}$/.test(s)) return s.slice(0, 7)
  return undefined
}

export const isOfpId = (id) => typeof id === 'string' && /^[A-Za-z0-9_$.-]+$/.test(id)

// Text. OpenCalque places text by the left end of its first line's baseline,
// OFP by the centre of the text block. Neither file holds the font's metrics,
// so the block is estimated: each character 0.55 of the size wide, the
// baseline 0.35 of the size below a line's middle, lines 1.2 sizes apart.
export const TEXT_ADVANCE = 0.55
export const BASELINE_DROP = 0.35
export const LINE_SPACING = 1.2

// From the anchor of a text's first line (in its own frame: x along the line,
// y down) to the centre of its block.
export function textCentreOffset(text, size, align = 'left') {
  const lines = String(text).split('\n')
  const width = Math.max(...lines.map((l) => [...l].length)) * TEXT_ADVANCE * size
  const dx = align === 'center' ? 0 : align === 'right' ? -width / 2 : width / 2
  const dy = -BASELINE_DROP * size + ((lines.length - 1) * LINE_SPACING * size) / 2
  return { x: dx, y: dy }
}
