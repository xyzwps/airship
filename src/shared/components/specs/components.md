# components

## Purpose

The behaviour the shared base UI parts owe every app: what a picker and a modal do, not how wide they
are. No wording is owned here - a visible or accessible string only ever arrives from the app, so the
library stays out of the language machinery entirely. Visual finish (width, radius, alignment, whether
a popover looks right in either theme) belongs to the screenshot review, not to this book.

### Requirement: a picker offers exactly what the app passed and reports what was picked

#### Scenario: CM-001 an opened picker lists every option in the app's order and wording
- **WHEN** the picker is opened from its accessible name
- **THEN** the option texts are exactly the strings the app passed, in that order, and no text comes from the library

#### Scenario: CM-002 picking an option reports its value and the trigger then reads that option's text
- **WHEN** the option carrying value `zh` is picked
- **THEN** the app is told `zh` and the trigger reads 「简体中文」

#### Scenario: CM-003 closing the list with Escape changes nothing
- **WHEN** the list is open and Escape is pressed
- **THEN** the list is gone and the trigger still reads the option selected before it opened

#### Scenario: CM-004 a disabled option cannot be picked
- **WHEN** the picker is opened and the disabled option is chosen
- **THEN** the value the app holds is the one it held before

### Requirement: a modal hands closing back to the app

#### Scenario: CM-005 an open modal takes focus and Escape tells the app it closed
- **WHEN** a modal opens, then Escape is pressed inside it
- **THEN** focus sits inside the panel, and the app is told the modal closed

#### Scenario: CM-006 the modal's close control exists only when the app names it
- **WHEN** a modal is drawn without a close label, then with one
- **THEN** the first offers no close control, the second offers one carrying exactly that label
