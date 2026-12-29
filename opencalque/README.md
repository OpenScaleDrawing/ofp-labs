# OpenCalque ↔ Open Floor Plan (proof of concept)

A converter between [OpenCalque](https://github.com/laurent512/opencalque)
drawings (`.opencalque`, format 19, release 2.30.0) and Open Floor Plan
(OFP 0.0.1) files, both ways. What it writes needs OpenCalque 2.30 or later
(its railings of glass and of posts came in 2.28 and 2.30; OpenCalque 2.25 and
earlier refuse any drawing of format 19). It reads drawings of format 19 and
older.

**Status: proof of concept.** It converts OpenCalque's four example drawings
and OFP's four examples, and checks what it writes. It is not a supported
converter.

**What has been checked in OpenCalque itself.** Two drawings made and saved in
OpenCalque by a maintainer were used as inputs, to settle how OpenCalque
stores levels, curved walls, walls drawn by a face, a wall's own height, doors
set to open on the other side, lined walls, U stairs, and doors and windows in
no wall. They are kept outside this repository; the tests that read them skip
without them. The three `from-ofp` files were opened in OpenCalque
on 2026-12-18, when the converter wrote format 18 for OpenCalque 2.23; the notes
below say what was seen then. None of the converter's outputs has been opened in OpenCalque
since it moved to format 19 (OpenCalque 2.30), with railings, so the "Outreach
files" table shows them as not yet opened.

## Running it

Plain Node.js ES modules, no build step and no dependencies of their own.
You need:

- Node.js 22.18 or later.
- **An OpenFloorPlan checkout at commit `3926ec8`**, with its dependencies
  installed. The converter runs OFP's own checks from it, and borrows its Ajv
  to check OpenCalque output against OpenCalque's schema:

  ```
  git clone https://github.com/OpenScaleDrawing/OpenFloorPlan
  cd OpenFloorPlan && git checkout 3926ec8 && npm ci
  ```

  Pass its folder as `--spec <dir>`, or set `OFP_SPEC`. The checkout is
  recognised by the SHA-256 of its schema and examples; any other version is refused.
- **For the SVGs only:** OFP's SVG renderer (`--renderer <main.js>`, or
  `OFP_RENDERER`). It is not public yet, so without it the SVGs cannot be
  regenerated; `outreach --check` still checks them against what they draw.

```
node bin/ocofp.mjs to-ofp <in.opencalque> [-o out.ofp.json] [--spec <dir>]
node bin/ocofp.mjs to-opencalque <in.ofp.json> [-o out.opencalque] [--spec <dir>]
node bin/ocofp.mjs outreach [--spec <dir>] [--renderer <main.js>] [--check]
```

`to-ofp` and `to-opencalque` check what they write and print what was lost.
They exit 0 when the output is written and passes its check, 1 when it is
written but fails, and 2 when nothing was converted: the input is unreadable
or refused, or the spec checkout is missing or the wrong version.

An OpenCalque drawing of an older format is refused if OpenCalque would
change it as it opens it (a desk from before format 5, a sink from before
format 14, wall types…). Open it in OpenCalque and save it, then convert the
saved file. Drawings newer than format 19 are refused too. A drawing of format
18 is read as it is: format 19 only added floor openings.

`toOfp(doc, { bestEffort: true })` reads such a drawing anyway, as format 19:
each reason it would have been refused is a warning (`{ kind: 'migration',
reason }`, or `{ kind: 'newer-format', version, known: 19 }`). In every case
the tests try (format 20, each older-format change alone and two together,
wall types in use, levels whose height or slab is not a number), the output
passes OFP's checks; a drawing of another format may hold what no test has
seen. A wall that takes its thickness from an older format's wall type has
none of its own, so it is left out and listed as lost; a level height or slab
that is not a number is left out (OFP's default height then applies) and
listed as changed.
A version that is not a whole number from 1 up is refused either way. The
command line does not offer best effort.

`outreach` regenerates everything in `outreach/` from the samples and OFP's
examples. Without a renderer, or if a render fails, it still writes and checks
the converted files, says the renders did not run, and exits 2. `--check`
writes nothing: it regenerates in memory, compares with the committed files
byte for byte, and checks that each SVG was drawn from the OFP file now beside
it.

Tests: `OFP_SPEC=<dir> node test/run.mjs`. It exits 0 when every case passes,
1 when one fails, and 2 when any did not run or fewer ran than expected.
A few cases check readings against a drawing made in OpenCalque that is kept
outside this repository; without it (`OCOFP_DRAWN` names the folder holding it) they are reported
SKIPPED, with the reason, and do not fail the run.

## How it is built

| File | What it does |
|---|---|
| `src/frame.mjs` | Millimetres, y down (OpenCalque) ↔ metres, y up (OFP); rotations, colours, text placement |
| `src/tables.mjs` | Plain data: each OpenCalque kind's OFP item type, size and parameters; door and window types; hatching patterns and OFP materials |
| `src/adapter.mjs` | What OpenCalque works out from geometry: which wall an opening is in, an object's size, a wall's faces, whether an old drawing needs a migration |
| `src/to-ofp.mjs` | OpenCalque → OFP, and the losses |
| `src/to-opencalque.mjs` | OFP → OpenCalque, as ordered lists of layers, materials and nodes, then `assemble` gives them order keys |
| `src/entries.mjs` | Report entries: the losses as data a page can count and group (below) |
| `src/checks.mjs` | The OFP checks; OpenCalque's schema, its document integrity rules, and each object's parameters against its kind |
| `bin/` | The command line: files, the spec checkout, the renderer |

`src/` reads no files and imports no packages, so the mapping could move into
OpenCalque itself, with the adapter replaced by OpenCalque's own functions.
`serialiseOfp`, `serialiseOpenCalque` and `docIdFromHash` (the drawing's id
from a hash of the input's file name) are there too, so a page converting in
a browser writes the same bytes as the command line.

**What the checks cannot see.** The OpenCalque checks are partial copies of
OpenCalque's reader. They cannot see how a drawing looks, or what else
OpenCalque would repair as it opens a file. Opening the file in OpenCalque is
the only full check. OpenCalque's own command line can also check a file
(`opencalque validate` and `opencalque check`); a person may run it on the
four `from-ofp` files before they are shown to anyone. This repository's tools
never run OpenCalque's code.

## What is lost each way

Each output's `.losses.txt` lists what its own conversion dropped.

Both conversions also return the same facts as `entries`, for a page to count
and group: each is `lost` (a whole element, or the file's own data, is not in
the output), `changed` (the element is in the output, but different: written
as something else, or without one of its properties) or `appOnly` (kept in
the file's, a level's or an element's `opencalque` extension, which only
OpenCalque reads), about one element (`elementId`, the id it has in the OFP
file) or the file (`fileLevel`). A line naming two elements gives an entry
for each. Lines about other software's extension data carry
`key: 'other-extensions'`. A door or window standing in no wall is `appOnly`:
it is kept whole in the file's extension and comes back from it. The file's
own `appOnly` entry leaves out those doors and windows, and the drawing's id
and format version, which nothing loses. An object of a kind this converter
does not know (as a newer OpenCalque may write) is written as an "other" item
and is `changed`, not `lost`.
OpenCalque → OFP returns `complete: false`, because what is listed below is
not all listed per drawing; OFP → OpenCalque returns `complete: true`.

**OpenCalque → OFP:**

- papers and title blocks, cameras, suns, elevations, schedules and other
  presentation nodes;
- curved walls, drawn as chains of straight walls along their arc;
- doors and windows standing in no wall: OFP openings need one, so they are
  kept only in the file's `opencalque` extension, and come back from it;
- walls laid against each other, kept as separate walls: a door through them
  cuts only its own wall;
- layer order and visibility (each element keeps its layer as a `layer:` tag);
- strokes in screen pixels, dashes, patterns;
- the parts of a base unit other than the cabinet (its sink, hob or oven);
- component drawings: a placed component becomes an `other` item its size;
- text alignment: a text's centre is estimated from its length;
- smooth curves, flattened into straight segments;
- slabs drawn on a plan (a floor opening, a slab that is a hole, becomes an
  OFP floor opening);
- solid railings: OFP has none (a solid balustrade is a low wall), so one is
  written as a wall that OFP joins to the walls it meets and lets bound rooms.
  Railings of glass and of posts are OFP open walls, glass being the material
  of a glass one.

**OFP → OpenCalque:**

- views and free tags; renovation status;
- level offsets: OpenCalque draws every level in place;
- open walls become OpenCalque railings: of glass where their material is
  glass, otherwise of posts (a metal handrail on posts with upright bars),
  whatever else they are made of; one with a door or gate in it stays a solid
  wall, as OpenCalque's railings take none;
- walls whose two widths differ and are both non-zero (the line moves to the
  middle, the faces stay);
- a finish for each face of a wall: OpenCalque gives a wall one material, so it
  gets the finish seen from indoors (a face with none of its own shows what the
  wall is made of). Where both faces are indoors and differ, it gets what the
  wall is made of, or, if that is not said, the finish of the face that has one,
  or of the one with more of its length indoors. Indoors is a space the walls and
  separators close with a room in it, so not a walled garden, and not a room
  with a gap of more than a few centimetres round it; for a wall in no listed
  room, it is any space they close. The rest is left out, and the wall's hatching on the plan
  is that of the finish it got;
- door and window operations OpenCalque has no type for, drawn as the nearest
  (top-hung and sash windows as fixed windows, shut);
- cabinets and wardrobes too wide for their usual number of doors, given one for
  about each 0.6 m (OFP does not say how their fronts are divided);
- an item of type `other` named as a post, column or pillar, drawn as a column;
- garage doors (up-and-over and roll-up), drawn as pocket doors: a solid panel,
  shut, in the middle of the wall, marked in its `meta` so that it reads back as
  what it was. The plan also shows, dashed, where a pocket door would slide to;
- glazed swing doors: OpenCalque glazes only its sliding doors, so one is
  written as a casement window from the floor, a pane for each leaf, shut,
  marked in its `meta` so that it reads back as a glazed door (without the
  mark, it reads back as a window);
- stairs with winders or more than one turn, drawn as straight flights, each
  raised to the height the flights before it reach, on OpenCalque's sloping
  "Slab" structure, with each landing a slab at its height (winders left out;
  no landings on a level with a floor of its own, which a slab would cut);
- dining chairs at a table's long sides: OpenCalque's table cannot be drawn
  without chairs, so the table draws the plan's, spaced its own way and as many
  to each side, and they are not objects of their own (chairs at its ends are;
  one the table has no room for is left out);
- an oven inside a tall kitchen cabinet: drawn as a section of OpenCalque's
  tall unit, not as an object of its own;
- worktops that are not rectangles: drawn as rectangles side by side where
  they are made of them, otherwise as an outline only (a floor opening of any
  outline is OpenCalque's floor opening of that outline, exactly);
- worktops with a hob or a sink set in them: the hob or sink is OpenCalque's
  base unit with a worktop of its own, so the worktop is cut round it, as
  rectangles; where what is left is not made of rectangles in line with the
  worktop, the worktop is drawn whole, over the unit's own, and that is said;
- a sink set in a worktop over a run of kitchen cabinets (or an island): a
  whole OpenCalque sink unit, doors under it, as deep as the run, whose body
  forms the sides of its bowls; the run is cut round it and comes back to OFP
  as a cabinet either side. A sink turned across its run is drawn as a sink
  with nothing under it, its bowls with no sides, and that is said;
- item types with no kind (a rug, a coffee table, a plant), drawn as a
  rectangle and their name, on the plan only; types drawn as a near kind (a TV
  unit as a sideboard, a cupboard as a wardrobe, a shower as a shower tray, a
  kitchen island as a base unit) come back as that kind's type;
- metadata other than name, author, client and project.

A level above the lowest whose own walls close none of its rooms, such as a
mezzanine inside the walls of the level below, would have no floor in
OpenCalque, which floors a level only under its walls and the spaces they
close. The converter draws it a floor: slabs inside the walls of lower levels
that rise past it, less its floor openings, and says so.

Heights follow what OpenCalque's objects measure: a hob set in a worktop is a
base unit with nothing under its worktop, and a sink a whole sink unit, each as
high as that worktop's top; a basin is OpenCalque's washbasin, whose counter is always
0.85 m high, raised only when the plan's basin is higher.

A window in an OFP file with no `openFraction` is open, by OFP's default, so it
comes into OpenCalque swung open; OpenCalque's own windows, and those in its
examples, are shut unless opened.

Rooms are drawn without their floor colour in the SVGs: the renderer fills a
room only from an outline the file holds, and nothing here works rooms'
outlines out.

## Outreach files

In `outreach/`. `from-opencalque/` holds OpenCalque's four examples converted
to OFP, and an SVG of each drawn by OFP's renderer. `from-ofp/` holds OFP's
examples 01 to 03 converted to OpenCalque, with an SVG of each OFP source to
compare against. Example 04 is converted by the tests only: it holds only the
drawing layer (shapes, labels, a compass, a scale bar), so it shows nothing of
floor plans in OpenCalque. `renders.json` records, for each SVG, the SHA-256 of the OFP
file it draws, the renderer's commit, and whether the renderer reported
anything. `opened.json` records which `from-ofp` files have been opened in
OpenCalque, by whom and when.

| File | What it is | Opened in OpenCalque |
|---|---|---|
| `from-opencalque/apartment.ofp.json` | `apartment`, as OFP | — |
| `from-opencalque/apartment.losses.txt` | what that conversion lost | — |
| `from-opencalque/apartment.svg` | that OFP file, drawn | — |
| `from-opencalque/apartment.render.txt` | what the renderer reported | — |
| `from-opencalque/house.ofp.json` | `house`, as OFP | — |
| `from-opencalque/house.losses.txt` | what that conversion lost | — |
| `from-opencalque/house.svg` | that OFP file, drawn | — |
| `from-opencalque/house.render.txt` | what the renderer reported | — |
| `from-opencalque/office.ofp.json` | `office`, as OFP | — |
| `from-opencalque/office.losses.txt` | what that conversion lost | — |
| `from-opencalque/office.svg` | that OFP file, drawn | — |
| `from-opencalque/office.render.txt` | what the renderer reported | — |
| `from-opencalque/studio.ofp.json` | `studio`, as OFP | — |
| `from-opencalque/studio.losses.txt` | what that conversion lost | — |
| `from-opencalque/studio.svg` | that OFP file, drawn | — |
| `from-opencalque/studio.render.txt` | what the renderer reported | — |
| `from-ofp/01-single-room.opencalque` | OFP example 01, as OpenCalque | not yet |
| `from-ofp/01-single-room.losses.txt` | what that conversion lost | — |
| `from-ofp/01-single-room.ofp.svg` | the OFP example, drawn | — |
| `from-ofp/01-single-room.ofp.render.txt` | what the renderer reported | — |
| `from-ofp/02-open-plan-flat.opencalque` | OFP example 02, as OpenCalque | not yet |
| `from-ofp/02-open-plan-flat.losses.txt` | what that conversion lost | — |
| `from-ofp/02-open-plan-flat.ofp.svg` | the OFP example, drawn | — |
| `from-ofp/02-open-plan-flat.ofp.render.txt` | what the renderer reported | — |
| `from-ofp/03-two-level-house.opencalque` | OFP example 03, as OpenCalque | not yet |
| `from-ofp/03-two-level-house.losses.txt` | what that conversion lost | — |
| `from-ofp/03-two-level-house.ofp.svg` | the OFP example, drawn | — |
| `from-ofp/03-two-level-house.ofp.render.txt` | what the renderer reported | — |
| `renders.json` | each SVG's source, its hash and the renderer's commit | — |
| `opened.json` | which files have been opened in OpenCalque | — |

**Opened in OpenCalque** (2026-12-18, as format 18, before railings and the
glazed doors written as windows), each compared with its `.ofp.svg`. 02 and
03 were first opened as made from OpenFloorPlan `6aa008d`, then opened again as
they stand, and look right: at `3926ec8` example 02's kitchen units are 0.87 m
high, not 0.9, and example 03 guards the stairwell's low end with a second
balustrade. 02's dining table now has four chairs, which fit its length.

- 01: as the SVG: walls, door, window, and the door opening to the same side.
- 02: as the SVG, but the names of the rug and the coffee table are written over
  each other. In OFP example 02 both stand at the same centre, the table on the
  rug, and OFP's renderer overlaps their names the same way: a faithful
  conversion.
- 03: as the SVG, except the balustrade beside the stairwell on the first floor
  is drawn as a thin solid wall: OpenCalque 2.23 had no railing. Its two
  balustrades are now written as OpenCalque railings of posts.

OpenCalque's own examples, compared with the SVGs drawn from our OFP files:
wall corners were drawn square, because the converter wrote no wall
connections and an OFP reader joins only the walls a connection names; it now
writes them, and the SVGs are mitred. Room areas are not shown: OpenCalque
works them out and stores none, and OFP's renderer shows a room's name only.
The title block of a printed sheet (apartment, house, office) is left out and
reported: OFP has no title blocks yet. Furniture is drawn as labelled boxes
until the renderer has item symbols.

**What the renderer reported**, for the SVGs where it reported anything:

- `from-opencalque/apartment.svg`, `house.svg`, `office.svg`, `studio.svg`:
  items are drawn as labelled rectangles, not as their symbols; `house.svg`:
  its north arrow is not drawn.
- `from-ofp/02-open-plan-flat.ofp.svg`: items drawn as labelled rectangles.

**Example 03 is drawn two ways.** Its upper level has an `offset`, so the SVG
draws the two levels side by side. OpenCalque draws every level in place, so
in OpenCalque they are stacked: one shows at a time.

## Licence

MIT, as the rest of this repository (`LICENSE` at its root). Material from
OpenCalque (MIT), from `fractional-indexing` (CC0) and OFP's examples
(CC BY 4.0) keeps its own notice: `THIRD-PARTY-NOTICES.md`.
