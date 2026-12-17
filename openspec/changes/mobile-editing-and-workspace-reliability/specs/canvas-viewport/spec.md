# Spec Delta

## MODIFIED Requirements

### Requirement: Responsive shell
The system SHALL adapt the toolbar and panels to the viewport: on narrow screens the toolbar compacts and side panels open as overlays, without horizontal page scrolling. Controls SHALL remain reachable and SHALL NOT be obscured by other application chrome.

#### Scenario: Phone width
- **WHEN** the app is opened at 375px viewport width
- **THEN** all toolbar actions remain reachable and the page does not scroll horizontally

#### Scenario: Selected node toolbar on a phone
- **WHEN** a node is selected at phone width
- **THEN** its contextual actions are visible or reachable and are not covered by the account or global toolbar

### Requirement: Touch editing
The system SHALL support full editing on touch devices, including tap to select, double-tap to edit, long-press to open a context menu, and drag to move. Editing, focus changes, keyboard appearance, and dismissal SHALL NOT unexpectedly move the canvas away from the edited node.

#### Scenario: Long-press context menu
- **WHEN** the user long-presses a node on a touch device
- **THEN** a context menu with node actions opens near the node

#### Scenario: Edit with virtual keyboard
- **WHEN** a phone user starts or finishes editing a node and the virtual keyboard appears or disappears
- **THEN** the edited node remains visible and the canvas does not jump to an unrelated position

## ADDED Requirements

### Requirement: Canvas-only gesture handling
Canvas pan and pinch gestures SHALL affect the drawing surface without applying the canvas transform to toolbars, dialogs, or notifications. The system SHALL preserve browser accessibility zoom.

#### Scenario: Pinch near controls
- **WHEN** a user pinches the canvas near a toolbar
- **THEN** the canvas responds while the toolbar remains screen-anchored and operable

### Requirement: Viewport-contained notifications
Toasts and actionable banners SHALL remain inside the visible viewport and usable at phone and tablet sizes, including with long localized messages and the virtual keyboard open.

#### Scenario: Long mobile notification
- **WHEN** a long notification appears on a narrow phone
- **THEN** its text wraps and its action and dismiss controls remain visible or reachable
