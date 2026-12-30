// Gridsnap furniture kind <-> OFP item type.

export const KIND_TYPE = {
  sofa: 'sofa', 'corner-sofa': 'sofa', 'modular-sofa': 'sofa', 'sofa-compact': 'twoSeatSofa',
  armchair: 'armchair', 'lounge-chair': 'armchair', 'lounge-chair-framed': 'armchair', 'lounge-chair-tub': 'armchair',
  'coffee-table': 'coffeeTable', 'coffee-table-round': 'coffeeTable', 'coffee-table-tray': 'coffeeTable', 'coffee-table-stepped': 'coffeeTable',
  'side-table-cross': 'sideTable', 'side-table-cantilever': 'sideTable', sideboard: 'sideboard',
  'tv-bench': 'tvUnit', 'media-bench': 'tvUnit', tv: 'tv', 'shelving-grid': 'shelves', bookshelf: 'bookcase',
  'dining-table': 'diningTable', 'dining-table-stone': 'diningTable', 'dining-table-tapered': 'diningTable', 'dining-table-pedestal': 'diningTable', 'table-round': 'diningTable',
  chair: 'diningChair', 'shell-chair': 'diningChair', 'dining-chair-moulded': 'diningChair',
  'desk-chair-swivel': 'deskChair', 'office-chair': 'deskChair', desk: 'desk', 'desk-writing': 'desk', 'filing-cabinet': 'filingCabinet',
  'bed-double': 'doubleBed', 'bed-framed': 'doubleBed', 'bed-soft-headboard': 'doubleBed', 'bed-single': 'singleBed',
  'bed-cabinet': 'bedsideTable', 'bedside-box': 'bedsideTable', 'bedside-cabinet': 'bedsideTable',
  'drawer-chest': 'chestOfDrawers', dresser: 'chestOfDrawers', wardrobe: 'wardrobe', 'wardrobe-bay': 'wardrobe', 'tall-cabinet': 'cupboard',
  'kitchen-counter': 'kitchenCabinet', 'wall-cabinet': 'wallCabinet', 'cooker-hood': 'extractorHood', sink: 'kitchenSink',
  stove: 'rangeCooker', oven: 'oven', fridge: 'fridge', 'kitchen-island': 'kitchenIsland', 'kitchen-island-waterfall': 'kitchenIsland',
  'bar-stool': 'barStool', shelf: 'shelves', appliance: 'washingMachine', dishwasher: 'dishwasher', 'dishwasher-integrated': 'dishwasher',
  toilet: 'toilet', 'toilet-wall': 'toilet', shower: 'shower', 'shower-enclosure': 'shower', 'shower-tray': 'showerTray',
  bath: 'bath', 'bath-oval': 'bath', 'bath-round': 'bath', 'bath-back-to-wall': 'bath',
  basin: 'basin', 'basin-pedestal': 'basin', 'basin-counter': 'basin', 'basin-vessel': 'basin',
  'vanity-drawers': 'basin', 'vanity-single': 'basin', 'vanity-double': 'basin', 'vanity-counter': 'basin',
  'mirror-round': 'mirror', 'mirror-round-plain': 'mirror', 'mirror-rect': 'mirror', 'mirror-rounded': 'mirror',
  rug: 'rug', 'rug-round': 'rug', 'rug-runner': 'rug', doormat: 'rug',
  tree: 'tree', 'tree-conifer': 'tree', bush: 'shrub', hedge: 'shrub', 'flower-bed': 'plant', planter: 'plant', 'planter-trough': 'plant',
  'art-frame': 'picture', 'art-frame-mount': 'picture', 'art-canvas': 'picture', 'art-frame-round': 'picture',
  'art-frame-arch': 'picture', 'art-frame-classic': 'picture', 'art-frame-box': 'picture', 'art-canvas-float': 'picture'
}

// The height each kind is mounted at and its own height, in mm, where Gridsnap
// draws it from numbers of its own: a file stores `elevation` on top of the
// first, and `height` only where it differs from the second. Read from the
// editor's code. A kind not listed stands at 0, its height unknown here.
const BUILT_IN = {
  'kitchen-counter': [0, 900], sink: [0, 900], stove: [0, 900], 'dishwasher-integrated': [0, 900], 'kitchen-island': [0, 900], 'kitchen-island-waterfall': [0, 900],
  'wine-cooler': [0, 900], dishwasher: [0, 850], appliance: [0, 850], oven: [0, 2100], 'tall-cabinet': [0, 2100], fridge: [0, 1800], 'wall-cabinet': [1400, 700],
  wardrobe: [0, 2100], bookshelf: [0, 2000], shelf: [0, 1800], 'tv-bench': [0, 500], tv: [0, 750], 'bed-cabinet': [0, 500], dresser: [0, 780],
  toilet: [0, 800], bath: [0, 550], shower: [0, 1950], basin: [300, 550], 'basin-counter': [0, 870], 'basin-vessel': [0, 1010],
  'vanity-drawers': [0, 550], 'vanity-double': [0, 550], 'vanity-single': [0, 340], 'vanity-counter': [0, 460],
  'mirror-rect': [0, 800], 'mirror-rounded': [0, 800], 'art-frame': [0, 700], 'art-frame-mount': [0, 700], 'art-canvas': [0, 800],
  'pendant-light': [2050, 200], 'ceiling-light': [2620, 80], downlight: [2660, 40], 'light-strip': [1400, 8], beam: [2400, 300],
  'ventilation-unit': [1400, 700], 'heatpump-indoor': [2150, 300], 'electric-box': [1100, 600], 'electric-box-flush': [1100, 600]
}
// A cooker hood's height is its form's: a chimney to the ceiling, or to its wall duct, or a unit in a cabinet.
const hoodHeight = hood => hood?.style === 'integrated' ? 600 : hood?.duct === 'wall' ? 320 : 900
export function builtIn (kind, options = {}) {
  if (kind === 'cooker-hood') return { base: 1500, height: hoodHeight(options.hood) }
  const [base, height] = BUILT_IN[kind] ?? [0, undefined]
  return { base, height }
}

// How high the legs of a legged kind are, in mm, before any `height`: the
// underside of its seat or top. Before file version 30 a legged kind's `height`
// was measured from there; Gridsnap adds it on opening such a file.
export const FULL_HEIGHT_VERSION = 30
export const LEGS = {
  'dining-table': 650, 'table-round': 700, desk: 660, 'coffee-table': 300, 'coffee-table-round': 400,
  chair: 380, 'shell-chair': 380, 'office-chair': 430, bench: 400, 'bar-stool': 764
}

// A representative kind per OFP type, for OFP -> Gridsnap: the first kind the
// table maps to that type, plus stand-ins for OFP types no Gridsnap kind maps to.
export const TYPE_KIND = {}
for (const [k, t] of Object.entries(KIND_TYPE)) TYPE_KIND[t] ??= k
Object.assign(TYPE_KIND, {
  tvStand: 'tv', fridgeFreezer: 'fridge', stovetop: 'stove', kingBed: 'bed-double', bed: 'bed-double', cotBed: 'bed-single',
  // Gridsnap has no radiator; its towel rail is the nearest wall-hung heating
  // fitting, and its 'appliance' draws as a washing machine.
  radiator: 'towel-rail', tumbleDryer: 'appliance', gardenTable: 'dining-table',
  // Gridsnap has no single wall shelf; its shelving unit, a shelf's height, is a board.
  wallShelf: 'shelf', ottoman: 'bench', uprightPiano: 'sideboard'
})

// For an item whose type has no Gridsnap kind (floor lamps, 'other'): a kind
// found from its name, where Gridsnap has the same thing. Otherwise the item is
// left out: a stand-in kind draws as something it is not (Gridsnap's
// 'appliance' is a washing machine), which reads as a bug.
export const NAME_KINDS = [
  [/pendant/i, 'pendant-light'],
  [/spot ?light|down ?light/i, 'downlight'],
  [/ceiling light|wall (up)?light/i, 'ceiling-light'],
  [/\bbeams?\b/i, 'beam'],
  [/\b(carpet|rug)\b/i, 'rug'],
  [/\bmirror\b/i, 'mirror-rect'],
  [/\bbedside table\b/i, 'bed-cabinet'],
  [/\bshelf\b/i, 'shelf'],
  [/\bkitchen cabinet\b/i, 'kitchen-counter'],
  [/\bhood\b/i, 'cooker-hood']
]
export const kindFromName = name => NAME_KINDS.find(([re]) => re.test(name ?? ''))?.[1]
