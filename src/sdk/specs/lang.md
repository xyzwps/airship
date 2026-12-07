# lang

## Purpose
The shared bilingual mechanism the SDK hands every app: the interface speaks Simplified Chinese and English.
This book pins the machinery only - detection, switching, persistence, fallback, and the shared vocabularies
the SDK ships (a language switcher's names and the theme mode names); the switcher widget itself is drawn by
each app in its own style, and each app's own wording is pinned in its own book.

### Requirement: the interface language follows the system until the app says otherwise
#### Scenario: LA-001 a fresh launch picks its language from the system locale list
- **WHEN** the app has no stored language choice and the system asks for a zh-family locale
- **THEN** the interface opens in Chinese; a system list with no zh or en tag opens in English instead

#### Scenario: LA-002 the language vocabulary offers three modes and labels itself in the language it is in
- **WHEN** a language switcher is read while the interface speaks Chinese, then English
- **THEN** the options read 「跟随系统」「简体中文」「English」, then 「Follow system」「简体中文」「English」
- **AND** the switcher's accessible name reads 「语言」, then 「Language」

#### Scenario: LA-003 choosing a language flips every dictionary-backed sentence at once
- **WHEN** the mode is switched to 「简体中文」
- **THEN** sentences mounted in several components all change in the same tick
- **AND** this app's settings entry `lang` now reads `zh`

#### Scenario: LA-004 choosing 跟随系统 again deletes the stored entry
- **WHEN** a stored `zh` is switched back to 「跟随系统」
- **THEN** the settings entry `lang` no longer exists and the interface follows the system list

### Requirement: the choice survives a restart, and words never go blank
#### Scenario: LA-005 a restart opens in the stored language without a click
- **WHEN** an app whose settings hold `lang: "zh"` mounts a fresh component tree
- **THEN** the first dictionary-backed sentence it paints is the Chinese one

#### Scenario: LA-006 while on 跟随系统, a system language change flips the interface live
- **WHEN** the system locale list changes while the mode is auto
- **THEN** mounted sentences switch to the new language without a reload

#### Scenario: LA-007 a missing word falls back to English, and a fully missing key reads as itself
- **WHEN** the active language's dictionary lacks a key that English has, then a key neither has
- **THEN** the first reads the English wording, the second reads the key string - never an empty slot

#### Scenario: LA-008 the document language attribute follows the resolved language
- **WHEN** the interface speaks Chinese, then English
- **THEN** `<html lang>` reads `zh-CN`, then `en`

### Requirement: the theme vocabulary is the SDK's, one tier per language
Rationale: the theme picker is drawn by each app, while its three mode names come from one table the SDK ships,
so they answer in the language on screen - a translated row with an English option inside it reads as a hole.
The title bar's own key keeps the English tier: the sentence around the mode name is host wording, pinned in the
runtime's book (TH).

#### Scenario: LA-009 the three theme mode names read in the language the interface speaks
- **WHEN** they are read while the interface speaks English, then Chinese
- **THEN** they read 「Follow system」「Dark」「Light」, then 「跟随系统」「深色」「浅色」
