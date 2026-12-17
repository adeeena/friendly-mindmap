# Spec Delta

## MODIFIED Requirements

### Requirement: Collapse and expand
The system SHALL let the user collapse or expand a node's descendants via a toggle on the node or the shortcut Cmd/Ctrl+Period; collapsed nodes show a direct-child count badge and hidden nodes are excluded from layout and selection.

#### Scenario: Collapse hides subtree
- **WHEN** the user collapses node "A" with 2 direct children and 5 total descendants
- **THEN** all descendants and their edges are hidden and "A" shows a badge "2"

## ADDED Requirements

### Requirement: Explicit reparenting
The system SHALL provide a discoverable action to attach a root or child subtree to another parent on the same board, including on touch devices. It SHALL reject self-parenting and cycles without changing the existing structure.

#### Scenario: Attach a root to a parent
- **WHEN** the user selects a root and attaches it to another node
- **THEN** the root and its descendants become a subtree of the selected parent

#### Scenario: Reject cycle
- **WHEN** the user selects a descendant as the new parent
- **THEN** the operation is rejected with an explanation and the board remains unchanged

### Requirement: Move subtree to new board
The system SHALL let a user move a selected non-root node and its full subtree to a new board as a root, after confirmation that it will be detached from its parent. Notes, checklist data, attachments, and internal subtree relationships SHALL be retained.

#### Scenario: Confirm move
- **WHEN** a user confirms moving a child with descendants and attachments to a new board
- **THEN** the subtree becomes a root on the new board and is removed from the original board only after the destination is durably preserved

#### Scenario: Cancel or fail move
- **WHEN** the user cancels or the destination cannot be safely preserved
- **THEN** the original subtree and its attachments remain intact and any failure is explained
