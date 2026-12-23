---
name: dark-factory
description: A batch record to read, check and sign.
colors:
  ink: "#16233b"
  line: "#2f6f9f"
  stamp: "#6a2c91"
  form: "#f7f9fa"
  desk: "#e4eaee"
  rule: "#b9c9d6"
  soft: "#4e5f75"
  slip: "#fff0a6"
  bad: "#8a1c1c"
  field: "#fff"
typography:
  display:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.45
  caption:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  none: "0"
  hairline: "2px"
spacing:
  xs: "0.5rem"
  sm: "0.75rem"
  md: "1rem"
  lg: "1.5rem"
components:
  button:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink}"
    rounded: "{rounded.hairline}"
    padding: "0.6rem 1rem"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.field}"
    rounded: "{rounded.hairline}"
    padding: "0.75rem 1rem"
  record-header:
    backgroundColor: "{colors.form}"
    textColor: "{colors.ink}"
    padding: "0.5rem 0.75rem"
  sheet:
    backgroundColor: "{colors.form}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
---

# Design System: dark-factory

## Overview

**Creative North Star: "The Batch Record"**

Every run is a form in a production record. The page serves one expert who arrives because a decision is waiting, so the decision is the heading, the evidence runs under it as numbered criteria with a result beside each, and what is open or unchecked sits next to the signature that closes it.

The material is form stock and ballpoint: a cool white sheet on a pale desk, form-blue rules, dark ink, one violet rubber stamp for the stage and a canary slip for what needs the owner. Corners are square (2px on buttons and fields), there are no shadows and almost no motion.

This is not a CI dashboard of cards and badges.

**Key Characteristics:**
- One form per decision: a ruled header (run, project, stage, since), the heading, the criteria, and a sign-off column.
- The stage is stamped (border, tilt, violet), never colour alone.
- Runs that need the owner sit on a canary slip in the register.
- Results are words; a failing, unsure or unchecked one is also underlined.

## Colors

Cool ink on cool stock, with one blue for the form, one violet for the stamp and one yellow for the slip.

- **Ballpoint Ink** (`ink`): text, primary buttons, input borders.
- **Form Blue** (`line`): the form's outer rule, section rules, small labels, selection and the current run's frame.
- **Stamp Violet** (`stamp`): the stage stamp only.
- **Form Stock** (`form`) and **Desk** (`desk`): the sheet and the page behind it. **Form Rule** (`rule`): hairlines between rows and cells. **Faded Ink** (`soft`): metadata, evidence, captions. **Field White** (`field`): inputs and secondary buttons.
- **Canary Slip** (`slip`): the register row of a run that is waiting on the owner.
- **Correction Red** (`bad`): failed, unsure or unchecked results, refusals and problems; always with an underline or words.

### Named Rules
**The Stamp Rule.** Violet is for the stage stamp and nothing else.
**The Slip Rule.** Yellow marks only what is waiting on the owner.

## Typography

**One family:** the system sans (`system-ui` stack), because the page loads nothing from outside. Numbers are tabular. Raw output (diffs, logs) is the system monospace at 0.8125rem.

- **Heading** (700, 1.5rem, 1.25, balanced): the decision, one per form.
- **Body** (400, 1rem, 1.45): goal, criteria, notes; prose stops at 70ch.
- **Field label** (700, 0.75rem, Form Blue): section headings and the header cells' captions.
- **Caption** (400, 0.8125rem, Faded Ink): evidence, figure captions, metadata.

## Layout

A title strip (product name, Record, Machine, what needs the owner, quota), then a 19rem register and the form. The form is two columns: the record (fluid) and the sign-off column (22rem), joined by a Form Blue rule, with the ruled header across the top of the record. The register is sticky and scrolls on its own.

- At 1100px and below the sign-off column drops under the record.
- At 760px and below the register stacks above the form at no more than 40vh; criteria results move under their text.

## Elevation & Depth

Flat. No shadows. The form is one bordered sheet on the desk; the confirm dialog is set off by a 1px ink border and a darkened backdrop.

## Components

### Buttons
Square (2px), 1px ink border. **Primary:** ink fill, white text, one per decision state. **Secondary:** white. **Quiet:** no border, underlined. Focus is a 3px Form Blue outline. Disabled is 50% opacity.

### Register (run list)
Ruled rows under small Form Blue group headings: bold name, two-line goal, time in Faded Ink. The open run is framed in Form Blue; a run waiting on the owner is on the Canary Slip.

### Record header
Four ruled cells above the heading: run, project, stage, since. The stage value is stamped in Stamp Violet.

### Criteria list
Numbered by criterion id in Form Blue; text, then the result as a word at the right (below the text on phones). Failing, unsure and not-checked results are Correction Red and underlined. Evidence in Faded Ink below, folded past 160 characters.

### Sign-off column
Notes on what is open or unchecked, then a cell captioned "Approved by" holding the buttons, then detail (not checked, concerns).

### Banner and dialog
The banner is a solid ink strip. The confirm dialog states exactly what will be pushed or undone; the affirmative is primary and focus starts on Cancel.

## Do's and Don'ts

### Do:
- **Do** put the decision in the heading and the signature in the sign-off column.
- **Do** write results as words and underline the ones that are not a pass.
- **Do** say when something was not checked or not recorded.
- **Do** give anything that pushes or deploys a second step that names the commit and branch.

### Don't:
- **Don't** build a CI dashboard of cards and badges.
- **Don't** round corners beyond 2px or add shadows.
- **Don't** signal state by colour alone.
- **Don't** use violet or yellow outside the stamp and the slip.
