// What each item of OFP's examples should become in OpenCalque, and what it
// should come back as through to-ofp. Written down from the kind table before
// the writer existed, so that the round-trip test checks the writer against an
// intent rather than against its own output.
//
//   kind      the OpenCalque kind it is written as; null: no kind, drawn as a
//             labelled rectangle, and so not an item on the way back
//   back      the OFP type it comes back as; null: it does not come back
//   reported  whether its conversion is reported as a loss

export const EXPECTED_ITEMS = {
  '01-single-room': [],
  '02-open-plan-flat': [
    { id: 'cab-1', type: 'kitchenCabinet', kind: 'arch.baseunit', back: 'kitchenCabinet', reported: false },
    { id: 'sink-1', type: 'kitchenSink', kind: 'arch.baseunit', back: 'kitchenCabinet', reported: true },
    { id: 'fridge-1', type: 'fridgeFreezer', kind: 'arch.fridge.american', back: 'fridgeFreezer', reported: false },
    { id: 'table-1', type: 'diningTable', kind: 'furn.table', back: 'diningTable', reported: false },
    { id: 'sofa-1', type: 'sofa', kind: 'arch.sofa', back: 'sofa', reported: false },
    { id: 'rug-1', type: 'rug', kind: null, back: null, reported: true },
    { id: 'ctable-1', type: 'coffeeTable', kind: null, back: null, reported: true },
    { id: 'radiator-1', type: 'radiator', kind: 'arch.radiator', back: 'radiator', reported: false },
  ],
  '03-two-level-house': [],
  '04-basic-shed-base': [],
}
