---
name: dark-factory
description: A proof sheet to read, annotate and sign off.
colors:
  ink: "#111"
  paper: "#fdfdfb"
  ground: "#e4e6e8"
  note: "#c8102e"
  quiet: "#4a4d52"
  rule: "#cfd1d4"
  ground-hover: "#d6d9dc"
  ink-hover: "#333"
  field: "#fff"
typography:
  display:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "2.25rem"
    fontWeight: 900
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "1.1rem"
    fontWeight: 900
    lineHeight: 1.45
  title:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "1.25rem"
    fontWeight: 900
    lineHeight: 1.45
  body:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.45
  caption:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  sign:
    fontFamily: "'Libre Franklin', sans-serif"
    fontSize: "1.125rem"
    fontWeight: 900
rounded:
  none: "0"
spacing:
  xxs: "0.25rem"
  xs: "0.5rem"
  sm: "0.75rem"
  md: "1rem"
  block: "1.25rem"
  lg: "1.5rem"
  xl: "2rem"
  sheet: "2.5rem"
components:
  button:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "0.6rem 1rem"
  button-sign:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.sign}"
    rounded: "{rounded.none}"
    padding: "0.8rem 1rem"
  button-sign-hover:
    backgroundColor: "{colors.ground}"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.sign}"
    rounded: "{rounded.none}"
    padding: "0.8rem 1rem"
  button-primary-hover:
    backgroundColor: "{colors.ink-hover}"
  field:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0.5rem"
  run-item:
    textColor: "{colors.ink}"
    padding: "0.6rem 0.75rem"
  run-item-hover:
    backgroundColor: "{colors.ground-hover}"
  run-item-current:
    backgroundColor: "{colors.paper}"
  sheet:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "2.25rem 2.5rem"
  banner:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    padding: "0.75rem 1rem"
  dialog:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "1.5rem"
---

# Design System: dark-factory

## Overview

**Creative North Star: "The Proof Sheet"**

A change is a printer's proof: one white sheet on a grey table, set in black type, read top to bottom, annotated in the margin and signed off. The page serves one expert who arrives because a decision is waiting, so the decision is the heading, the evidence runs under it, and what is open or unchecked sits in the margin beside the sign-off.

The material is flat ink on paper. Hierarchy comes from weight (400 against 900), size, rules and position. The build has no shadows, no rounded corners, no icons and no animation. Dense text is expected and is allowed to run long.

This is not a CI dashboard of cards and badges.

**Key Characteristics:**
- One sheet per decision, with a margin column for notes and sign-off.
- Black type in one family; red only for what is noted in the margin.
- Square corners, solid borders, flat surfaces.
- Results written as words, never as coloured dots or badges.

## Colors

Black on white on cool grey, with one red.

### Primary
- **Press Black** (`ink`): all text, button fills and borders, focus outline, selection, form accent and caret, the banner and the dialog border.

### Secondary
- **Proofreader's Red** (`note`): the margin rule and the text of margin notes, including a refused action reported beside the sign-off.

### Neutral
- **Sheet White** (`paper`): the sheet, the selected run, the dialog, secondary buttons.
- **Table Grey** (`ground`): the page behind the sheet; hover fill of a secondary sign-off button.
- **Pressed Grey** (`ground-hover`): hover on a run in the list.
- **Faded Type** (`quiet`): run metadata, timestamps, evidence and captions.
- **Hairline** (`rule`): 1px dividers between criteria, above raw output, around ruling fieldsets.
- **Soft Black** (`ink-hover`): hover on the primary button only.
- **Field White** (`field`): text and number inputs.

The dialog backdrop is Press Black at 55% opacity.

### Named Rules
**The Red Margin Rule.** Red belongs to what is noted in the margin. Buttons, headings, links and criterion results stay black.

## Typography

**Display, body and label font:** Libre Franklin (with sans-serif), self-hosted in weights 400, 600 and 900. Elements left at the browser's bold render in 900.

**Character:** One newspaper grotesque doing every job, with a wide gap between reading weight and heading weight.

Raw output (diffs, sketches, failure logs) is preformatted at 0.8125rem in the browser's default monospace; no mono family is chosen. Prose that arrives preformatted (done criteria, questions, notes) is set back in Libre Franklin.

### Hierarchy
- **Display** (900, 2.25rem, 1.1, -0.02em, balanced wrap): the decision, one per sheet.
- **Title** (900, 1.25rem): the product name in the header.
- **Headline** (900, 1.1rem): section headings on the sheet. List group headings are 0.95rem.
- **Body** (400, 1rem, 1.45): goal, criteria, notes. Prose measures stop at 70ch.
- **Emphasis** (600, 1rem): the criteria tally, margin notes, the banner, dialog text.
- **Label** (600, 0.875rem): form labels and legends.
- **Caption** (400, 0.8125rem to 0.875rem, `quiet`): evidence, figure captions, run metadata.

### Named Rules
**The Sentence Case Rule.** Headings, labels and buttons are written as sentences, with no uppercase or tracked styling.

## Layout

A thin header (product name and the count of runs that need the user), then two columns: a 17rem run list on the grey ground and the sheet. The sheet is itself two columns, evidence (fluid) and margin (22rem), 2.5rem apart, with 2.25rem by 2.5rem padding and at least the height of the viewport. Sections are 2rem apart. The run list is sticky and scrolls on its own.

Screenshots wrap in a flexible gallery (18rem basis, 1rem gap).

- At 1100px and below, the margin drops under the evidence, keeping its red rule.
- At 760px and below, the list stacks above the sheet at no more than 40vh, side padding becomes 1rem, the sheet padding 1.25rem and its minimum height is removed.

Long strings wrap anywhere; raw output scrolls sideways.

## Elevation & Depth

Flat. There are no shadows. The only layers are tonal (white sheet on grey) and the modal dialog, which is set off by a 4px black border and the darkened backdrop.

### Named Rules
**The One Sheet Rule.** The sheet is the single raised surface of a page. Its sections are separated by space and hairlines, not nested boxes.

## Shapes

Square corners everywhere. Borders carry meaning by weight: 1px for dividers and screenshot frames, 2px for ordinary buttons and fields, 3px for the focus outline and for the box around a failed action, 4px for sign-off buttons and the dialog, and 5px for the red margin rule.

## Components

### Buttons
Heavy, square, black. They read as the act of signing.
- **Ordinary:** white, 2px black border, 600 weight, 0.6rem by 1rem.
- **Sign-off and dialog:** 4px border, 900 at 1.125rem, 0.8rem by 1rem. Sign-off buttons stack full width, 0.75rem apart; dialog buttons sit in a row.
- **Primary:** solid black with white type; one per decision state. Hover lightens to Soft Black.
- **Secondary hover:** fills with Table Grey.
- **Quiet and link:** no border, underlined with a 3px offset; for folding, showing set-aside runs and setting a run aside.
- **Focus:** 3px black outline, 2px offset, on every focusable element.
- **Disabled:** 45% opacity.

### Inputs / Fields
- **Style:** white, 2px black border, full width, 0.5rem padding, label above in 600.
- **Radios and checkbox:** native, tinted black; rulings on a criterion sit in a hairline fieldset.
- **Refusal:** red 600 text announced beside the sign-off.

### Navigation (run list)
Borderless buttons grouped under heavy headings, each with a bold name, a two-line clamp of the goal and its time in Faded Type. Hover fills Pressed Grey; the open run turns Sheet White. Disclosure of a long evidence entry or the full attack log uses the native summary triangle with an underlined label.

### Sheet
Decision heading, project and run in Faded Type, the goal folded to three lines, then sections, the tally and the numbered criteria.

### Margin (signature component)
A column bounded on the left by the 5px red rule, 1.5rem inside it. In order: red notes on what is open, the sign-off stack in black, then longer detail (not checked, concerns, every attack test).

### Criteria list
Numbered by criterion id, hairline between items. The result follows the text as a bold word. "fails", "unsure" and "not checked" carry a 3px underline; "passes" does not. Evidence sits below in Faded Type and folds when longer than 160 characters.

### Banner and dialog
The banner is a solid black strip with white 600 text for a lost connection or an invalid key. The confirm dialog states exactly what will be pushed or undone, with the affirmative as primary and focus starting on Cancel.

### Screenshots
Framed by a 1px black border, linked to full size, captioned with file name and viewport.

## Do's and Don'ts

### Do:
- **Do** put the decision in the heading and the sign-off in the margin.
- **Do** keep red to margin notes and the margin rule (The Red Margin Rule).
- **Do** write results as words and underline the ones that are not a pass.
- **Do** say when something was not checked or not recorded.
- **Do** give anything that pushes or deploys a second step that names the commit and branch.

### Don't:
- **Don't** build a CI dashboard of cards and badges.
- **Don't** round corners or add shadows.
- **Don't** signal state by colour alone.
- **Don't** repeat the margin rule as a decorative side stripe on other boxes.
