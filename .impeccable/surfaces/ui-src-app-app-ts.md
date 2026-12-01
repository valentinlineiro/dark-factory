---
version: 1
slug: "ui-src-app-app-ts"
primary_target: "ui/src/app/app.ts"
related_targets: []
---

# Surface: the factory's page (ui/)

Mode: operate. Code-led. One expert user at the PC that runs the factory, arriving when it needs a
decision. Job: decide on the spot (approve, answer, ship, test fix, verdict, roll back). Proof: only
what the run recorded; what is missing is named. Chosen: "Proof sheet" (a proof signed off), from
docs/design/2026-12-01-proof-sheet-sketch.html. Design doc: docs/superpowers/specs/2026-12-01-dark-factory-ui-slice1-design.md.
Unresolved: before/after and "try it" arrive in slice 2.

## Direction contract
THESIS: a change is a proof to read, annotate and sign off; not a CI dashboard of cards and badges.
OWN-WORLD: one white sheet (#fdfdfb) on grey (#e4e6e8), black type (#111) in Libre Franklin 400/600/900, red (#c8102e) only for margin notes, a 5px red margin rule, square black sign-off buttons with 4px black outline.
STORY: see what waits, read the change and what was not checked, sign it off or send it back.
FIRST VIEWPORT: a thin header; a narrow list of runs waiting at left; the sheet, with the decision as the heading, the goal folded under it, the evidence in the main column and margin notes with the sign-off at the right.
FORM: printer's proof sheet; grounded list position 1 (pick, chosen by the user over the roll). seed:a28432465a6e59e3
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
