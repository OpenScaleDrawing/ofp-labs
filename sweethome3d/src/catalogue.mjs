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

export const STAIRCASE = PIECES['eTeks#staircase']
// staircase.obj's top tread is 0.723 of the model's height; the rest is the
// handrail above it. (The catalogue's own size, 362.4 cm high, climbs 262 cm:
// a 250 cm level and a 12 cm floor.)
export const STAIRCASE_CLIMB = 0.723
// staircase.obj's handrail is on its right as one climbs (model +x).
export const RAILING = PIECES['eTeks#railing']
export const RAILING_LENGTH = 0.944 // the catalogue railing's own width, m
