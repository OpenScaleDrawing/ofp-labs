// Gridsnap's kitchen units carry their worktops: OFP's do not.
//
// A Gridsnap counter, sink, integrated dishwasher or island is measured to the top
// of its worktop and out to its edges. An OFP unit is the cabinet alone, with the
// worktop an element of its own over it. So on the way to OFP each unit loses its
// slab's thickness, an island its seating overhang, and a worktop is written over
// each straight run.

const SLAB = { 'kitchen-counter': 30, sink: 30, 'dishwasher-integrated': 30, 'kitchen-island': 30, 'kitchen-island-waterfall': 60 }
// How far a plain island's units stop short of its worktop on its seating side.
export const SEAT = 350
// A waterfall island's overhang, always at its back: its own setting within limits.
const WATERFALL = { overhang: 300, least: 150, panel: 18, carcass: 350 }
const TOUCH = 0.002 // m

export const slabOf = kind => SLAB[kind]

// The units of an island: { width, depth, dx, dy }, their size and the offset of
// their centre from the island's, in its own frame (x along its width, y to its
// back), or null for one with no overhang.
export function islandUnits (it) {
  let over = {}
  if (it.kind === 'kitchen-island-waterfall') {
    over = { back: Math.min(Math.max(0, it.depth - WATERFALL.panel - WATERFALL.carcass), Math.max(WATERFALL.least, it.island?.overhang ?? WATERFALL.overhang)) }
  } else if (it.kind === 'kitchen-island' && it.island?.seat) {
    const side = it.island.seat
    over = { [side]: Math.min(SEAT, 0.4 * (side === 'left' || side === 'right' ? it.width : it.depth)) }
  }
  const { left = 0, right = 0, front = 0, back = 0 } = over
  if (!(left + right + front + back)) return null
  // Gridsnap's left is the low end of its x axis, its back the high end of y.
  return { width: it.width - left - right, depth: it.depth - front - back, dx: (left - right) / 2, dy: (front - back) / 2 }
}

// Collects each unit's piece of worktop and joins those that run on in line.
export function worktopRuns () {
  const runs = []
  return {
    // centre in metres, y up; rotation in degrees, OFP's; top and thickness in metres.
    add (piece) { runs.push({ ...piece, of: [piece.of], rotation: ((piece.rotation % 180) + 180) % 180 }) },
    worktops (r4) {
      for (let joined = true; joined;) {
        joined = false
        for (let i = 0; i < runs.length && !joined; i++) for (let j = i + 1; j < runs.length && !joined; j++) {
          const run = join(runs[i], runs[j])
          if (run) { runs.splice(j, 1); runs[i] = run; joined = true }
        }
      }
      return runs.map(r => {
        const [u, v] = axes(r.rotation), corner = (x, y) => [r4(r.centre[0] + u[0] * x + v[0] * y), r4(r.centre[1] + u[1] * x + v[1] * y)]
        const w = r.width / 2, d = r.depth / 2
        return {
          id: `${r.of[0]}.worktop`, level: r.level, polygon: { outer: [corner(-w, -d), corner(w, -d), corner(w, d), corner(-w, d)] },
          elevation: r4(r.top), thickness: r4(r.thickness), extensions: { gridsnap: { of: r.of } }
        }
      })
    }
  }
}

const axes = deg => { const a = deg * Math.PI / 180; return [[Math.cos(a), -Math.sin(a)], [Math.sin(a), Math.cos(a)]] }

// Two pieces as one when they lie end to end in one line, equally deep, at one
// height and of one finish; else null.
function join (p, q) {
  const turn = Math.abs(p.rotation - q.rotation)
  if (p.level !== q.level || Math.min(turn, 180 - turn) > 0.1 || p.finish !== q.finish) return null
  if (Math.abs(p.depth - q.depth) > TOUCH || Math.abs(p.top - q.top) > TOUCH || Math.abs(p.thickness - q.thickness) > TOUCH) return null
  const [u, v] = axes(p.rotation), dx = q.centre[0] - p.centre[0], dy = q.centre[1] - p.centre[1]
  const along = dx * u[0] + dy * u[1], across = dx * v[0] + dy * v[1]
  if (Math.abs(across) > TOUCH || Math.abs(Math.abs(along) - (p.width + q.width) / 2) > TOUCH) return null
  const lo = Math.min(-p.width / 2, along - q.width / 2), hi = Math.max(p.width / 2, along + q.width / 2), mid = (lo + hi) / 2
  return { ...p, centre: [p.centre[0] + u[0] * mid, p.centre[1] + u[1] * mid], width: hi - lo, of: [...p.of, ...q.of] }
}
