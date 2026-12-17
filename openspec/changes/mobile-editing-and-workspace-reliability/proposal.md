# Proposal

## Why

Phone and tablet editing is difficult, and unexpected session and sync interruptions undermine confidence in saved work. Node organization, attachment controls, checklist conversion, and board navigation also need clearer, safer workflows.

## What Changes

- Make touch editing, canvas navigation, toolbars, toasts, settings, node handles, and attachment controls usable on phones and tablets without obstructing controls or unexpectedly moving the viewport.
- Keep Notes and attachments hidden when no single node is selected, explain unavailable login actions, and suppress routine device/session and successful-sync interruptions while retaining actionable failure feedback.
- Merge non-conflicting edits from multiple devices; resolve competing edits using client timestamps while preserving losing edits for recovery.
- Offer discoverable reparenting, direct-child collapse counts, direct links between nodes across boards, and confirmed moves of a subtree and its attachments into a new board.
- Wrap long checklist item text, allow converting inline checklists back to plain node text, and **BREAKING** remove automatic checkboxes for child nodes. Convert existing child-todo states to a separate checklist copy without removing original children or their content.
- Sort boards alphabetically by default and offer last-content-edit ascending and descending sorting, with a meaningful labeled content-edit timestamp.
- Organize boards into nested folders, with offline support and cross-device synchronization; confirm recursive deletion of folders and their contents.

## Capabilities

### New Capabilities

- `cloud-workspaces`: Seamless multi-device synchronization, nested folders, safe automatic merging, and recoverable conflicts. This extends the completed but unarchived cloud-workspaces change.
- `user-auth`: Non-disruptive session handling and understandable login availability. This extends the completed but unarchived user-auth change.
- `app-settings`: A usable settings experience on mobile. This extends the completed but unarchived app-settings change.

### Modified Capabilities

- `canvas-viewport`: Reliable touch editing, stable viewport behavior, and mobile-safe overlays and notifications.
- `editor-tools`: Discoverable, unobstructed touch actions and node attach controls.
- `mindmap-structure`: Accessible reparenting, direct-child collapse counts, and safe subtree moves to new boards.
- `node-content`: Modern attachment UI, selection-dependent Notes, checklist wrapping and reversible conversion, and child-todo migration.
- `connections`: Direct navigable cross-board node references in addition to existing same-board links.
- `board-persistence`: Nested board folders, alphabetical and content-edit-time sorting, accurate timestamps, and durable cross-board moves.

## Impact

- Angular editor, viewport, dialogs, styles, localization, local/account persistence, imports and exports, and browser tests.
- Shared board and workspace schemas, validation, migration, cloud conflict handling and potentially API/database contracts for folders, edit metadata, references, and recoverable moves.
- Existing guest and cloud boards, offline queues, attachments, session isolation, and older clients need explicit compatibility and data-preservation handling.
