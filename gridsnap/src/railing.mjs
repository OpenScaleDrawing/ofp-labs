// Railings and balustrades: Gridsnap's `guardings`, OFP's open walls.
//
// A guarding is a line of points, `material` `wood` (the default) or `steel` for
// posts and a rail, `glass` for frameless panes, `solid` for a parapet; 1100 mm high
// unless `height` says. OFP has one wall for each straight piece, joined at the
// corners: open, or an ordinary low wall for a parapet. Gridsnap has no setting for
// the gap between posts.

const DEFAULT_HEIGHT = 1100
const THICKNESS = { solid: 150 } // mm; the others are lines, given a rail's width
const RAIL = 50
const NEAR = 1 // mm, how far apart two ends may be and still meet

export const KEYS = ['id', 'type', 'points', 'material', 'height', 'thickness', 'skip']

// A guarding as OFP walls (without their level), `more` its other keys, kept for
// the way back; or null for one that follows a floor's edge and has no line of its own.
export function railingToOfp (g, more, { P, r4 }) {
  if (g.host || !(g.points?.length >= 2)) return null
  const material = g.material ?? 'wood', width = (material === 'solid' ? g.thickness ?? THICKNESS.solid : RAIL) / 2000
  const id = i => i ? `${g.id}.${i}` : String(g.id)
  const pieces = g.points.slice(1).map((q, i) => ({ i, p: g.points[i], q })).filter(({ i, p, q }) => !g.skip?.includes(i) && Math.hypot(q.x - p.x, q.y - p.y) >= 1)
  return pieces.map(({ i, p, q }, k) => ({
    id: id(k), start: P(p.x, p.y), end: P(q.x, q.y), leftWidth: r4(width), rightWidth: r4(width), height: r4((g.height ?? DEFAULT_HEIGHT) / 1000),
    ...(material === 'solid' ? {} : { construction: 'open', material: { material: material === 'steel' ? 'metal' : material } }),
    ...(pieces[k + 1]?.i === i + 1 ? { connections: [{ at: 'end', to: id(k + 1), toEnd: 'start' }] } : {}),
    extensions: { gridsnap: { guard: { ...more, ...(material !== 'solid' && g.thickness !== undefined ? { thickness: g.thickness } : {}) } } }
  }))
}

const MADE_OF = { glass: 'glass', wood: 'wood', metal: 'steel' }

// Whether an OFP wall is a railing in Gridsnap: an open one, unless a door or gate
// stands in it, which no guarding holds; or a parapet that came from one.
export const isRailing = (w, openings) => (w.construction === 'open' || !!w.extensions?.gridsnap?.guard) && !openings.some(o => o.wall === w.id)

// The guardings for one level's railings: pieces { w, a, b } (their ends in
// Gridsnap's mm), those alike that meet end to end joined into one line.
export function railingsToGridsnap (pieces) {
  const alike = w => JSON.stringify([w.construction, w.material?.material, w.height, w.leftWidth + w.rightWidth, w.extensions?.gridsnap?.guard])
  const meet = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) <= NEAR
  const lines = []
  const left = pieces.map(({ w, a, b }) => ({ w, points: [a, b] }))
  while (left.length) {
    const line = left.shift()
    for (let i = 0; i < left.length;) {
      const o = left[i], [s, e] = [line.points[0], line.points.at(-1)], [os, oe] = [o.points[0], o.points.at(-1)]
      if (alike(o.w) !== alike(line.w)) { i++; continue }
      if (meet(e, os)) line.points.push(...o.points.slice(1))
      else if (meet(e, oe)) line.points.push(...[...o.points].reverse().slice(1))
      else if (meet(s, oe)) line.points.unshift(...o.points.slice(0, -1))
      else if (meet(s, os)) line.points.unshift(...[...o.points].reverse().slice(0, -1))
      else { i++; continue }
      left.splice(i, 1); i = 0
    }
    lines.push(line)
  }
  return lines.map(({ w, points }) => {
    const solid = w.construction !== 'open', material = solid ? 'solid' : MADE_OF[w.material?.material] ?? 'steel'
    return {
      id: w.id, points, material, ...(w.height ? { height: Math.round(w.height * 1000) } : {}),
      ...(solid ? { thickness: Math.round((w.leftWidth + w.rightWidth) * 1000) } : {}), ...w.extensions?.gridsnap?.guard
    }
  })
}
