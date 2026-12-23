---
version: 1
slug: "ui-src-app-app-ts"
primary_target: "ui/src/app/app.ts"
related_targets: []
---

# Surface brief: dark-factory page (ui/src/app/app.ts)
Mode: Operate. Audience: the owner, phone or PC, deciding in minutes. Job: see what needs me, read what "done" means, sign it off.
Constraints: keep behavior, copy and tests; no cards/badges; state never by colour alone; sentence case; strict CSP (no external fonts).

## Direction contract
THESIS: The page is a signed production record: every run is a form with numbered steps, a result column, and a sign-off block. Refuses the CI dashboard of cards and badges.
OWN-WORLD: Cool form stock (#f7f9fa) on a pale blue-grey desk, form-blue rules (#2f6f9f), dark ballpoint ink (#16233b), rubber-stamp violet (#6a2c91) for status stamps, carbonless canary (#fff0a6) only for what needs the owner. Square corners, 1px ruled tables, system sans with tabular numerals.
STORY: The owner sees at once which runs need them, reads the numbered criteria against the rehearsal result, and signs: "Approve and build" in the sign-off block.
FIRST VIEWPORT: Left, the run register (needs-you runs on canary rows first, then working, then set aside). Right, the open run as a form: a header row of Run, Project, Stage, Since; the heading as the question; the criteria table with a result column; the sign-off block (notes left, signature cell right) at the foot.
FORM: batch record, ordered-list position 3 of 7, seed:2b627a2aa142f014
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
