// Pieces of Sweet Home 3D's default furniture catalogue that the writer
// points at, by catalogue id and by the path of the model and icon inside the
// app. A file written this way carries no model: Sweet Home 3D finds each one
// in the catalogue every install has, as it does for its own demo homes.
//
// Only identifiers and paths are held here, as the default catalogue of
// Sweet Home 3D 7.6.1 lists them (`scripts/catalogue-check.mjs` checks them
// against an installed catalogue). No model, icon or other catalogue content
// is copied.

const RES = 'com/eteks/sweethome3d/io/resources/'
const piece = (id, model = `${id}.obj`, icon = `${id}.png`) => ({ catalogId: `eTeks#${id}`, model: RES + model, icon: RES + icon })

// How far a piece's front face lies behind the front of its own box, as a
// fraction of its depth: a handle or knobs stand proud of it. Measured from the
// model: the catalogue "Oven" (a microwave) has its door face at z 0.197 and its
// handle reaching 0.235, of a depth from -0.2425 to 0.235.
export const FACE_INSET = { 'eTeks#oven': (0.235 - 0.197) / (0.235 + 0.2425) }

// How high a piece's rim stands, as a fraction of its own height: the rest is
// its tap. An OFP sink or basin is as high as its rim, so that a sink unit is
// level with the counters beside it. Measured from the models: the sink runs
// from y -0.64 to 0.41716 with its worktop at 0.21, the washbasin from
// -0.990076 to 0.99733 with its rim at 0.59624.
export const RIM = {
  'eTeks#sink': (0.21 + 0.64) / (0.41716 + 0.64),
  'eTeks#washbasin': (0.59624 + 0.990076) / (0.99733 + 0.990076)
}

export const PIECES = Object.fromEntries([
  piece('bed140x190'), piece('bed90x190'), piece('crib'), piece('bedsideTable'), piece('wardrobe'), piece('dresser'),
  piece('bookcase'), piece('armchair'), piece('sofa'), piece('coffeeTable'), piece('table'), piece('chair'), piece('chair2'),
  piece('stool'), piece('desk'), piece('sink'), piece('washbasin'), piece('bath'), piece('shower'), piece('toiletUnit'),
  piece('dishwasher'), piece('clothesWasher'), piece('fridge'), piece('fridgeFreezer'), piece('oven'), piece('cooker'),
  piece('hood'), piece('kitchenCabinet'), piece('kitchenUpperCabinet'), piece('electricRadiator'), piece('flatTV'),
  piece('tvUnit'), piece('piano'), piece('plant'), piece('frame', 'frame/frame.obj'), piece('lamp'),
  piece('texturableBox', 'texturableBox/texturableBox.obj', 'box.png'),
  piece('door'), piece('doorFrame'), piece('garageDoor'), piece('frenchWindow85x200'), piece('doubleFrenchWindow126x200'),
  piece('window85x123'), piece('doubleWindow126x123'),
  piece('fixedWindow85x123'), piece('sliderWindow126x200'), piece('doubleHungWindow80x122'), piece('staircase'), piece('railing')
].map(p => [p.catalogId, p]))

// OFP item type -> catalogue id. A type not listed is written as the
// catalogue's plain box, at the item's size.
const TYPE_PIECE = {
  bed: 'bed140x190', doubleBed: 'bed140x190', kingBed: 'bed140x190', singleBed: 'bed90x190', cotBed: 'crib',
  bedsideTable: 'bedsideTable', sideTable: 'bedsideTable', wardrobe: 'wardrobe', cupboard: 'wardrobe',
  chestOfDrawers: 'dresser', sideboard: 'dresser', bookcase: 'bookcase', shelves: 'bookcase',
  armchair: 'armchair', sofa: 'sofa', twoSeatSofa: 'sofa', coffeeTable: 'coffeeTable',
  diningTable: 'table', gardenTable: 'table', diningChair: 'chair', deskChair: 'chair2', barStool: 'stool', ottoman: 'stool',
  desk: 'desk', kitchenSink: 'sink', basin: 'washbasin', bath: 'bath', shower: 'shower', showerTray: 'shower',
  toilet: 'toiletUnit', dishwasher: 'dishwasher', washingMachine: 'clothesWasher', tumbleDryer: 'clothesWasher',
  fridge: 'fridge', fridgeFreezer: 'fridgeFreezer', oven: 'oven', rangeCooker: 'cooker', stovetop: 'cooker',
  extractorHood: 'hood', kitchenCabinet: 'kitchenCabinet', kitchenIsland: 'kitchenCabinet', wallCabinet: 'kitchenUpperCabinet',
  radiator: 'electricRadiator', tvStand: 'flatTV', tvUnit: 'tvUnit', uprightPiano: 'piano',
  plant: 'plant', shrub: 'plant', tree: 'plant', picture: 'frame', floorLamp: 'lamp'
}
export const BOX = PIECES['eTeks#texturableBox']

export const forType = type => (TYPE_PIECE[type] ? PIECES[`eTeks#${TYPE_PIECE[type]}`] : undefined)

// A door or window by OFP kind, operation, leaves and glazing. The default
// catalogue has no solid double door and no glazed single door other than its
// French windows, so a glazed door of two or more swinging leaves is the
// double French window, and a glazed swinging door the French window; a solid
// door of two leaves is the door (the writer puts two side by side), and of
// more the double French window; a glazed sliding door is the slider window,
// which is door height.
export function forOpening (kind, operation, leaves = 1, glazed = false) {
  const id = kind === 'doorway' ? 'doorFrame'
    : kind === 'window'
      ? { sliding: 'sliderWindow126x200', verticalSliding: 'doubleHungWindow80x122', fixed: 'fixedWindow85x123' }[operation] ?? (leaves >= 2 ? 'doubleWindow126x123' : 'window85x123')
      : operation === 'verticalSliding' ? 'garageDoor'
        : operation === 'sliding' ? (glazed ? 'sliderWindow126x200' : 'door')
          : leaves >= 3 || (leaves === 2 && glazed) ? 'doubleFrenchWindow126x200' : glazed ? 'frenchWindow85x200' : 'door'
  return PIECES[`eTeks#${id}`]
}

// What a door or window piece is, from what a file encodes: its catalogue id
// and whether its hole starts at the floor (startsAtFloor). The default
// catalogue's door frames are doorways and its doors (garage door included,
// and every door piece in it has "door" in its id) doors; its French windows and slider window, which this writer
// uses for glazed doors as well as windows, are doors at the floor and windows
// above it; its other windows are windows wherever they are. A piece from
// another catalogue, or none, goes by the floor alone.
export const FLOOR_TOLERANCE = 0.02
// Whether a hole whose bottom is this high above the floor, in metres, starts
// at the floor: rounded to a tenth of a millimetre first, so the writer (from
// the sill) and the reader (from the piece it wrote) land on the same side.
export const startsAtFloor = bottom => Math.round(bottom * 10000) / 10000 <= FLOOR_TOLERANCE
// Whether the reader will take an opening the writer draws with this piece
// for the other of door and window (a door above the floor drawn as a French
// or slider window, a window at the floor drawn as the slider window).
export function flipsKind (op, piece, sill, hasSashes) {
  if (op.kind === 'doorway') return false
  return openingKind(piece.catalogId, startsAtFloor(sill), hasSashes) !== (op.kind === 'window' ? 'window' : 'door')
}
const DUAL_USE = /^eTeks#(frenchWindow|doubleFrenchWindow|sliderWindow)/
export function openingKind (catalogId, atFloor, hasSashes) {
  const id = /^eTeks#/.test(catalogId ?? '') ? catalogId : undefined
  if (id && /frame/i.test(id) && !hasSashes) return 'doorway'
  if (id && /door/i.test(id)) return 'door'
  if (id && !DUAL_USE.test(id)) return 'window'
  return atFloor ? 'door' : 'window'
}

// Doors whose leaves Sweet Home 3D can swing open (6.0 and later). Their
// models name each hinge `sweethome3d_hinge_N` and the leaf on it
// `sweethome3d_opening_on_hinge_N`; a `transformation` named after the hinge
// turns the leaf, in the model's own coordinates. What the writer needs of
// each model, measured from it in metres (x across, z out to the front): the
// frame's box, and for each leaf its hinge side, the centre of its hinges, and
// the outline round it on plan, so that the opened door's size comes out as
// Sweet Home 3D measures it. A few numbers, not the model, are kept.
export const HINGED = {
  'eTeks#door': {
    frame: [[-0.4575, 0.4575], [-0.0755, 0.0195]],
    leaves: [{
      hinge: 'sweethome3d_hinge_1', side: 'left', pivot: [-0.411, 0.0285],
      outline: [[-0.4125, -0.02], [0.248, -0.0766], [0.2848, -0.0777], [0.2997, -0.0777], [0.3293, -0.0767], [0.3574, -0.0714], [0.368, -0.0628], [0.4125, -0.02],
        [0.4125, 0.02], [0.368, 0.06], [0.3574, 0.0686], [0.3293, 0.0739], [0.2997, 0.0749], [0.2848, 0.0749], [0.248, 0.0738], [-0.4125, 0.02]]
    }]
  },
  'eTeks#frenchWindow85x200': {
    frame: [[-0.455, 0.455], [-0.275, -0.005]],
    leaves: [{
      hinge: 'sweethome3d_hinge_1', side: 'left', pivot: [-0.42305, 0.0025],
      outline: [[-0.415, -0.0027], [-0.398, -0.0475], [0.398, -0.0475], [0.415, -0.0027], [0.415, 0.0125], [0.3865, 0.0687], [0.3756, 0.0749], [-0.415, 0.0125]]
    }]
  },
  'eTeks#doubleFrenchWindow126x200': {
    frame: [[-0.455, 0.865], [-0.2742, -0.0042]],
    leaves: [{
      hinge: 'sweethome3d_hinge_1', side: 'left', pivot: [-0.42305, 0.003],
      outline: [[-0.415, -0.0027], [-0.398, -0.0475], [0.203, -0.0475], [0.22, -0.0175], [0.22, 0.0125], [0.1868, 0.0686], [0.176, 0.0749], [-0.415, 0.0125]]
    }, {
      hinge: 'sweethome3d_hinge_2', side: 'right', pivot: [0.83245, 0.003],
      outline: [[0.208, -0.0475], [0.808, -0.0475], [0.825, -0.0027], [0.825, 0.0125], [0.225, 0.0125], [0.208, -0.0175]]
    }]
  }
}

export const STAIRCASE = PIECES['eTeks#staircase']
// staircase.obj's top tread is 0.723 of the model's height; the rest is the
// handrail above it. (The catalogue's own size, 362.4 cm high, climbs 262 cm:
// a 250 cm level and a 12 cm floor.)
export const STAIRCASE_CLIMB = 0.723
// staircase.obj's handrail is on its right as one climbs (model +x).
export const RAILING = PIECES['eTeks#railing']
export const RAILING_LENGTH = 0.944 // the catalogue railing's own width, m
