// Plain data: what each OpenCalque kind is in OFP, and the parameters it takes.
//
// The parameters are transcribed from OpenCalque 2.30.0 (MIT, see
// THIRD-PARTY-NOTICES.md): the kinds of packages/ext-architecture/src and of the
// data extensions in packages/warehouse/extensions. A kind's parameters are what
// its reader keeps; any value of the wrong type, or not among its options, is
// silently read as the default, so the writer must never produce one.

const num = (key, value) => ({ key, type: 'number', default: value })
const str = (key, value, options) => ({ key, type: 'string', default: value, ...(options ? { options } : {}) })
const bool = (key, value) => ({ key, type: 'boolean', default: value })
const list = (key) => ({ key, type: 'list', default: [] })

export const DOOR_TYPES = ['Single', 'Double', 'Sliding on wall', 'Double sliding on wall', 'Pocket', 'Sliding', 'Opening only']
export const WINDOW_TYPES = ['Casement', 'Tilt and turn', 'Fixed', 'Sliding']
const LEFT_RIGHT = ['Left', 'Right']
const RIGHT_LEFT = ['Right', 'Left']
const SLAB_TYPES = ['Ceiling opening', 'Ceiling slot, underside', 'Ceiling slot, top', 'Floor opening', 'Floor slot', 'Floor pit', 'Floor channel', 'Foundation opening']
const BASE_FRONTS = ['Doors', 'Drawers', 'Door and drawer', 'Oven', 'Dishwasher', 'None']
const STAIR_STRUCTURES = ['Solid', 'Slab', 'Stringers', 'Centre stringer', 'Cantilevered']
const CAPTION = [num('labelX', 0), num('labelY', 0)]

const stairParams = (steps, extra) => [
  num('width', 900), num('steps', steps), num('tread', 270), ...extra, num('height', 2700),
  str('goes', 'Up', ['Up', 'Down']), str('structure', 'Solid', STAIR_STRUCTURES), num('slab', 150),
  num('treadThickness', 40), num('nosing', 0), bool('numbered', false), num('cut', 0),
]

// Each kind:
//   role    what it becomes in OFP: 'item' (an element of `items`), or the name
//           of a converter rule ('opening', 'stair', 'compass', 'scaleBar',
//           'levelMark', 'worktop', 'floorOpening')
//   type    the OFP item type, for items
//   box     how its plan outline is found from its props, in its own frame:
//           ['corner', w, d] a box from (0, 0) to (w, d), its back at y 0;
//           ['centre', w, d] a box centred on the insertion point;
//           ['diameter', key] a circle centred on the insertion point.
//           w and d are param keys, or fixed millimetres
//   height  the param giving its height, where it has one
//   source  where the params were read, for checking them again
export const KINDS = {
  'arch.door': { label: 'Door',
    role: 'opening', source: 'ext-architecture/src/openings.ts',
    params: [num('width', 900), num('height', 2040), num('sillHeight', 0), str('type', 'Single', DOOR_TYPES),
      str('hinge', 'Left', LEFT_RIGHT), num('split', 50), num('angle', 90), num('leaves', 2), num('opened', 0),
      str('slide', 'Right', LEFT_RIGHT), bool('flip', false)],
  },
  'arch.window': { label: 'Window',
    role: 'opening', source: 'ext-architecture/src/openings.ts',
    params: [num('width', 1200), str('type', 'Casement', WINDOW_TYPES), num('panes', 2),
      str('glazing', 'Double', ['Single', 'Double', 'Triple']), num('height', 1250), num('sill', 50),
      num('sillHeight', 900), num('angle', 0), str('hinge', 'Left', LEFT_RIGHT), num('opened', 0),
      str('slide', 'Right', LEFT_RIGHT), bool('flip', false)],
  },
  'arch.wallopening': { label: 'Wall opening',
    role: 'opening', source: 'ext-architecture/src/breakthroughs.ts',
    params: [num('width', 300), num('height', 300), num('sillHeight', 1000), ...CAPTION],
  },
  'arch.stair': { label: 'Stair, straight', role: 'stair', source: 'ext-architecture/src/stairs.ts', params: stairParams(12, []) },
  'arch.stair.l': { label: 'Stair, L-shaped', role: 'stair', source: 'ext-architecture/src/stairs.ts', params: stairParams(14, [num('before', 7), str('turn', 'Right', RIGHT_LEFT)]) },
  'arch.stair.u': { label: 'Stair, U-shaped', role: 'stair', source: 'ext-architecture/src/stairs.ts', params: stairParams(16, [num('gap', 100), str('turn', 'Right', RIGHT_LEFT)]) },

  'arch.sofa': { label: 'Sofa',
    role: 'item', type: 'sofa', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/furniture.ts',
    params: [num('width', 1600), num('depth', 850), num('seats', 2)],
  },
  'arch.armchair': { label: 'Armchair',
    role: 'item', type: 'armchair', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/furniture.ts',
    params: [num('width', 850), num('depth', 850), num('seats', 1)],
  },
  'arch.sofa.corner': { label: 'Corner sofa',
    role: 'item', type: 'sofa', box: ['cornerSofa'], source: 'ext-architecture/src/furniture.ts',
    params: [num('length', 2600), num('returnLength', 1800), num('depth', 900), str('corner', 'Left', LEFT_RIGHT)],
  },
  'arch.chair': { label: 'Chair',
    role: 'item', type: 'diningChair', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/furniture.ts',
    params: [num('width', 450), num('depth', 480)],
  },
  'arch.desk': { label: 'Desk',
    role: 'item', type: 'desk', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/furniture.ts',
    params: [num('width', 1400), num('depth', 700)],
  },
  // No box of its own: its outline is what it draws, about 660 mm across round
  // (330, 370). An estimate read from its drawing code.
  'arch.officechair': { label: 'Office chair',
    role: 'item', type: 'deskChair', box: ['at', 330, 370, 660, 660], source: 'ext-architecture/src/furniture.ts',
    params: [],
  },
  // OFP has no column or post: one is an item of type "other" that says so.
  'arch.column': { label: 'Column',
    role: 'item', type: 'other', box: ['centre', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/column.ts',
    params: [str('shape', 'Rectangular', ['Rectangular', 'Round']), num('width', 300), num('depth', 300), num('diameter', 300), num('height', 2500)],
  },
  'arch.bedside': { label: 'Bedside table',
    role: 'item', type: 'bedsideTable', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/bedroom.ts',
    params: [num('width', 450), num('depth', 400), num('height', 550), num('drawers', 1)],
  },
  'arch.wardrobe': { label: 'Wardrobe',
    role: 'item', type: 'wardrobe', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/bedroom.ts',
    params: [num('width', 1200), num('depth', 600), num('height', 2200), num('doors', 2), str('opening', 'Hinged', ['Hinged', 'Sliding'])],
  },
  // Its counter's top is 850 mm above the floor (`top`) whatever its size; z
  // raises the whole basin.
  'arch.washbasin': { label: 'Washbasin',
    role: 'item', type: 'basin', box: ['corner', 'width', 'depth'], top: 850, source: 'ext-architecture/src/bathroom.ts',
    params: [num('width', 600), num('depth', 450), num('bowls', 1), str('below', 'None', ['None', 'Drawers', 'Doors']), bool('feet', false)],
  },
  'arch.toilet': { label: 'Toilet',
    role: 'item', type: 'toilet', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/bathroom.ts',
    params: [num('width', 380), num('depth', 700)],
  },
  'arch.showertray': { label: 'Shower tray',
    role: 'item', type: 'showerTray', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/bathroom.ts',
    params: [num('width', 900), num('depth', 900)],
  },
  'arch.bathtub': { label: 'Bathtub',
    role: 'item', type: 'bath', box: ['corner', 'length', 'width'], source: 'ext-architecture/src/bathroom.ts',
    params: [num('length', 1700), num('width', 750), num('rim', 60)],
  },
  'arch.fridge': { label: 'Fridge',
    role: 'item', type: 'fridge', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 650), num('doors', 1)],
  },
  'arch.fridge.american': { label: 'American fridge',
    role: 'item', type: 'fridgeFreezer', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 910), num('depth', 730), num('doors', 2)],
  },
  'arch.baseunit': { label: 'Base unit',
    role: 'item', type: 'kitchenCabinet', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 600), num('height', 900), bool('worktop', true),
      str('top', 'Nothing', ['Nothing', 'Sink', 'Hob']), num('sinkWidth', 600), num('bowls', 1),
      str('drainer', 'None', ['None', 'Left', 'Right']), num('hobWidth', 580), str('align', 'Centre', ['Left', 'Centre', 'Right']),
      num('inset', 50), str('fronts', 'Doors', BASE_FRONTS), list('sections'), num('doors', 1), num('drawers', 3),
      str('hinge', 'Left', LEFT_RIGHT)],
  },
  'arch.worktop': { label: 'Worktop',
    role: 'worktop', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 1200), num('depth', 650), num('thickness', 38), num('height', 900)],
  },
  'arch.radiator': { label: 'Radiator',
    role: 'item', type: 'radiator', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/heating.ts',
    params: [num('width', 800), num('depth', 100), num('height', 600), str('valve', 'Right', RIGHT_LEFT)],
  },
  'arch.slabopening': { label: 'Ceiling or floor opening',
    role: 'floorOpening', box: ['centre', 'width', 'length'], source: 'ext-architecture/src/breakthroughs.ts',
    params: [str('type', 'Ceiling opening', SLAB_TYPES), num('width', 300), num('length', 300), num('depth', 100), ...CAPTION],
  },
  'arch.compass': { label: 'Compass (north)',
    role: 'compass', source: 'ext-architecture/src/compass.ts',
    params: [num('size', 1200), str('letter', 'N')],
  },
  'arch.tallunit': { label: 'Tall unit',
    role: 'item', type: 'kitchenCabinet', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 600), num('height', 2150),
      str('contents', 'Oven and microwave', ['Oven and microwave', 'Oven', 'Fridge', 'Doors']), list('sections')],
  },
  'arch.washer': { label: 'Washing machine',
    role: 'item', type: 'washingMachine', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 600), num('height', 850)],
  },
  'arch.dryer': { label: 'Tumble dryer',
    role: 'item', type: 'tumbleDryer', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 600), num('height', 850)],
  },
  'arch.hood': { label: 'Range hood',
    role: 'item', type: 'extractorHood', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 500), str('style', 'Chimney', ['Chimney', 'Flat', 'Boxed']), num('chimney', 700)],
  },
  'arch.wallcabinet': { label: 'Wall cabinet',
    role: 'item', type: 'wallCabinet', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/kitchen.ts',
    params: [num('width', 600), num('depth', 350), num('height', 700), num('doors', 1), str('hinge', 'Left', LEFT_RIGHT),
      str('handles', 'Bar', ['Bar', 'Knob', 'None']), bool('ceiling', false)],
  },
  'arch.chest': { label: 'Chest of drawers',
    role: 'item', type: 'chestOfDrawers', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/bedroom.ts',
    params: [num('width', 800), num('depth', 450), num('height', 850), num('drawers', 4)],
  },
  'arch.sideboard': { label: 'Sideboard',
    role: 'item', type: 'sideboard', box: ['corner', 'width', 'depth'], height: 'height', source: 'ext-architecture/src/bedroom.ts',
    params: [num('width', 1200), num('depth', 420), num('height', 640), num('doors', 3), str('fronts', 'Doors', ['Doors', 'Doors and drawers', 'Drawers'])],
  },
  'arch.chair.high': { label: 'High chair',
    role: 'item', type: 'barStool', box: ['corner', 'width', 'depth'], source: 'ext-architecture/src/furniture.ts',
    params: [num('width', 420), num('depth', 440), str('height', 'Counter', ['Counter', 'Bar']), bool('back', true)],
  },
  // Drawn as deep as its screen (and its foot), which its width sets: 60 mm
  // for a screen 1.2 m wide or more, less for a smaller one. An estimate read
  // from its drawing.
  'furn.tv': { label: 'Television',
    role: 'item', type: 'tv', box: ['corner', 'width', 60], source: 'warehouse/extensions/furniture.json',
    params: [num('width', 1230), bool('foot', false)],
  },
  'furn.table': { label: 'Table with chairs',
    role: 'item', type: 'diningTable', box: ['corner', 'length', 'width'], source: 'warehouse/extensions/furniture.json',
    params: [num('length', 1800), num('width', 900), num('seats', 6)],
  },
  'furn.bed': { label: 'Double bed',
    role: 'item', type: 'doubleBed', box: ['corner', 'width', 'length'], source: 'warehouse/extensions/furniture.json',
    params: [num('width', 1600), num('length', 2000)],
  },
  'furn.bed.single': { label: 'Single bed',
    role: 'item', type: 'singleBed', box: ['corner', 'width', 'length'], source: 'warehouse/extensions/furniture.json',
    params: [num('width', 900), num('length', 1900)],
  },
  'furn.shelf': { label: 'Shelving unit',
    role: 'item', type: 'shelves', box: ['corner', 'length', 'depth'], source: 'warehouse/extensions/furniture.json',
    params: [num('length', 2000), num('depth', 400), num('bays', 4)],
  },
  'out.tree': { label: 'Tree',
    role: 'item', type: 'tree', box: ['diameter', 'diameter'], height: 'height', source: 'warehouse/extensions/outdoor.json',
    params: [num('diameter', 4000), num('height', 6000)],
  },
  'out.car': { label: 'Car',
    role: 'item', type: 'other', name: 'Car', box: ['corner', 'length', 'width'], source: 'warehouse/extensions/outdoor.json',
    params: [num('length', 4500), num('width', 1800)],
  },
  'note.north': { label: 'North arrow',
    role: 'compass', source: 'warehouse/extensions/annotation.json',
    params: [num('size', 800)],
  },
  'note.scalebar': { label: 'Scale bar',
    role: 'scaleBar', source: 'warehouse/extensions/annotation.json',
    params: [num('length', 5000), num('divisions', 5), num('textSize', 150)],
  },
  'note.level.plan': { label: 'Level marker, plan',
    role: 'levelMark', source: 'warehouse/extensions/annotation.json',
    params: [str('level', '+0.00'), num('size', 300)],
  },
}

// The OFP item type each kind is written as, where it depends on its props.
export function itemTypeOf(kind, props) {
  if (kind === 'arch.sofa' && props.seats === 2) return 'twoSeatSofa'
  if (kind === 'furn.tv' && props.foot) return 'tvStand'
  return KINDS[kind]?.type ?? 'other'
}

// OFP item type → the kind it is written as, and the props that make it that.
// Types not listed have no kind: they are drawn as a labelled rectangle.
// A hob or a sink is a base unit with nothing under its worktop (fronts
// 'None'), as wide and deep as the appliance: the unit under it in the plan is
// an item of its own.
export const ITEM_KINDS = {
  kitchenCabinet: { kind: 'arch.baseunit' },
  kitchenIsland: { kind: 'arch.baseunit' },
  kitchenSink: { kind: 'arch.baseunit', props: { top: 'Sink', fronts: 'None' } },
  stovetop: { kind: 'arch.baseunit', props: { top: 'Hob', fronts: 'None' } },
  oven: { kind: 'arch.baseunit', props: { fronts: 'Oven' } },
  dishwasher: { kind: 'arch.baseunit', props: { fronts: 'Dishwasher' } },
  wallCabinet: { kind: 'arch.wallcabinet' },
  extractorHood: { kind: 'arch.hood' },
  washingMachine: { kind: 'arch.washer' },
  tumbleDryer: { kind: 'arch.dryer' },
  fridge: { kind: 'arch.fridge' },
  fridgeFreezer: { kind: 'arch.fridge.american' },
  sofa: { kind: 'arch.sofa', props: { seats: 3 } },
  twoSeatSofa: { kind: 'arch.sofa', props: { seats: 2 } },
  armchair: { kind: 'arch.armchair' },
  diningChair: { kind: 'arch.chair' },
  barStool: { kind: 'arch.chair.high', props: { back: false } },
  desk: { kind: 'arch.desk' },
  deskChair: { kind: 'arch.officechair' },
  bedsideTable: { kind: 'arch.bedside' },
  chestOfDrawers: { kind: 'arch.chest' },
  wardrobe: { kind: 'arch.wardrobe' },
  cupboard: { kind: 'arch.wardrobe' },
  sideboard: { kind: 'arch.sideboard' },
  tvUnit: { kind: 'arch.sideboard' },
  tv: { kind: 'furn.tv' },
  tvStand: { kind: 'furn.tv', props: { foot: true } },
  basin: { kind: 'arch.washbasin' },
  toilet: { kind: 'arch.toilet' },
  showerTray: { kind: 'arch.showertray' },
  shower: { kind: 'arch.showertray' },
  bath: { kind: 'arch.bathtub' },
  radiator: { kind: 'arch.radiator' },
  diningTable: { kind: 'furn.table' },
  gardenTable: { kind: 'furn.table' },
  bed: { kind: 'furn.bed' },
  doubleBed: { kind: 'furn.bed' },
  kingBed: { kind: 'furn.bed' },
  singleBed: { kind: 'furn.bed.single' },
  shelves: { kind: 'furn.shelf' },
  bookcase: { kind: 'furn.shelf' },
  tree: { kind: 'out.tree' },
}

// Item types whose kind is shared with others: written back, they come back as
// the kind's own type, which a loss line says.
export const MANY_TO_ONE = new Set(['kitchenIsland', 'kitchenSink', 'stovetop', 'oven', 'dishwasher', 'cupboard', 'tvUnit', 'shower', 'gardenTable', 'bed', 'kingBed', 'bookcase'])

// A few words for an OFP item type, as a person would say it: "kingBed" is
// "king-size bed". Types not listed are their name split into words.
const TYPE_WORDS = {
  kingBed: 'king-size bed', tv: 'television', tvUnit: 'TV unit', tvStand: 'television on a stand', stovetop: 'hob',
  kitchenSink: 'kitchen sink', fridgeFreezer: 'fridge-freezer', twoSeatSofa: 'two-seat sofa', cotBed: 'cot bed',
  shelves: 'set of shelves', other: 'other item',
}
export const typeWords = (type) => TYPE_WORDS[type] ?? String(type).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()

// "a" or "an" before a word, by its sound as far as its first letter tells.
export const article = (words) => (/^[aeiou]/i.test(words) && !/^(uni|use|eu|one)/i.test(words) ? `an ${words}` : `a ${words}`)

// Door types ↔ OFP opening kind, operation and leaves.
export const DOOR_OPERATIONS = {
  'Single': { kind: 'door', operation: 'swing', leaves: 1 },
  'Double': { kind: 'door', operation: 'swing', leaves: 2 },
  'Sliding on wall': { kind: 'door', operation: 'slidingFace', leaves: 1 },
  'Double sliding on wall': { kind: 'door', operation: 'slidingFace', leaves: 2 },
  'Pocket': { kind: 'door', operation: 'pocket', leaves: 1 },
  'Sliding': { kind: 'door', operation: 'sliding', glazed: true },
  'Opening only': { kind: 'doorway' },
}

// Door types that slide one way, which `slide` says (the others swing or part).
export const ONE_WAY_DOORS = new Set(['Sliding on wall', 'Pocket'])

// Door types whose `slide` says which way they open: the one-way ones, and a
// glazed sliding door, whose `slide` says which leaf moves and towards which jamb.
export const SLIDING_DOORS = new Set([...ONE_WAY_DOORS, 'Sliding'])

// OFP door operation → OpenCalque door type. Operations OpenCalque has no
// type for are drawn as the nearest one, and reported.
export function doorTypeOf(operation = 'swing', leaves = 1) {
  switch (operation) {
    case 'swing': return { type: leaves >= 2 ? 'Double' : 'Single' }
    case 'pocket': return { type: 'Pocket' }
    case 'sliding': return { type: 'Sliding' }
    case 'slidingFace': return { type: leaves >= 2 ? 'Double sliding on wall' : 'Sliding on wall' }
    // Garage doors. OpenCalque has none, and opens every swing door at least 5
    // degrees: its pocket door is a solid panel, shut, within the wall.
    case 'verticalSliding':
    case 'rollUp': return { type: 'Pocket', rising: true }
    default: return { type: leaves >= 2 ? 'Double' : 'Single', nearest: true }
  }
}

export const WINDOW_OPERATIONS = {
  'Casement': 'sideHung',
  'Tilt and turn': 'tiltAndTurn',
  'Fixed': 'fixed',
  'Sliding': 'sliding',
}

export function windowTypeOf(operation = 'fixed') {
  const exact = Object.entries(WINDOW_OPERATIONS).find(([, op]) => op === operation)
  // Top-hung, bottom-hung, pivot and sash windows do not swing across the plan:
  // the nearest OpenCalque type is a fixed window, never an open casement.
  return exact ? { type: exact[0] } : { type: 'Fixed', nearest: true }
}

// Hatching pattern → OFP material family. Patterns not
// listed fall back to the material's name, then to colour only.
export const PATTERN_MATERIALS = {
  Planks: 'wood', Herringbone: 'wood', Basketweave: 'wood', Wood: 'wood',
  Tiles: 'tile', Hexagons: 'tile',
  Bricks: 'brick',
  Concrete: 'concrete', Aggregate: 'concrete',
  Stone: 'stone', Marble: 'stone',
  Glass: 'glass',
  Steel: 'metal',
  Grass: 'grass',
  Gravel: 'gravel', Sand: 'gravel',
}

// OFP material name → the pattern written for it.
export const MATERIAL_PATTERNS = {
  wood: 'Planks', tile: 'Tiles', brick: 'Bricks', concrete: 'Concrete', stone: 'Stone',
  glass: 'Glass', metal: 'Steel', grass: 'Grass', gravel: 'Gravel', carpet: 'Dots',
}

// Material names that say what a material is where its pattern does not.
export const NAMED_MATERIALS = ['carpet', 'wood', 'tile', 'stone', 'concrete', 'brick', 'glass', 'metal', 'plaster']
