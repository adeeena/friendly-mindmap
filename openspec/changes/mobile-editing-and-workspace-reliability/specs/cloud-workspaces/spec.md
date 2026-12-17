# Spec Delta

## Purpose

Protects private cloud workspaces while synchronizing offline and concurrent edits across devices.

## ADDED Requirements

### Requirement: Offline and synchronized folder hierarchy
Authenticated users SHALL be able to create, rename, move, and delete folders and organize cached boards while offline. Folder changes SHALL persist across reloads, synchronize to the same account on reconnect, and remain isolated from guest and other account workspaces.

#### Scenario: Organize offline
- **WHEN** a user creates nested folders and moves a cached board into one while offline, then reloads and reconnects
- **THEN** the hierarchy and board placement are restored locally and synchronize to the user's other devices

#### Scenario: Account isolation
- **WHEN** a user switches between guest and authenticated workspaces
- **THEN** each workspace shows only its own folders and board placements

### Requirement: Recoverable concurrent folder changes
Concurrent folder and board-placement changes SHALL synchronize without silently losing boards, folder hierarchies, or pending edits. Conflicting moves or recursive deletes SHALL retain a recoverable record of losing content and SHALL NOT create cycles.

#### Scenario: Folder deletion conflicts with an offline board edit
- **WHEN** one device deletes a folder while another edits a board inside it offline
- **THEN** synchronization preserves the losing board content and attachments in recoverable form without silently discarding either device's work

#### Scenario: Concurrent folder moves
- **WHEN** concurrent moves would create a folder cycle
- **THEN** the synchronized hierarchy remains acyclic and rejected or losing changes remain recoverable

### Requirement: Automatic merge of concurrent edits
The system SHALL automatically merge independent changes to the same board across devices without discarding either device's content. Synchronization SHALL resume after reconnection without requiring a manual save.

#### Scenario: Different nodes edited offline
- **WHEN** two devices edit different nodes on the same board while disconnected and then synchronize
- **THEN** the synchronized board contains both edits without requiring conflict resolution

### Requirement: Recoverable concurrent conflicts
For conflicting edits to the same content, the system SHALL select the edit with the later client timestamp and retain the losing content in an accessible recovery record. Equal or unavailable timestamps SHALL use a deterministic choice while preserving all candidates.

#### Scenario: Same field edited concurrently
- **WHEN** two devices change the same node text and the second edit has the later client timestamp
- **THEN** the second text appears on the merged board and the first remains accessible for recovery

#### Scenario: Conflicting deletion
- **WHEN** an edit conflicts with deletion of the edited node or board
- **THEN** the selected outcome is applied and the losing content, subtree, and available attachments remain recoverable

### Requirement: Silent successful synchronization
Routine synchronization, reconnects, and use of the same account on another device SHALL proceed without disruptive messages. Failures requiring user intervention SHALL explain the required action and SHALL NOT claim cloud success for unsynchronized work.

#### Scenario: Second device connects
- **WHEN** the same account opens a board on another device and synchronization succeeds
- **THEN** neither device is logged out or shown an interruption solely because the other device connected

#### Scenario: Authentication required
- **WHEN** synchronization cannot continue until the user signs in again
- **THEN** pending edits remain recoverable and an actionable sign-in message is shown

### Requirement: Revision-safe and account-isolated merge
Synchronization SHALL retain revision checks, idempotent retry, account isolation, and offline durability. A failed merge or save SHALL retain all unacknowledged edits and SHALL NOT overwrite a newer revision.

#### Scenario: Lost merge acknowledgement
- **WHEN** a merged revision commits but its response is lost and the operation is retried
- **THEN** the operation is applied once and newer pending edits remain queued
