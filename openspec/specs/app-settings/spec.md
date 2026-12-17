# app-settings Specification

## Purpose
Defines the application settings dialog: its tabs (appearance/theme, language, cloud account, and quick emojis) and the persisted user preferences each tab controls.

## Requirements

### Requirement: Emojis settings tab
The settings dialog SHALL include an "Emojis" tab that shows the current quick emoji bar (the fixed default emojis followed by the user's custom ones) and lets the user add emojis from the full picker up to a maximum of 12 custom emojis, remove custom emojis, and reorder the custom emojis by drag and drop; the resulting order SHALL persist (localStorage) and SHALL be the order shown in the on-canvas quick emoji bar.

#### Scenario: Add a custom emoji
- **WHEN** the user picks 🐭 in the Emojis settings tab
- **THEN** 🐭 appears after the fixed emojis in the quick bar and remains there after reload

#### Scenario: Reorder by drag and drop
- **WHEN** the user drags the third custom emoji before the first in the Emojis tab
- **THEN** the quick bar shows the new order and persists it across reloads

#### Scenario: Custom emoji cap
- **WHEN** 12 custom emojis are already configured and the user tries to add another
- **THEN** the picker is disabled or the add is refused with a message stating the 12-emoji limit
