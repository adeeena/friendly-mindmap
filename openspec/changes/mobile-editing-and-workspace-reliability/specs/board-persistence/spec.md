# Spec Delta

## MODIFIED Requirements

### Requirement: Multiple boards
The system SHALL let the user create, rename, duplicate, delete (with confirmation) and switch between named boards from a board switcher, showing each board's name and labeled last-content-edit time when known.

#### Scenario: Create and switch
- **WHEN** the user creates board "Trip" and then switches back to board "Work"
- **THEN** "Work" opens with its own content, camera and settings

#### Scenario: Delete requires confirmation
- **WHEN** the user chooses to delete board "Trip"
- **THEN** a confirmation dialog appears and the board is deleted only after confirming

#### Scenario: Unknown historical edit time
- **WHEN** a legacy board has no reliable content-edit timestamp
- **THEN** the switcher identifies the date as unavailable rather than labeling a camera-only update as a content edit

## ADDED Requirements

### Requirement: Board list sorting
The board switcher SHALL default to alphabetical name order and offer alphabetical, last-content-edit ascending, and last-content-edit descending sorting of boards within each folder and at the workspace root. Folders SHALL remain alphabetically ordered within their parent. Boards with unknown edit times SHALL be ordered consistently without inventing timestamps.

#### Scenario: Switch sorting
- **WHEN** the user selects last-content-edit descending
- **THEN** boards with known edit times appear from newest to oldest and unknown dates are clearly identified

### Requirement: Nested board folders
The system SHALL let users create, rename, and move folders and subfolders, and create or move boards into any folder or the workspace root. Each folder and board SHALL have at most one parent folder, and folders SHALL NOT form cycles.

#### Scenario: Organize a board
- **WHEN** a user creates folder "Philips", creates "Projects" inside it, and moves board "Appendix" into "Projects"
- **THEN** the switcher displays "Philips" containing "Projects" containing "Appendix", and the board remains accessible

#### Scenario: Existing boards
- **WHEN** an existing workspace is upgraded to support folders
- **THEN** its existing boards remain accessible at the workspace root without content or attachment changes

#### Scenario: Prevent folder cycle
- **WHEN** a user attempts to move a folder into itself or one of its descendants
- **THEN** the move is rejected with an explanation and the folder hierarchy remains unchanged

### Requirement: Recursive folder deletion
The system SHALL delete a folder and all nested folders and boards only after explicit confirmation that describes the recursive deletion. Cancelling SHALL leave the hierarchy and all boards unchanged.

#### Scenario: Delete a non-empty folder
- **WHEN** the user confirms deletion of a folder containing a subfolder and boards
- **THEN** that folder, its nested folders, and its boards are deleted according to the workspace's board deletion rules

#### Scenario: Cancel folder deletion
- **WHEN** the user cancels the recursive deletion confirmation
- **THEN** the folder, subfolders, boards, and attachments remain accessible

### Requirement: Accessible folder navigation
The board switcher SHALL make nested folders and their boards navigable and manageable on desktop, phone, and tablet using touch and keyboard.

#### Scenario: Navigate folders on a phone
- **WHEN** a phone user opens the board switcher and expands a nested folder
- **THEN** its contents and folder and board actions are reachable without horizontal page scrolling

### Requirement: Content edit timestamps
The system SHALL record and synchronize the time of board content edits independently of camera-only changes and ordinary synchronization.

#### Scenario: Pan without editing
- **WHEN** the user pans or zooms a board without changing content
- **THEN** its displayed last-content-edit time does not change

#### Scenario: Edit node text
- **WHEN** a user changes node text and saves or synchronizes the board
- **THEN** its last-content-edit time reflects that edit

### Requirement: Recoverable cross-board move
Moving a subtree to a new board SHALL preserve attachment bytes and metadata across guest, cloud, and offline workspaces. Interrupted or retried moves SHALL NOT lose content or create duplicate completed moves.

#### Scenario: Interrupted offline move
- **WHEN** connectivity is lost during a move of a subtree with an attachment
- **THEN** the source remains available or a durable recovery copy contains the complete subtree and attachment until the move completes
