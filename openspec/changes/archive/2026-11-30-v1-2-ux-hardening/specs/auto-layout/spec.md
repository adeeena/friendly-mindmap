# Spec Delta

## ADDED Requirements

### Requirement: Root node emphasis
The system SHALL visually distinguish root nodes (nodes without a parent): a root SHALL render with a distinct style (accent fill and semibold text, or equivalent) that meets WCAG AA contrast in both light and dark themes, so the anchor of each tree is recognizable at a glance.

#### Scenario: Root looks different
- **WHEN** a board has root "Main idea" with children
- **THEN** "Main idea" renders with the root emphasis style while its children render as normal nodes

#### Scenario: Second root also emphasized
- **WHEN** the board has two roots "A" and "B"
- **THEN** both render with the root emphasis style

### Requirement: One-sided layout anchoring
In Horizontal layout the root SHALL sit at the left-center edge of its tree with ALL descendants laid out to the right only; in Vertical layout the root SHALL sit at the top-center edge with ALL descendants below only; only Balanced splits the root's children to both sides. With Auto align on, the root's stored position SHALL be the anchor of its whole tree.

#### Scenario: Horizontal pins root at left-center
- **WHEN** Auto align is on, direction is Horizontal, and the root has 3 children of different heights
- **THEN** the root is the leftmost node, vertically centered relative to its children block, and no child is placed to its left

#### Scenario: Vertical pins root at top-center
- **WHEN** Auto align is on, direction is Vertical, and the root has 3 children
- **THEN** the root is the topmost node, horizontally centered relative to its children block, and no child is placed above it
