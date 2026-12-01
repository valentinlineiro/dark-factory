# Dark factory: the page, slice 1 (see what waits and decide)

Product truth: `PRODUCT.md`. Look: `docs/design/2026-12-01-proof-sheet-sketch.html` (picked by the user).

## Why
The user has used the factory through an assistant: reading run files, answering its questions, running
its commands. Two verdicts were never given. The page is for the moments the factory needs the user.

## Brief (confirmed by the user)
One user, at the PC that runs the factory. The first screen is what waits on them, oldest first, with
that decision open. A "proof sheet": the change on a white sheet, black type, red margin notes for what
was and was not checked, sign-off at the side. Whole product, in three slices: **1 see what waits and
decide**; 2 try it, before and after, a recommendation in words; 3 start tasks, progress, the record.
Angular, chosen by the user.

## Goals of slice 1
Approve "done", answer a question, decide on shipping, approve a faulty-test fix, give a verdict and
roll back, all from the page, without a terminal.

## Non-goals of slice 1
Starting tasks, Try it, before/after pictures, a new recommendation, running failed attack tests on
today's code, a progress view beyond the latest progress line, the confidence record. Nothing about how
runs are judged or shipped changes.

## Approaches
- **A (picked): a local server in the factory plus an Angular app; each action runs the existing CLI
  command as its own process.** One path for terminal and page; a run survives the server stopping.
- B: the server calls the application functions itself. Fewer processes; a restart kills the run, and
  two ways in drift apart.
- C: the page shows commands to copy. Least code; the user rejected it ("run it all").

## The screen
Left: runs waiting on the user, oldest first; below, runs now working (with their latest progress
line); then a "set aside" link. Right: the sheet of the selected run, the oldest waiting by default.

Each sheet has the goal, the project, the run id, then:

| Waiting for | Sheet | Margin notes | Actions |
|---|---|---|---|
| approval of "done" | `done.md`, `sketch.md`, criteria | rehearsal result | Approve and build; Send back (text, redefines) |
| a question or a stop | the question | progress, stop kind | Answer; by kind: pass/fail per unsure criterion, more runs or hours, redefine |
| ship decision | criteria with evidence, screenshots of this build | confidence, attack notes, protected files | Ship; Send back |
| faulty-test fix | the proposed diff | why the test is suspected | Use the fix; Build again (text) |
| a stopped ship | what happened | what is on the branch | Try again; Roll back |
| verdict (shipped, rolled back, preview) | goal and criteria | commit, how it ended | It worked; It did not; Roll back if shipped |
| nothing: the run's process died | where it was | latest progress | Resume |

Sheets show only what a run has recorded. Where something is missing the sheet says so ("not checked",
"no screenshots"); it never fills a gap. A criterion that is failing or unjudged is never summed up as
success. "Set aside" hides a run from the list without changing it, and can be undone.

States to design: nothing waiting; loading; the server is gone; a run whose files cannot be read
(listed with the reason); an action refused because the run moved on; an action that failed (its
output shown); long text; many screenshots.

## Parts
- `src/web/` (delivery): `factory ui [--port N]` starts it. It reads run folders and starts CLI
  commands. No decision logic of its own.
- `src/application/`: what a run is waiting for, as one function of its state and log.
- A lock per run: every command that changes a run takes `runs/<id>/lock` (holding its process id) and
  refuses when a live process holds it. The terminal and the page cannot act on one run at once.
  A lock whose process is gone is taken over.
- `ui/`: an Angular app with its own `package.json`. The factory itself keeps no dependencies; the
  server serves the built files and says how to build them when they are missing.

API: `GET /api/runs`, `GET /api/runs/:id`, `GET /api/runs/:id/shots/:viewport/:name`,
`POST /api/runs/:id/<approve|answer|ship|rollback|verdict|resume|aside>`. Actions answer at once with
"started" or a refusal; the page polls every few seconds.

## Safety
The page can push to production, and the factory runs untrusted code in containers on the same PC.
- Listens on 127.0.0.1 only.
- Every API request needs a secret made at start and printed in the opening link; it travels in a
  header. Containers never get it (under Docker Desktop a container can reach the host's local ports,
  so the address alone is not protection).
- Requests whose Host is not this server's local address are refused; no cross-origin access.
- Ship and Roll back ask again, naming the project, branch and commit. The request carries what the
  user saw (commit, or the hash of `done.md` for approval) and is refused if the run has moved.
- Run files are untrusted: shown as plain text, never as HTML or rendered Markdown. Only regular `.png`
  files inside the run's screenshot folders are served; links and other paths are refused.
- Restrictive Content-Security-Policy and `nosniff` on every response.
- Action input reaches the CLI as separate arguments, never through a shell.

## Look and accessibility
As the sketch: white proof sheet on grey, Libre Franklin (served from the app, no outside requests),
black type, red `#c8102e` for margin notes only, black primary button, sign-off in the margin. Desktop
first, usable down to a narrow window (the margin drops below the sheet). Keyboard reachable, visible
focus, state never by colour alone.

## Testing
`node:test` for the waiting-for function, the lock and the server, with real temporary run folders and
only process starting faked; tests for each refusal above. Angular component tests for each sheet. The
finished screens are checked by screenshot against real past runs before the user sees them, and the
design gets Impeccable's finish review.

## Left to the builder
File layout inside `src/web/` and `ui/`, Angular's structure, poll interval, wording within the table
above.
