# Gridsnap ↔ OFP: proof of concept

Converts floor plans between [Gridsnap](https://gridsnap.app)'s project file and
Open Floor Plan (OFP) 0.0.1, both ways, from the command line.

**Status: proof of concept.** Every output passes OFP's own checks or a
structural Gridsnap check. Diarmid has opened converted files in Gridsnap and
drawn three test plans in it to check the readings; every bug those found is
fixed (see "Checked in Gridsnap").

**Not made by Gridsnap.** This converter is written by the Open Floor Plan
project and published with the agreement of Gridsnap's maker. The conversion
happens here, outside Gridsnap: Gridsnap itself does not open or save OFP files.
Report faults in it here, not to Gridsnap.

Gridsnap publishes no documentation of its file format. This converter was worked
out from saved files, and in part by reading the JavaScript the Gridsnap editor
ships to every browser (read, never run, nothing copied), so some readings may be
wrong. Gridsnap's own sample files are not in this repository, and nor is anything
converted from them. Outputs go to `out/`, which git ignores.

## Running it

Node 22.18 or later. Nothing to install: the two dependencies are used by path,
each a git checkout pinned to one commit (`deps.mjs`), which must have no
local changes.

| Setting | Option | Environment | What |
|---|---|---|---|
| Spec | `--spec` | `OFP_SPEC` | An OpenFloorPlan checkout at the pinned commit, with its `node_modules` installed. Its `scripts/checks.mjs` and `examples/` are used. |
| Renderer | `--renderer` | `OFP_RENDERER` | The `packages/svg-renderer` folder of an ofp-converters checkout at the pinned commit, built (`dist/cli/main.js`). |
| Samples | `--samples` | `GRIDSNAP_SAMPLES` | A folder of Gridsnap files. Every `*.json` under it, recursively, is an input. |

```
node gridsnap/outreach.mjs                 # everything below, into gridsnap/out/
node gridsnap/cli.mjs to-ofp <in> <out>    # one Gridsnap file (project file or template response)
node gridsnap/cli.mjs to-gridsnap <in> <out>
node gridsnap/check-ofp.mjs <file>...      # OFP's checks: schema, references, rings
node gridsnap/check-gridsnap.mjs <file>... # structural check of a written Gridsnap file
node gridsnap/check-outline.mjs           # room outlines found from walls, against OFP's examples
node gridsnap/tools/same-json.mjs <a> <b>  # compare JSON files or folders after parsing
```

`npm test` runs `test.mjs`, which needs the spec and the samples.

**In a web page:** `src/convert.mjs` takes parsed JSON and returns the converted
document with a report as entries (`src/report.mjs`): what was left out, changed, or
kept for Gridsnap only, each with the OFP element it is about. Nothing in `src/`
needs Node; a test checks this.

Every command exits **0** pass, **1** fail, **2** did not run (a dependency
unset or not at its pin, no inputs, an unreadable input). Anything but 0 is a
failure.

`outreach.mjs` deletes and rebuilds `out/`:

- `out/from-gridsnap/<name>.ofp.json` and `<name>.svg`: each sample as OFP,
  drawn by the OFP renderer. `<name>` is the sample's path below the samples
  folder with `/` written as `--`.
- `out/from-ofp/<example>.gridsnap.json`: OFP's examples, to open in Gridsnap,
  each beside `<example>.svg`, the OFP original drawn, to compare with what
  Gridsnap shows.
- `out/SUMMARY.md`: the generated loss inventory, then each file's conversion
  report, check result and render notes, and a round-trip count test.

## What the renderings do not show

The OFP renderer used here draws every item (furniture, fittings) as a
labelled rectangle, not as a plan symbol, and fills a room only when the room
is styled, which these files are not. **Neither is a loss in the OFP data**: the
item types, sizes and rooms are in the `.ofp.json` files.

## What is lost, each way

### Gridsnap → OFP

Nothing is dropped silently. Every key on every element is either mapped to OFP,
or copied verbatim into that element's `extensions.gridsnap`, or left out and
reported. `outreach.mjs` checks this by reading the output, and fails if any
value is unaccounted for.

**Mapped:** walls (with corner and T-junction connections), doors, windows,
areas as rooms (outline as `derived.polygon`, label position as `point`),
furniture as items (Gridsnap's kind as `catalogId`, with an OFP `type` from a
table), labels, dimensions, storeys as levels. A glazed (curtain) wall gets
OFP's glass material. A window divided `v2` or `v3` gets 2 or 3 `leaves`
(the division itself also stays in the extension). Floor openings become OFP
floor openings on their level. Gridsnap's single `sliding` door slides across
a face of the wall (OFP `slidingFace`, on the side its `swing` names); its
`sliding-double` slides within the opening (OFP `sliding`). A pocket door has
no side in Gridsnap, and none is written.

**Stairs.** Straight, L (`l-right`, and mirrored `l-left`), U (`u`) and
spiral stairs, with landings or winders, become OFP staircases on their level, rising to the next level up
(Gridsnap leaves the top unset for that). Gridsnap stores a stair by its
footprint's center and rotation; at rotation 0 it rises up the screen from its
bottom step, first flight on the left, turning right (a mirrored L: first
flight on the right, turning left). OFP stores the center of
the bottom edge, the direction of travel and the segments: flights with their
risers and lengths, then right-angle landings or winders. A U's half turn is two
quarter turns. OFP draws a flight of n risers with n − 1 treads, so a flight
that Gridsnap ends on winders shows its treads a little deeper; the footprint is
the same. A floor opening Gridsnap links to a stair keeps the link. OFP has no
spiral: a spiral (which turns clockwise on screen going up, from a bottom step
below its center) is written as quarter-turn winders turning right round its
center, so its hand, start and rise are kept but it is drawn square; its size,
core and top landing stay in the extension ("spiral written as").

**Kept in `extensions.gridsnap` only, not drawn** (an OFP reader keeps them; the
renderer does not draw them). From the generated inventory in `out/SUMMARY.md`:

| Gridsnap element | Keys |
|---|---|
| file | `appearances` (the material library), `elevationDims`, `finishPalette`, `layers`, `optionName`, `savedViews` |
| floor | `ceilings`, `finishAreas`, `floorLayouts`, `roofs`, `sketches`, `slabs`, `terraces`, `wallCuts` (reported as "kept in extension only") |
| wall | `appearance` (face finishes), `glazing` (curtain wall detail) |
| door | `casing`, `faceAlign`, `finishes`, `frameDepth`, `frosted`, `glassFull`, `material`, `open`, `sill`, `tint` |
| window | `cillInside`, `cillOutside`, `division`, `faceAlign`, `finishes`, `frosted`, `material`, `tint` |
| area | `finish` (floor, wall and accent finishes, skirting) |
| furniture | `art`, `boiler`, `bowlMaterial`, `cabinet`, `corner`, `finishes`, `fridge`, `hood`, `island`, `light`, `showerGlass`, `stove`, `strip`, `tv` |
| dimension | `auto` |
| stair | a stair's other keys (`from`, `mirror`, finishes); `unconverted`: a stair of a form not converted, kept whole in its level's extension |

Also kept there by name: the file's `version`, `floorModel`, `groundLevel` and
`settings`; a floor's `slabThickness`; a door's `variant`, `swing` and `hinge`;
a window's `variant`; an area's `labelOffset` and `auto` (`null` where Gridsnap
had none); a dimension's `anchor1`, `anchor2` and `orientation`.

**Curved walls** are written straight, from end to end, with Gridsnap's
`bulge` kept in the extension. The report says which way and how far the wall
bows (for example "bows 0.5 m to its left"): a negative bulge bows to the left of start
to end, as OFP names sides. On a curved wall Gridsnap's `t` is a fraction of the arc, so an opening is
placed where its point on the arc projects onto the straight wall.

**Left out, and reported:**

- A floor's `underlay` (a traced image) and any `data:` URL: embedded images,
  possibly private ones (`floor.underlay` in 2 samples).

**Changed, and reported:**

- A room outline that doubles back on itself (Gridsnap writes a spike in 2
  areas of one sample) is cleaned so it passes OFP's ring check; Gridsnap's own
  points go in the extension ("outline cleaned").
- Files older than version 14 are read with version 14's field names; what
  `t`, `swing` and `hinge` meant before Gridsnap migrates them is unverified
  ("meaning of t, swing, hinge unverified").

### OFP → Gridsnap

Written as Gridsnap version 30, the first in which an item's `height` is its full
height (on opening an older file, Gridsnap adds the leg height of anything with
legs). Walls become centerlines (unequal left and
right widths move the line; where a person measures from is lost); joins
survive only as shared coordinates. From each element's `extensions.gridsnap`,
only `auto`, the absence of `labelOffset`, a room's original `points`, a
dimension's `orientation`, a unit's box and slab, and the forms Gridsnap gave its
furniture (`stove`, `hood`, `island` and the like) are read back, and a level's
`roofs`, `terraces`, `ceilings` and `slabs` without their finishes (from a file of
version 7 or later, and unless one follows another element); the report lists what
is not. The rest of a Gridsnap-made file's
extension is not restored.

Reported per file, as the conversion meets them:

- **Rooms without `derived.polygon`: outline found from the walls.** OFP
  bounds a room by the walls and separators around its point; Gridsnap stores
  the outline. The converter rasterises the level's walls at 10 mm (open walls,
  such as a balustrade, count, as OFP says; openings do not cut the raster),
  floods from the room's point and traces the result, simplified to 15 mm
  ("outline found from the walls"). Walls on lower levels that rise past
  this one's cut height count too. A room whose walls do not enclose its point is
  "open": no area, its name written as a Gridsnap label (the report says when
  the point lies in a wall instead). A hole inside a room (a free-standing
  column or balustrade) is lost, reported. Two rooms either side of a separator
  meet exactly on its line, as Gridsnap's own adjoining areas do (the editor's
  example apartment has four with shared edges and no wall between).
- **`auto`** (Gridsnap's "outline follows the walls"): written `true` on a
  room that walls alone enclose, and left out where a separator bounds it,
  since Gridsnap has no separators ("not bounded by walls alone; written
  without auto"). Gridsnap regenerates a room's outline from its walls when a
  wall is moved and released; in example 02 both rooms, bounded only by a
  separator, survive that and keep their names (checked by Diarmid). A room
  that came from Gridsnap keeps its own `auto`, or its absence.
- `separators`, `shapes`, `compasses`,
  `scaleBars`, `views`, `images`, `areas` and any other list not written:
  "not converted", with a count.
- Stairs: straight stairs (one whose top step is a flat landing, as SimpleDraw's
  are, as a single flight of the same length), Ls turning either way, Us turning right (with a middle
  flight or without), and
  quarter-turn winders turning right round one point ("written as a Gridsnap
  spiral"), all with square turns, are written as Gridsnap stairs; others "not
  converted". A stair rising past the next
  level gets Gridsnap's level `to` (unverified). A stair's `finish`,
  `treadFinish`, `baseHeight`, and `rise` without a `to`: lost, reported. A
  plan's floor opening keeps its own shape and is not linked to its stair, which
  is told to cut nothing (`opening: "none"`): an opening Gridsnap links to a stair
  follows the stair's whole footprint. A stair with no opening over it in the plan
  is left to Gridsnap, which cuts one, reported. A
  spiral that came from Gridsnap gets its size, core and landing back.
- Levels are written lowest first. Gridsnap ties them together: a level's
  height is that of the level below plus the lower level's wall height
  plus its own slab (the floor beneath it, Gridsnap's "floor thickness"). The converter
  keeps OFP's elevations and writes each slab as the gap left; where
  a level's height leaves no room, its wall height is cut to fit a 200 mm slab
  ("level wall height written as").
- A level's `offset` (OFP's side-by-side layout of levels): ignored.
- A door's OFP `sliding` (within the opening) with one leaf, or
  `slidingFace` with two: written as the nearest Gridsnap slider, reported.
- A wall with `construction: "open"` (a balustrade) is written as one of
  Gridsnap's railings (`guardings`, `src/railing.mjs`), pieces that meet as one
  line: glass as frameless panes, wood or metal as posts and a rail. Its color is
  lost, and Gridsnap has no setting for the gap between posts. One with a door or
  gate in it stays a solid wall. Going to OFP, a railing is an open wall for each
  straight piece, a solid parapet a low wall; one that follows a floor's edge has
  no line in the file and is kept in the extension only.
- Window operations other than side-hung, sliding and fixed (top-hung,
  vertical sliding, …): written as a casement.
- An opening anchored at the wall's end: folded into Gridsnap's `t`.
- A hosted item: written at its `derived.position` and `derived.rotation`,
  hosting lost (not converted if it has no position). A label with no position
  likewise.
- An item type with no Gridsnap kind: written as the nearest kind ("written
  as kind"); else, for floor lamps and `other`, a kind found from the item's
  name where Gridsnap has the same thing (pendant lights, spotlights, wall and
  ceiling lights, beams, carpets, mirrors, shelves, bedside tables, kitchen
  cabinets, hoods); else left out ("left out"), since a stand-in kind
  draws as something it is not (Gridsnap's `appliance` is a washing machine).
- Kitchens (`src/kitchen.mjs`): Gridsnap's kitchen units are whole ones, floor to
  worktop. A cabinet under a worktop takes the worktop's height. A sink, hob or
  dishwasher in a run becomes such a unit, at the run's depth, and the run is cut
  round it; other appliances only cut it. A sink, dishwasher or oven in an island
  becomes one of the island's units, its size and place across the island lost (an
  island holds no hob). An oven in a tall cabinet becomes one oven housing. An
  oven on the floor becomes a cooker.
- A window of 2 or 3 leaves becomes Gridsnap's `v2`/`v3` division; more are
  written as `auto`. A door's `sillHeight` is lost.
- A gate: written as a door. An item's `mirror`: lost.
- A dimension attached to an element (`of`): written free.
- A Gridsnap door or window variant this converter does not know (going to OFP):
  written as a swing door or a side-hung window, the variant kept in the
  extension.
- Not reported, always lost: metadata other than the name, display units,
  room `use`, tags, styles, opening insets, arches and open angles, finishes.

Example 04 (a shed base drawn with shapes) converts with its labels and
dimensions only.

## Checked in Gridsnap

All by Diarmid, on 2026-12-18 unless said otherwise. The versions named are commits
of this converter from before it was published here.

**OFP → Gridsnap: converted files opened in the editor.**

| File | Version opened | Result | Changed since? |
|---|---|---|---|
| `from-ofp/01-single-room.gridsnap.json` | ca37614 (and earlier, the analysis prototype's version) | "Looks good". Earlier, on the prototype's version: opens cleanly; walls join cleanly; the door is on the bottom wall near the left, hinged on its left jamb, opening into the room; "Bedroom 12.0 sqm"; the outline recomputes when a moved wall is released | No |
| `from-ofp/02-open-plan-flat.gridsnap.json` | d8d513c, 2026-12-18 (and ca37614, 5f7a674) | "Both 02 files look good": the rooms meet on the separator line with no gap. At ca37614 there was "a 20mm gap between the two room zones", since fixed. Earlier: Kitchen and Living room named, one level; both survive outline regeneration; the radiator, as a towel rail, runs along its wall | No |
| `from-ofp/03-two-level-house.gridsnap.json` | ca37614 (and 5f7a674) | "Looks good": one named room on each level, with the stair, the floor opening and both balustrade pieces (written as solid 900 mm walls). The 1st floor at +2.65 m was checked on the prototype's version | No |
| `from-ofp/04-basic-shed-base.gridsnap.json` | Never | — | Not worth showing: its shapes, compass and scale bar are lost |

**Gridsnap → OFP: plans drawn in Gridsnap to test the readings.** Diarmid
drew three plans to a request, noted what he set, labelled the plans, and
answered follow-up questions with screenshots. Each reading was compared with
this converter's OFP output, and every disagreement was fixed with a test.

| Plan | Checked against | Result |
|---|---|---|
| `drawn/sample1` (walls, doors, windows, curved wall, items, finishes) | His notes and on-screen labels, a plan image, crops of the sliding and pocket doors | 15 readings agree; 5 converter faults fixed (window divisions, curved-wall side, openings on a curved wall, the double sliding door, pocket-door sides) in 6f2fb7a, 0c4b397 and a9ce927 |
| `drawn/sample2` (four levels, six stairs, the sill pair) | His notes and labels, plan images of the ground and 1st floors | Levels, sills and stairs settled; level stacking and floor openings fixed in a9ce927; stairs converted in f170577 |
| `drawn/sample2b` (sample 2 with a mirrored L and a thicker 1st-floor slab) | His answers on the mirror, the slab and the spiral | Slab ownership, the mirrored L and the spiral's hand settled; converted in c168b8c |

**OFP's examples 05–08** were opened in Gridsnap by 2026-12-29. One fault found
there: the outline of example 05's living room ran behind the walls of its bay
window. That is fixed (corners of walls are now cut where
their faces meet); the fixed file has not been opened in Gridsnap.

No Gridsnap → OFP → Gridsnap round trip has been opened in Gridsnap. They
pass the round-trip count test, and the stairs a field-by-field test.

## Worktops

A Gridsnap counter, sink, integrated dishwasher or island includes its worktop,
and an island its seating overhang; OFP keeps the worktop apart (`src/worktop.mjs`).
On the way to OFP each unit loses its slab's thickness (30 mm, a waterfall
island's 60) and an island its overhang, and one worktop is written for each
straight run. A
stove is written as a cooker, with no worktop, so it ends a run; for one that
Gridsnap draws as a hob in a worktop, that is reported. The way back drops those
worktops and restores the units.

A plan that began as OFP: a cabinet under a worktop takes its height; an island
takes its worktop's size, and an overhang of 150 mm or more becomes seating on
that side, which Gridsnap draws 350 mm deep whatever the plan says. A worktop's
own outline and finish are lost, and one with no unit under it is not converted.
Not converted either way: a waterfall island's end panels, and units inside a
Gridsnap island (kept in the extension).

## Floors

Gridsnap lays a level's floor inside the closed loops of that level's own walls.
Where a room is not inside one, such as a mezzanine within the double-height walls
of the level below, the floor is written as a drawn slab (`drawnFloor` in
`src/room-outline.mjs`), which the level's floor openings cut. So is the
floor of an area outside an upper level's walls, such as a balcony. The walls rising
through a level bound its rooms too. A level's `footprint`, where it has one, is
its floor. Going to OFP, a stair that Gridsnap cuts its own hole for gets a floor
opening of its footprint, which the way back leaves to Gridsnap again.

## Corner units

OFP has no L-shaped unit. A counter or wall cabinet with `cabinet.corner` is
written as the block in the corner and a unit on each leg (`src/corner.mjs`), and
is one unit again on the way back. A sofa's chaise (`corner`) is kept in the
extension only: OFP gets the sofa without it.

## Heights Gridsnap keeps to itself

Each Gridsnap kind has a height of its own, and wall and ceiling fittings a height
they are mounted at: a wall cabinet hangs at 1.4 m, a pendant light at 2.05 m. A
file's `elevation` is on top of that, and `height` is stored only where it differs.
`BUILT_IN` in `src/kinds.mjs` holds these numbers for the common kinds: they are
added on the way to OFP and taken off on the way back.

## Read from the editor's code, not yet confirmed by a saved file

Automatic window panes (two above 1500 mm), a hob-only stove (`stove.style`),
the island's `units`, and the U stair with a middle flight (`layout.uLayout`,
`flightGap`). A window with no way of opening stored
is written to OFP as fixed when its panes are over 1200 mm wide or it starts within
100 mm of the floor: that is this converter's rule, not Gridsnap's, whose panel
calls such a window a casement.

## Known gaps

- **Room outlines from walls** (OFP → Gridsnap): checked on OFP's examples
  (`check-outline.mjs`), and on a three-sided bay. At a corner where three or more
  walls meet at an angle, an outline can still run a little behind a wall.
- **Stairs**: a U turning left and a mirrored spiral (Gridsnap's form for them
  is not yet read), a U with a gap between its flights, spirals of other than
  whole quarter turns, and turns other than 90 degrees. Spirals are drawn square.
- **Levels**: what Gridsnap does on opening a file whose levels do not add
  up is unverified (the converter never writes one).
- **Curved walls**: written straight, curve kept in the extension.
- **Old files (versions 5 and 6)**: field meanings above.
- **Label size**: read from Gridsnap's code; not yet checked against the editor.
