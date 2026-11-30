# Spec Delta

## ADDED Requirements

### Requirement: Send root subtree to another board
The node context menu SHALL offer "Send to board…" only for root nodes (nodes without a parent). Choosing it SHALL open the board switcher in target-pick mode (excluding the current board); after a confirmation dialog naming the root and the target board, the root and ALL its descendants SHALL be moved to the target board as a new root there and removed from the source board. Both boards SHALL be saved immediately, and the operation SHALL work in both local and account workspaces.

#### Scenario: Send root to another board
- **WHEN** the user opens the context menu on root "Project" and chooses "Send to board…", picks board "Archive", and confirms
- **THEN** "Project" and its whole subtree appear as a root on "Archive", and no longer exist on the source board

#### Scenario: Not offered for non-root nodes
- **WHEN** the user opens the context menu on a child node
- **THEN** the menu does not contain "Send to board…"

#### Scenario: Cancel keeps everything
- **WHEN** the user opens "Send to board…" and cancels the confirmation
- **THEN** nothing is moved and both boards are unchanged

### Requirement: Send-to-board preserves content, attachments and internal links
The moved subtree SHALL preserve hierarchy, order, text, notes, emoji, tags, checklist state and relative layout offsets. Attachments of moved nodes SHALL be copied (bytes included) to the target board, internal cross-links between moved nodes SHALL be kept, and links from nodes remaining on the source board to moved nodes SHALL be dropped.

#### Scenario: Attachments move with the subtree
- **WHEN** the moved root has a node with a 2 MB PDF attached
- **THEN** the PDF is attached to the corresponding node on the target board and is no longer on the source board

#### Scenario: Cross-board links are not created
- **WHEN** a node remaining on the source board had a link to a node inside the moved subtree
- **THEN** that link is removed from the source board and no link between the two boards exists
