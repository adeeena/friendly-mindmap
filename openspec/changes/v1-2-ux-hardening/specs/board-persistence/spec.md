# Spec Delta

## ADDED Requirements

### Requirement: Board naming rules
Creating or renaming a board SHALL apply these rules in order: the name is trimmed and truncated to 200 characters; if the result is empty, the name defaults to "Board YYYY-MM-DD HH:mm" in local time (for example "Board 2026-11-10 15:04"); if another board in the current workspace already has exactly that name (case-sensitive), the operation is rejected with an inline error message and no board is created or renamed.

#### Scenario: Empty name gets a timestamp
- **WHEN** the user submits the new-board form with an empty name at 15:04 local time on 2026-11-10
- **THEN** the board is created as "Board 2026-11-10 15:04"

#### Scenario: Duplicate name rejected on create
- **WHEN** a board named "Trip" exists and the user creates a new board named "Trip"
- **THEN** the creation is rejected, an error message is shown in the board dialog, and no second "Trip" board exists

#### Scenario: Duplicate check is case-sensitive
- **WHEN** a board named "Trip" exists and the user creates a board named "trip"
- **THEN** the board "trip" is created successfully

#### Scenario: Duplicate name rejected on rename
- **WHEN** boards "Work" and "Trip" exist and the user renames "Trip" to "Work"
- **THEN** the rename is rejected with an error, and "Trip" keeps its name

#### Scenario: Renaming to its own name is allowed
- **WHEN** the user renames board "Trip" to "Trip"
- **THEN** the rename is accepted without error
