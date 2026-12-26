# Notices

## OpenFloorPlan examples

`test/fixtures/ofp/01-single-room.json`, `02-open-plan-flat.json`,
`03-two-level-house.json` and `04-basic-shed-base.json` (commit `3926ec8`),
and `05-victorian-semi.json`, `06-modern-open-plan-house.json`,
`07-city-apartment.json` and `08-loft-apartment.json` (commit `6839f40`), are
copies, unchanged, of the examples of the OpenFloorPlan specification
(<https://github.com/OpenScaleDrawing/OpenFloorPlan>, `examples/`). Copyright 2026 Lexi Creative Ltd. Licensed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)
(CC BY 4.0).

Everything in `demo/from-ofp/` is made from the first three of them: the `.sh3d`
files are the examples converted to Sweet Home 3D by this proof of concept,
the `.svg` files are drawings of the examples and of the files read back from
the `.sh3d` files, and the `.notes.txt` files list what each conversion
changed or left out. They are adaptations of the examples, under the same
licence.

## Sweet Home 3D

Nothing in this folder is taken from Sweet Home 3D: no code, no models, no
demo homes, and nothing converted from them. The file format was learnt from
its published DTD and its source code, read but not copied. A few facts about
catalogue models were measured from the installed models, and nothing of them
copied: where the staircase's top tread is (0.723 of its height) and which
side its handrail is on, and, for the door and the two French windows, the
box round the frame, where the hinges are and the outline of each leaf on
plan. The `.sh3d`
files written here hold no 3D model: each piece names a piece of Sweet Home
3D's default catalogue by its catalogue id and the path of its model inside
the app (`src/catalogue.mjs` lists those identifiers), and Sweet Home 3D
loads the model from its own installed catalogue.
