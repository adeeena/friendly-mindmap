# Spec Delta

## MODIFIED Requirements

### Requirement: Touch editing
The system SHALL support full editing on touch devices, including tap to select, single tap on an already-selected node to edit, double-tap on an unselected node to edit, long-press to open a context menu, and drag to move.

#### Scenario: Single tap on selected node edits
- **WHEN** a node is already selected and the user taps it once on a touch device
- **THEN** the node enters text editing

#### Scenario: Double-tap still edits unselected node
- **WHEN** a node is not selected and the user double-taps it on a touch device
- **THEN** the node becomes selected and enters text editing

#### Scenario: Long-press context menu
- **WHEN** the user long-presses a node on a touch device
- **THEN** a context menu with node actions opens near the node

## ADDED Requirements

### Requirement: Context menus stay inside the viewport
The node context menu and the edge menu SHALL be positioned so the whole menu is visible inside the viewport; when the pointer is near an edge, the menu SHALL shift (or flip) to remain fully on screen on both axes.

#### Scenario: Menu near the right edge
- **WHEN** the user right-clicks a node within 40px of the viewport's right edge
- **THEN** the context menu opens fully inside the viewport, shifted left of the pointer

#### Scenario: Menu near the bottom edge on phone
- **WHEN** the user long-presses a node near the bottom of a 375px-wide viewport
- **THEN** the context menu opens fully inside the viewport, above the touch point

### Requirement: Camera stability on structural edits
Adding a child, sibling or root node, or finishing a text edit, SHALL NOT reset, refit or jump the camera; if the affected node is outside the visible area, the view SHALL pan by the minimum amount needed to reveal it, and focus changes SHALL NOT cause page scrolling.

#### Scenario: Add child off-screen
- **WHEN** the user adds a child to a node whose subtree extends beyond the right edge of the viewport
- **THEN** the camera pans just enough to show the new child and the zoom level is unchanged

#### Scenario: Edit text on phone
- **WHEN** the user opens a node editor on a touch device and the on-screen keyboard appears
- **THEN** the canvas does not scroll or jump; the edited node stays in place
