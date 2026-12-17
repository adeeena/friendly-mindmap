# Spec Delta

## MODIFIED Requirements

### Requirement: Global hotkeys
The system SHALL support single-key tool shortcuts: P or V = Pointer, H = toggle between Hand and Pointer, Space held = temporary Hand, N = New node, C = Connect, G = toggle Snap, A = toggle Auto align, L = cycle Layout direction, M = toggle minimap; plus Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z and Cmd/Ctrl+Y redo, Cmd/Ctrl+S save, Cmd/Ctrl+O load.

#### Scenario: H toggles to hand
- **WHEN** the Pointer tool is active, no text is being edited, and the user presses H
- **THEN** the Hand tool becomes active and its button shows `aria-pressed="true"`

#### Scenario: H toggles back to pointer
- **WHEN** the Hand tool is active, no text is being edited, and the user presses H
- **THEN** the Pointer tool becomes active again

#### Scenario: P switches to pointer
- **WHEN** the Hand tool is active, no text is being edited, and the user presses P
- **THEN** the Pointer tool becomes active

#### Scenario: Shortcuts show in tooltips
- **WHEN** the user hovers or focuses a toolbar button
- **THEN** its tooltip shows the action name and its shortcut

## ADDED Requirements

### Requirement: Sticky hand mode on touch
On touch devices the system SHALL keep a Hand toggle reachable at all times (in the always-visible corner control group), and the Hand tool SHALL stay active until the user switches back to Pointer — panning one gesture SHALL NOT reset the tool.

#### Scenario: Sticky hand stays on after a pan
- **WHEN** the Hand tool is active on a touch device and the user pans the canvas and lifts the finger
- **THEN** the Hand tool is still active

#### Scenario: Hand toggle reachable on phone width
- **WHEN** the app is used at 375px viewport width on a touch device
- **THEN** the Hand toggle is visible without opening any menu and can be pressed with a thumb
