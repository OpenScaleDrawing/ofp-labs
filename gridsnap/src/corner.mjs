// Gridsnap's L-shaped corner units.
//
// A counter or wall cabinet with `cabinet.corner` fills an L in its box: one leg
// along its back, the other along the side `corner` names, each as deep as an
// ordinary unit. OFP has no corner unit, so it is written as the block in the
// corner and a unit on each leg, each facing into the room. The block carries the
// box's size, from which the way back makes the one unit again.

const LEG = { 'kitchen-counter': 600, 'wall-cabinet': 350 }

// Gridsnap's x runs along the back and y towards it; its turn is clockwise on screen.
export const shift = (at, [lx, ly], r) => ({ x: at.x + lx * Math.cos(r) - ly * Math.sin(r), y: at.y + lx * Math.sin(r) + ly * Math.cos(r) })

// The parts of a corner unit as plain Gridsnap units, or null for any other
// furniture. The first part is the corner block.
export function cornerParts (it) {
  const corner = it.cabinet?.corner, leg = Math.min(LEG[it.kind] ?? 0, it.width, it.depth)
  if (!leg || (corner !== 'left' && corner !== 'right')) return null
  // Facing the unit its left is Gridsnap's positive x.
  const a = corner === 'left' ? 1 : -1, w = it.width - leg, d = it.depth - leg, r = it.rotation
  const part = (local, width, turn) => ({ ...shift(it, local, r), width, depth: leg, rotation: r + turn })
  const parts = [part([a * w / 2, d / 2], leg, 0)]
  if (w > 0) parts.push(part([-a * leg / 2, d / 2], w, 0))
  if (d > 0) parts.push(part([a * w / 2, -leg / 2], d, -a * Math.PI / 2))
  return parts
}

// The box of the corner unit whose block is `block` (in Gridsnap's numbers).
export function cornerBox (block, corner, { width, depth }) {
  const a = corner === 'left' ? 1 : -1
  return { ...shift(block, [-a * (width - block.depth) / 2, -(depth - block.depth) / 2], block.rotation), width, depth }
}
