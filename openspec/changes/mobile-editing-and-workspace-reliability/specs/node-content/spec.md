# Spec Delta

## MODIFIED Requirements

### Requirement: Notes panel
The system SHALL let users attach a rich-text note to a node, edited in a side panel for the selected node; nodes with notes show a note indicator. The panel SHALL be hidden when exactly one node is not selected.

#### Scenario: Open notes
- **WHEN** the user selects node "A" and opens the notes panel
- **THEN** the panel shows and edits "A"'s note, and "A" shows a note indicator once the note is non-empty

#### Scenario: Clear selection
- **WHEN** the user clears the node selection while the Notes panel is open
- **THEN** the panel is hidden and previously edited note content is retained

### Requirement: Checklist node
The system SHALL provide a checklist node type containing an ordered list of checkable items edited inline, where Enter adds an item, Backspace on an empty item removes it, and the node shows progress (checked/total). Item text SHALL wrap within the node instead of overflowing.

#### Scenario: Shopping list
- **WHEN** the user creates a checklist node and types "milk", Enter, "eggs" and checks "milk"
- **THEN** the node shows two items, "milk" checked, and progress "1/2"

#### Scenario: Long checklist item
- **WHEN** an item contains text wider than the node, including an unbroken word
- **THEN** the full text wraps within the node and remains editable and readable

## ADDED Requirements

### Requirement: Convert checklist to text
The system SHALL let a user convert an inline checklist into a normal node, preserving its title and every item as readable plain text in order, including each item's checked state.

#### Scenario: Leave checklist mode
- **WHEN** a user converts a checklist containing a checked item and an unchecked item to a normal node
- **THEN** its title and both item texts remain in the node as plain text with distinguishable checked and unchecked markers

### Requirement: Mobile-friendly attachment controls
Attachment actions and file information SHALL be identifiable, accessible, and usable on phone and tablet screens without losing existing preview, transfer, download, removal, or policy feedback.

#### Scenario: Manage a file on a phone
- **WHEN** a phone user opens a node's attachments
- **THEN** the filename, availability, and applicable file actions remain readable and reachable

### Requirement: Preserve existing child-todo states
The system SHALL convert each existing child-todo list into a separate inline checklist copy containing its direct children's titles and checked states. Original child nodes, subtrees, notes, attachments, and links SHALL remain intact, and conversion SHALL NOT create duplicates on repeated loads.

#### Scenario: Migrate a nested todo
- **WHEN** an existing todo parent has checked and unchecked children, including a child with attachments and descendants
- **THEN** a separate checklist preserves their titles and states and all original nodes and content remain intact

#### Scenario: Reopen a migrated board
- **WHEN** a migrated board is opened again or synchronized to another device
- **THEN** no duplicate migration checklist is created

## REMOVED Requirements

### Requirement: Todo children
**Reason**: Automatic child checkboxes are removed in favor of inline checklist nodes.
**Migration**: Convert existing direct-child titles and checked states to a separate inline checklist copy while preserving the original child nodes and their content.
