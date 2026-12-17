# Spec Delta

## ADDED Requirements

### Requirement: Cross-board node references
The system SHALL let users create and follow direct references from a node to a node on another board in the same workspace, without changing either board's hierarchy. References SHALL identify their destination and support touch and keyboard use.

#### Scenario: Navigate to a linked node
- **WHEN** a user activates a cross-board reference to an available node
- **THEN** its board opens and the target node is brought into view and selected

#### Scenario: Destination unavailable
- **WHEN** a referenced board or node is deleted or unavailable offline
- **THEN** the reference remains identifiable and the interface explains that the destination is unavailable

#### Scenario: Workspace isolation
- **WHEN** a user creates or follows a reference
- **THEN** guest and account workspaces remain isolated and inaccessible boards are not exposed

### Requirement: References survive subtree moves
Moving a subtree to a new board SHALL preserve its internal links and SHALL preserve or repair references crossing the move boundary without silently dropping relationships.

#### Scenario: Move a linked subtree
- **WHEN** a moved subtree has both an internal link and a link to a node left on the source board
- **THEN** the internal relationship remains intact and the cross-board relationship remains identifiable and navigable when both endpoints are available
