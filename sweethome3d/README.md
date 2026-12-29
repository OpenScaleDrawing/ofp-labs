# Sweet Home 3D and OFP: proof of concept

Converters between [Sweet Home 3D](https://www.sweethome3d.com/) files and
[Open Floor Plan](https://github.com/OpenScaleDrawing/OpenFloorPlan) (OFP)
0.0.1, both ways. **A proof of concept, unsupported.** Plain Node.js modules,
no build step, no dependencies.

**The `.sh3d` the writer makes is not a zip.** It is a bare `Home.xml` whose
pieces each name a piece of Sweet Home 3D's default furniture catalogue, by
catalogue id and by the path of its model inside the app. Finding no zip,
Sweet Home 3D takes every model from its catalogue, as it does for its own
demo homes, so the file carries no model and shows the catalogue's furniture,
doors and windows. Diarmid saw this work in the app on 2026-12-18, in the
three demo files and in files written from Gridsnap templates (below).

**Opened in Sweet Home 3D 7.6.1** (Diarmid, 2026-12-18; table below). All
three demo files, written with catalogue pieces, opened and looked good, with
two remarks: example 03's balustrade was a solid wall (now the catalogue's
railing, seen right), and doors show closed in 3D. That was the converter:
it did not carry how far a door is open. Sweet Home 3D can show doors open
(since 6.0), and swinging doors are now written open by their `openAngle`
(never opened in the app yet). Apart from
that, the writer is checked only against the reader (`consistency`), so the
two could agree and both be wrong.

## Commands

Node 22.18 or later. Run from this folder.

```
node bin/sh3d-to-ofp.mjs <in.sh3d | Home.xml> [-o out.ofp.json]
node bin/ofp-to-sh3d.mjs <in.ofp.json> [-o out.sh3d]
npm test
npm run validate -- <file or folder>...
node scripts/consistency.mjs [--ofp <dir>]... [--sh3d <dir>]...
npm run demo [-- --no-render]
npm run local:demo-homes
npm run catalogue:check
```

Each converter writes its output and, beside it, `<name>.notes.txt`: what was
approximated or left out. Each exits 0 when it wrote, 2 when it could not
run.

| Command | Needs | From a clean clone, nothing set |
|---|---|---|
| `npm test` | nothing | runs and must pass: converters, zip, catalogue pieces, item types, room outlines, consistency over `test/fixtures/`, and the guards below. It does not validate against the OFP schema |
| `npm run validate` | `OFP_SPEC_DIR`: an OpenFloorPlan checkout with its `node_modules` | exits 2, "did not run" |
| `node scripts/consistency.mjs` | nothing | runs over `test/fixtures/`; exits 1 on any difference, 2 if an input folder is missing or empty |
| `npm run demo` | `OFP_SPEC_DIR`, and `OFP_RENDERER` unless `--no-render` | exits 2 naming what is missing |
| `npm run catalogue:check` | `SH3D_CATALOGUE`: `lib/Furniture.jar` of a Sweet Home 3D install (or its `DefaultFurnitureCatalog.properties`), read in place | exits 3, "SKIPPED", when it is not set, 2 when it cannot be read; 1 if any piece the writer names is missing or has another model path; otherwise 0, and lists the catalogue's pieces that the type rules leave as `other` |
| `npm run local:demo-homes` | `SH3D_SAMPLES_DIR` (a folder holding Sweet Home 3D's nine demo homes as `Home.xml` files), `OFP_SPEC_DIR`; `OFP_RENDERER` optional | exits 3, "SKIPPED", when the homes are not there; 0 only when all nine converted, validated and agreed |

Every check here has three outcomes: pass (0), fail (1), and did not run (2,
or 3 for the skipped demo homes). Anything but 0 is a failure.

`OFP_RENDERER` is the command-line entry (`dist/cli/main.js`) of the OFP SVG
renderer in `ofp-converters`, which is private for now: the committed SVGs
can be regenerated only with access to it. `demo/manifest.json` records the
renderer commit, the OpenFloorPlan commit, the Node version and the ajv used.

## What is in this folder

- `bin/`: the two converters, and `zip.mjs`, the command line's zip reader
  and writer (`node:zlib`).
- `src/`: `sh3d-to-ofp.mjs` and `ofp-to-sh3d.mjs` (the conversions),
  `ofp.mjs` (an OFP document read with the spec's defaults applied),
  `entries.mjs` (report entries, below), `room-outline.mjs`,
  `normalise.mjs` (world geometry, for comparisons),
  `catalogue.mjs` (the catalogue pieces the writer names: ids and paths
  only), `xml.mjs`, `geometry.mjs`, and `read-sh3d.mjs`, which reads a
  `.sh3d`'s `Home.xml` with web platform APIs only (below). Nothing in `src/`
  uses Node, so it all runs in a browser; `npm test` checks this.
- `scripts/`: `validate.mjs`, `consistency.mjs`, `demo.mjs`,
  `local-demo-homes.mjs`, `catalogue-check.mjs`.
- `test/`: `run.mjs` and hand-written fixtures. `test/fixtures/ofp/` holds
  OFP's examples 01–08 (see `NOTICE.md`) and small cases; `test/fixtures/sh3d/`
  holds hand-written Sweet Home 3D files.
- `demo/from-ofp/`: OFP's examples 01–03 converted to `.sh3d`, with notes, drawn
  before (`<example>.svg`) and after (`<example>.from-sh3d.svg`) a trip
  through `.sh3d`.

Example 04 (`04-basic-shed-base`) is **test only** (Diarmid, 2026-12-18): it
has no walls or rooms, so Sweet Home 3D shows nothing of it in 3D. `npm test`
still converts it, which keeps the drawing layer (shapes, dimensions, labels,
the compass) covered. It has no demo output.

**Sweet Home 3D's demo homes are not in this repository**, and nor is
anything converted from them. `npm run local:demo-homes` converts them on
your machine into `local/demo-homes/`, which git ignores. `npm test` fails if
a tracked file carries a marker of the demo homes, or if `local/` is not
ignored.

## Opened in Sweet Home 3D

Every check below is by Diarmid on 2026-12-18, in Sweet Home 3D 7.6.1 (the
free SourceForge download). A file with "not opened" in the last column has
changed since he looked.

| File | Opened, on which version | Result | As it is now |
|---|---|---|---|
| `test/fixtures/sh3d/ofp-test-1.sh3d` (hand-written zip, input to the reader) | this version | opens with no warnings; its door and window are the fixture's own box model, so they draw as blocks | opened (unchanged since) |
| `demo/from-ofp/01-single-room.sh3d` | `1d255eb` (our own generated models, corners meeting), then `f3f5e8d` (catalogue pieces) | opens; the four corners close; at `f3f5e8d` looks good | not opened |
| `demo/from-ofp/02-open-plan-flat.sh3d` | `1d255eb`, `cdc0863`, then `f3f5e8d` | first: looks good, but the worktop's top flickered and windows were grey; at `cdc0863`: "Windows in 02 look like glass now"; at `f3f5e8d` looks good | not opened |
| `demo/from-ofp/03-two-level-house.sh3d` | `1d255eb`, `cdc0863`, then `f3f5e8d` | first: 3D and stair look good, but the plan was empty and the door's head flickered; at `cdc0863`: "the plan is not empty this time"; at `f3f5e8d` looks good, except the balustrade was a solid wall, and doors are closed in 3D; at `cb251cb` (railings, OpenFloorPlan `3926ec8`): the two railings stand along the stairwell, and the 3D floor is cut only over the stair's top three quarters, as OFP's floor opening says | not opened |

Changed since Diarmid opened them: in all three, swinging doors are written
open by their `openAngle`; in 02, the rug, which has no colour, is shown
terracotta; in 03, the balustrade is a row of three railings, the front door
(glazed) is the catalogue's French window, and the stair is taller, so that its
top tread, not its handrail, reaches the floor above.

Since `cdc0863`, `2b9ec17` changed our generated windows to built-in glass
materials (never opened), and `f3f5e8d` superseded it: the writer names Sweet
Home 3D's own catalogue pieces (doors, windows, stair, furniture) in a `.sh3d`
that is a bare `Home.xml`, and writes no models. Diarmid opened the three demo
files at `f3f5e8d`.

Catalogue pieces by reference were also seen in two test files written from
Gridsnap templates, outside this repository. Both opened with the catalogue's furniture, doors and windows in
3D. A cooker then stood on the floor at hob height; that is since fixed (a
cooker is a `rangeCooker`).

Settled by these checks:

- Corners close when joined walls' ends meet where their centre lines cross.
- With levels, the file must name a selected level, or the plan is empty.
- Which side doors open to: our reader's reading of Sweet Home 3D's sashes
  matches the app's own plan of one of its demo homes for both of its
  swinging doors. The writer uses the same reading.
- A staircase's cut-out shows only in 3D. The plan of the level above draws the
  whole staircase over the floor whatever its cut-out (Sweet Home 3D's
  `PlanComponent` applies no cut-out to rooms or pieces), so a hole smaller
  than the stair looks like the whole stair there.
- Example 04 (drawing only) shows nothing in 3D, as expected. It is now test
  only (above).

## What is lost

### OFP → Sweet Home 3D

Absent OFP values take the spec's defaults before anything is written.

| OFP | Written as | Lost or approximated |
|---|---|---|
| levels | `level`; floor thickness = the gap to the level below's top (12 cm for the lowest) | `cutHeight`, `footprint`, `offset` (coordinates stay level-local) |
| walls | the centre line, its joined ends moved to where the centre lines cross; thickness, height, side colours (a face with no finish of its own takes the color of the wall's `material`, and comes back as that face's finish); corner joins on both walls. An open wall (`construction: "open"`) is the catalogue's railing along its centre line: a row of railings near the railing's own length (94.4 cm), grouped under the wall's id, when it is longer, since the railing stretches posts and all | which side the reference line was on (comes back centred); a nearly parallel corner (within about 2°), or one whose crossing is beyond 10 thicknesses, keeps its ends apart; what `material` and the finishes are made of; an open wall's joins, material, color and finishes; T-junctions; joins to separators; a third wall at one end |
| separators | nothing (they bound rooms) | the separator |
| openings | a door or window centred in the wall at the position measured from `anchor`, turned to it, as deep as the wall; outline; sashes for swing doors and side-hung windows; the catalogue's piece for the kind, operation, leaves and `glazed` (`forOpening` in `src/catalogue.mjs`): a glazed swing door of two or more leaves is the double French window, a solid one of two leaves two of the catalogue's doors side by side, one leaf wide each, the second mirrored so both hinge at the outer jambs, grouped under the opening's id, a glazed swing door the French window, a glazed sliding door the slider window, otherwise the door, door frame, garage door or window; a name, for people only (the reader does not read it). A swinging door is written open by its `openAngle` (default 90°) where the catalogue's model can open (the door and the two French windows: `HINGED` in `src/catalogue.mjs`): a `transformation` per hinge turns the leaf, and the piece is the box round the door with its leaf open, as Sweet Home 3D sizes it; a door of one leaf hinged at its end is the door mirrored, so its hinges are at that jamb | `anchor` (comes back measured from the start); operations other than swing, side-hung, fixed, sliding and vertical sliding (no sash; comes back as swing or fixed), and the hinge, side and leaves of the operations with no sash; a window's `openAngle`; a solid door of more than two leaves is shown glazed (the catalogue has no solid double door), and a glazed garage door solid; `inset`, `insetFace`, `revealFinish`, `leafConstruction`, `openFraction` (sliding and other doors are written closed), finish materials; a solid sliding door is the catalogue's door, which reads back as a swinging door; `gate` (written as a door); an arch with a rise other than half its width is a half ellipse, not OFP's circular arc |
| rooms | a named room: the outline (`derived.polygon`, else found from the walls and separators shown on its level's plan, which include taller walls from lower levels, as the spec says), name position, floor colour. Its floor is at its level's elevation | `use`, floor material; a room whose outline cannot be found is not written |
| areas | an unnamed room | `name`, holes, floor material |
| items | the default catalogue's piece for the item's type (`src/catalogue.mjs`; the catalogue's plain box for a type with none), stretched to the item: centre (a hosted item's resolved centre), size, elevation, rotation, mirror, colour, name (the type when unnamed). A rug with no colour is shown terracotta, since the box is as white as most floors. A dishwasher with no colour is shown stainless steel gray, since the catalogue dishwasher is as white as most units. An oven, dishwasher, fridge, washing machine or tumble dryer standing in a kitchen cabinet's footprint, on its level and overlapping its heights, is 2 cm narrower, with its front face 5 mm in front of the cabinet, so their faces do not flicker into each other (the catalogue oven, a microwave, has its face behind its handle, so its box comes forward further, by an amount measured from the model). A wall-hung television (`tv`) with no colour is a near-black box the size of the screen, since the catalogue's only television stands on its own foot; a television on a stand (`tvStand`) is that catalogue television. An item read from the default catalogue goes back as that same piece | the part of an item above a worktop's underside, where the worktop lies over it; `type` (it reads back only from the catalogue piece: a plain box reads back as `other`), other vendors' `catalogId`, `host`, finish material; a missing height becomes a typical one for the type, else 0.8 m |
| worktops | the catalogue's plain box for each rectangle of the outline (one over its bounding box where it is not made of rectangles), its top at the worktop's elevation, cut round the sinks in it | an outline not made of rectangles; it comes back as items; one no bigger than its sink is not written |
| kitchen sinks and basins | the catalogue's piece, its **rim** at the item's height with the tap above. A sink under a worktop is a whole unit from the floor to the worktop's top, with the cabinets and worktops it stands in cut round it (`src/sinks.mjs`), so that its bowl shows | a sink's own depth, where it fills its run's; a sink not square to its worktop stays hidden, and that is said |
| stairs | the catalogue's staircase for a single flight; otherwise a group, under the stair's id, of the catalogue's staircase for each flight and a plain box for each landing or winder, each at its height (a box from the stair's foot up to its landing). A staircase piece is as high as its flight's rise divided by 0.723, since the model's top tread is at 0.723 of its height and its handrail above that. The model's handrail is on its right going up; the model is mirrored when a wall runs along that side and not the other (else, for a stair that turns left first). The top flight carries the linked floor opening as its cut-out | risers (the model has its own 12 steps), `treadFinish`; winders are flat; a turn of other than 90° is the rectangle round it; it comes back as an item and a floor opening |
| floor openings | the linked stair's cut-out, its whole outline, in the top flight's frame (mirrored with it) | a floor opening with no stair; holes in it |
| shapes | `polyline` (ellipses and curves flattened, polygons closed), stroke, width, dash | fills, names, holes, curves, dash patterns Sweet Home 3D does not name |
| labels | `label` at Sweet Home 3D's last-line baseline, estimated from nominal font metrics | `attachment` (the resolved position is written) |
| dimensions | `dimensionLine`, offset negated | `of` (written free at its ends) |
| compasses, `northAngle` | the compass (an invisible one when there is only `northAngle`) | compasses after the first, their level and symbol; an absent `northAngle` is written as 0 |
| views, images, scale bars, tags, element styles, `displayUnits`, most metadata, `confidence`, other extensions | nothing | all |

### Sweet Home 3D → OFP

Whatever OFP has no place for is kept per element in
`extensions.sweethome3d`, but these are approximated or dropped:

- round walls become chains of straight walls (OFP 0.0.1 has no curved
  walls); a door or window on one may overhang its chain segment;
- a sloped wall is written at its higher height;
- models, textures, icons, per-part materials, cameras, lights' sources, the
  3D environment, print settings and background images are not read;
- furniture groups are flattened, each piece tagged with the group's name,
  except two kinds this writer makes: railings end to end along one line
  are one open wall, staircases and plain boxes with one cut-out among
  them are one stair item over the box round them all, and two one-leaf
  doors whose holes meet in one line are one two-leaf door;
- a stair is an item (its form is only in its model) plus a floor opening on
  the level directly above, for cut-outs made of straight lines (a mirrored
  stair's cut-out mirrored with it);
- a French window or slider window read as a door (below) is a glazed door;
- a door whose catalogue piece does not say how it opens, and that has no
  sash, has no operation;
- a named room becomes an OFP room with its outline as `derived.polygon`, an
  unnamed one an area; a room outline that touches itself (which OFP does not
  allow) is dropped, leaving the room to be outlined from its walls;
- the converters do not guess meaning from text people typed. Sweet Home 3D
  has no room types, so rooms come across without one (a room keeps its
  name). An item is typed from its catalogue piece only: keywords in eTeks's
  readable catalogue ids (newer ids are random letters, and are not used),
  never the piece's name, so a piece whose id says nothing, or a box, is a
  general item (`other`) with its name kept. Lights other than lamps
  (pendant, ceiling and wall lights, spotlights) have no OFP 0.0.1 type and
  become `other`; table, desk and night lamps become `floorLamp`, the only
  light OFP has;
- whether a door or window piece is a door, a window or a doorway, and how
  it opens, comes from what the file encodes, not its name: a default
  catalogue door frame is a doorway, its doors (garage door included; every
  door piece in the catalogue has "door" in its id) are
  doors, and its other windows are windows wherever they are. Its French
  windows and slider window, which the writer uses for glazed doors as well
  as windows, and any piece from another catalogue, are doors when the hole
  starts at the floor (within 2 cm) and windows otherwise, so the slider
  window at floor level is a sliding door. The writer's report says where
  this turns one of its openings into the other (a glazed door above the
  floor, a sliding window at it). The catalogue id gives the operation (slider: sliding;
  double-hung and garage door: vertical sliding); sashes give a swinging
  door or side-hung window its leaves; a piece with a random or no
  catalogue id and no sash keeps the default operation;
- a label's centre is estimated from nominal font metrics;
- arrowheads, custom dash patterns, 3D dimensions, and the compass's latitude
  and longitude (which Sweet Home 3D fills from the time zone) are not
  written.

## Report entries

Both conversions return, besides `notes`, the same facts as `entries`
(`src/entries.mjs`), which a page can count and group: each is `lost` (a
whole element, or the file's own data, is not in the output), `changed` (the
element is in the output, but different: a property it loses is a change to
it), `appOnly` (Sweet Home 3D data kept in `extensions.sweethome3d`, one per
element and level) or `info`, about one element (`elementId`) or the file
(`fileLevel`). A note that lists elements gives one entry per element; a
note that only counts (T-junctions, crowded corners) gives one file-level
entry with the number in its text. `complete` is always `false`: the tables
below say what is lost, but the converters do not list every loss.
`serialiseOfp` gives the OFP text the command line writes.

## Reading `.sh3d` in a browser

`src/read-sh3d.mjs` reads a `.sh3d` (or a bare `Home.xml`) from bytes, with
`DecompressionStream` and nothing from Node. `readSh3d(bytes, { maxHomeBytes })`
returns `Home.xml`'s text and the number of embedded files, counted as the
command line counts them: every entry other than `Home.xml`, `Home`,
`ContentDigests` and directories.

- Sweet Home 3D is recognised only by a positive mark: a zip with a
  `Home.xml` entry, or XML whose root element is `<home>`. A zip whose only
  home is `Home` is an older file (`OldSh3d`); anything else is `NotSh3d`.
- Only `Home.xml` is inflated, and inflating stops as soon as it passes
  `maxHomeBytes` (20,000,000 by default; `TooLarge`), whatever size the zip
  declares. The compressed data goes to the inflater 16 KiB at a time, each
  slice only when it has room, because some browsers inflate a whole written
  chunk before the reader sees any of it.
- `Home.xml`'s size and CRC-32 are checked. A zip that is Sweet Home 3D by
  its marks is refused (`Damaged`) if it is zip64 or encrypted; any other
  zip64 or encrypted zip is simply not Sweet Home 3D. A directory that cannot
  be read, or a multi-disk zip, is `Damaged`.
- Of two `Home.xml` entries the last is read, and each embedded name is
  counted once, as the command line does. A byte order mark is kept, as the
  command line keeps it.

## Tests and checks

`npm test` covers each converter on the fixtures, the zip reader and writer,
the catalogue pieces, the item type rules, room outlines, the attributes the writer writes (our
own list of the DTD's required attributes), `consistency` over every
fixture, and two guards: no tracked file carries a marker of Sweet Home 3D's
demo homes (inside `.sh3d` files too), and `local/` is ignored. A test also
runs `consistency` with `OFP_SH3D_TEST_FLIP_SASH=1`, which makes the writer
put every leaf on the wrong side, and requires it to fail.

`consistency` reduces both files of each pair to world geometry with one
normaliser (`src/normalise.mjs`) and compares them within 1 mm, 0.01° and 1%
for areas. It leaves out only what the tables above say is lost.
