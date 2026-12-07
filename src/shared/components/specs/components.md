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

#### Scenario: CM-017 the layer outside the panel takes the handle the app names it with
- **WHEN** a modal is drawn with that handle, then without one
- **THEN** the layer beside the panel answers to the handle and pressing it tells the app the modal closed; unnamed, no control answers to it

### Requirement: one row is one decision, and the words on it belong to the app

#### Scenario: CM-007 clicking the words of an on/off row flips the control and reports the new state
- **WHEN** the row's own text is clicked while the control is off
- **THEN** the control reads on and the app is told `true`

#### Scenario: CM-008 a disabled row flips for nobody
- **WHEN** the row is drawn disabled and its control or its text is clicked
- **THEN** the control still reads off and the app is told nothing

#### Scenario: CM-009 a spinner's accessible name comes only from the app
- **WHEN** a spinner is drawn with the label 「正在处理」
- **THEN** the status element is named 「正在处理」 and the library adds no word of its own

### Requirement: a set of keys reports the one that is lit

#### Scenario: CM-010 a segmented control lights exactly the key whose value was passed
- **WHEN** the strip is drawn with value `200`
- **THEN** the key `200` reads on and every other key reads off

#### Scenario: CM-011 clicking another key reports it, clicking the lit key reports nothing
- **WHEN** `300` is clicked while `200` is lit, then `200` is clicked again
- **THEN** the app is told `300` first, and the second click leaves the value at `300`

#### Scenario: CM-012 a radio row's own text is what its control is named by
- **WHEN** the option labelled 「快速」 is drawn and picked
- **THEN** the control answers to 「快速」, the app is told its value, and the row reads chosen

#### Scenario: CM-013 only the chosen tab's content is on screen
- **WHEN** the tab 「镜像」 is chosen while 「容器」 is open
- **THEN** the panel reads 「镜像」, the other panel's words are not on screen, and choosing it puts its own words there

### Requirement: a list that folds away keeps its words out of the screen until opened

#### Scenario: CM-014 a closed section shows its heading only, and the heading says it is closed
- **WHEN** a section is closed and its heading is clicked
- **THEN** while closed its body's words are not on screen, and the heading reads expanded only after the click

#### Scenario: CM-015 a menu lists exactly the items the app passed and closes on a pick
- **WHEN** the trigger is pressed and the item 「删除」 is chosen
- **THEN** the list held only the app's own item words, the app is told the pick, and after it no list is on screen

#### Scenario: CM-016 a key carries the hook and the hover sentence the app gave that one option
- **WHEN** an option is given its own test hook and its own hover sentence
- **THEN** that option answers to the hook — in an open picker list, in a radio row and in a segmented key — and carries that sentence as its title
- **AND** the library adds no word of its own

### Requirement: a settings pane is composed by the app and the parts only hold the shape

#### Scenario: CM-018 a group shows exactly the lines the app passed, in the app's order, and adds no word of its own
- **WHEN** a group is drawn with the app's lines and one of them is handed no second sentence
- **THEN** the screen reads the app's words in that order, and the line without a second sentence shows none

#### Scenario: CM-019 the control on a line stays reachable by the name the app gave it
- **WHEN** a line carries a picker named 「Language」 and a sentence under its title
- **THEN** 「Language」 still answers with the picker, picking in it reports the value to the app, and the sentence under the title is not itself a control

#### Scenario: CM-020 a read-only line reads exactly the string the app passed
- **WHEN** a line is given 「Version 1.2.3」 and a handle of its own
- **THEN** that line reads 「Version 1.2.3」 and nothing else, and the handle finds it
