# Design

## Context

See the proposal for motivation and the capability deltas for behavior. The editor stores a versioned forest, ordered child lists, board-local cross-links, file metadata, and camera state in a shared model. Guest storage and account caches persist snapshots; cloud synchronization queues revision-checked, idempotent mutations and already retains a base snapshot for conflict recovery.

The board switcher displays `updatedAt`, which can change for camera-only saves. The current child-todo to checklist conversion deletes child subtrees and is unsuitable for migration. Existing browser tests skip mouse-drag reparenting and linking on mobile. A phone-sized browser review found the contextual toolbar covered by the account controls; actual device keyboard jumps and unexpected session loss remain unverified.

Three capabilities in this change also have completed, unarchived predecessor deltas: `app-settings` in `friendly-mindmap-ux` and `cloud-workspaces` and `user-auth` in `optional-cloud-workspaces-and-themes`. They are not yet in the main capability inventory. This change adds requirements without replacing those predecessor requirements; reconcile and sync/archive the predecessor changes before archiving this one.

## Goals / Non-Goals

**Goals:**

- Preserve board data, attachments, ownership boundaries, and recoverability through migrations, offline work, retries, and concurrent edits.
- Make the mobile experience independently operable rather than relying on desktop hover or physical keyboards.
- Allow future-compatible schema and synchronization evolution across guest and account workspaces.

**Non-Goals:**

- Real-time shared cursors, public sharing, cross-account references, or collaborative text character-by-character editing.
- Inferring historical content-edit times from existing camera-inclusive update timestamps.
- Silencing errors that require intervention or disabling browser accessibility zoom.

## Decisions

### Touch layout and camera behavior

Use the visual viewport and safe-area bounds to position chrome, dialogs, contextual actions, and toasts. Keep canvas transforms separate from screen-anchored controls, use collision-aware placement or an accessible compact action surface, and account for keyboard-driven viewport changes without recentering unrelated content. Preserve existing canvas pan/pinch semantics and browser zoom. Prefer this over disabling zoom or adding a separate mobile editor, which would harm accessibility or duplicate functionality.

Provide explicit touch actions for adding, reparenting, and linking nodes; retain existing drag and keyboard paths. Hide the Notes surface when selection is not exactly one node without deleting note content or necessarily resetting the user's panel preference.

### Concurrent merge and sessions

Extend versioned board data and cloud protocol as needed with a stable common base and per-merge-unit client edit timestamps. Merge independent node, property, item, attachment, and structural changes against that base. Treat rich text as a field-level unit rather than claiming character-level collaboration. For competing changes, use the larger client timestamp; ties or missing legacy timestamps use a deterministic tie-breaker. Persist losing values and enough subtree/file context in an account-scoped, user-accessible recovery record before acknowledging the merged revision. Do not silently drop deletions, unavailable attachment bytes, or incompatible structures; retain a recoverable full copy when a safe merge is impossible.

Keep exact revision checks, durable outbox identity, retry idempotency, and account/session binding. If a revision changes during merge, rebase and retry against the newer base instead of overwriting it. Session refresh and same-account device use should not be treated as logout; never bypass genuine expiry, revocation, CSRF, or account switches. Routine recovered conflicts and successful synchronization need no interruptive toast; authentication or storage failure requiring action remains explicit. The observed message alone is not evidence of its root cause: reproduce the exact multi-session failure before changing session logic.

Client clocks can be skewed or manipulated, so timestamp order expresses the requested policy, not objective chronological truth. Preserve losing edits even when clocks disagree, and expose recovery without claiming the chosen edit is objectively newest. Avoid server-receipt-time last-write-wins, which would contradict the requested client timestamp policy; avoid overwriting whole snapshots, which loses independent changes.

### Checklist migration and reversal

Remove the child-todo UI and behavior. On schema migration, create one separate inline checklist adjacent to the original parent for each legacy todo, copying direct-child plain titles and checked values; leave original nodes, hierarchy, notes, attachments, and links untouched. Use stable migration identities or durable migration markers so reload, import, retries, and sync cannot duplicate copies. Preserve original data until the upgraded board and checklist are durably saved. An explicit checklist-to-text action retains the node title and item order, representing state with readable checked/unchecked text markers. Do not reuse the existing destructive conversion.

### Cross-board identity and recoverable moves

Add validated workspace-scoped board/node references rather than treating tags as links. Render references as navigable node affordances and use an explicit unavailable state for deleted or uncached targets. Scope lookups to the current guest workspace or authenticated account; never reveal another account's data.

Move a subtree through a durable, idempotent transfer record: capture a consistent subtree, ordered hierarchy, internal links, and all attachment metadata/bytes; establish the destination and boundary references; then remove the source only after destination durability is confirmed. Persist enough progress to resume after crash or offline replay, and never publish a completed move with missing required bytes. Preserve internal relationships; translate boundary relationships to cross-board references and keep inbound references resolvable through a durable locator or equivalent repair. If a referenced file is not locally available, defer completion or fetch it when permitted, preserving the source in the meantime. Enforce destination attachment policies and make rejection actionable.

This staged approach is preferable to a clipboard copy followed by deletion, which can lose attachments, links, or the only copy when interrupted. Local and server-side steps need an explicit transaction or recovery protocol; do not imply that separate cloud board writes are inherently atomic.

### Meaningful board edit dates

Track a separate content-edit timestamp in local and cloud summaries, updated by actual content edits rather than camera or sync activity. Synchronize and persist it using explicit versioning. Unknown legacy dates remain unknown; never relabel existing `updatedAt` as last edit. Sort names using locale-aware comparison, use deterministic tie-breaking, and place unknown dates consistently for either time direction. The list defaults to alphabetical and exposes both time directions.

### Workspace folder hierarchy

Store folders as workspace-scoped records with stable identities, names, and optional parent-folder identities; associate each board with at most one folder, or the workspace root. Keep this organization separate from board content so moving a board does not rewrite its nodes or attachments or affect its content-edit timestamp. Existing boards migrate to the root. Reject folder cycles locally and on the server. Keep guest and account hierarchies isolated and preserve folder data independently of individual board exports.

Extend the account cache, durable outbox, server ownership checks, and synchronization protocol to handle offline folder creation, rename, move, board placement, and recursive deletion. Use idempotent operations, revisions, and recoverable conflict handling; in particular, a concurrent folder deletion and board edit must not lose the edited board or its attachments. Persist sufficient deletion and recovery state across interruption and retries, and prevent newer unsupported clients from silently dropping hierarchy data.

In the board switcher, provide accessible nested navigation and actions for desktop and touch. Sort folders alphabetically within their parent; apply the selected board sort within each folder and at the root. Confirm recursive folder deletion explicitly, describing that all nested folders and boards will be deleted. Apply the existing workspace board-deletion safeguards to contained boards.

### Compatibility and rollout

Version shared schemas, validators, import/export, server contracts, and persistence together. Prevent older clients from overwriting data they cannot understand by rejecting unsupported newer schema versions, not silently stripping new fields. Stage deployment so clients can read server responses before new writes are enabled; retain backups and queued work across upgrade. Do not migrate inaccessible or unknown-newer-schema data destructively. Keep old data readable until the new representation is durably stored and recovery verified.

## Risks / Trade-offs

- **Client clock skew** -> Displayed winner can be chronologically wrong; retain the losing value and use a stable tie-breaker.
- **Complex structures and rich-text conflicts** -> Merge at explicit field boundaries and fall back to complete recoverable copies when safe combination is uncertain.
- **Cross-board moves spanning offline/cloud operations** -> Use durable staged transfer state, attachment readiness checks, idempotency, and interruption tests.
- **Mixed-version clients or duplicate checklist migrations** -> Enforce schema compatibility and deterministic migration identities; test import and multi-device upgrades.
- **Concurrent folder deletion or movement** -> Use durable workspace-scoped operations and conflict recovery; preserve boards, attachments, and an acyclic hierarchy.
- **Emulation misses mobile OS keyboard behavior** -> Automate representative viewports and touch paths, then validate actual iOS and Android keyboard/rotation behavior.
- **Legacy capability deltas not yet promoted** -> Reconcile predecessor specs before archiving this change so existing authentication, cloud, and settings requirements are not lost.

## Migration Plan

1. Establish schema/protocol compatibility and a recovery path before enabling new writes; preserve existing guest and account data and outboxes.
2. Introduce idempotent child-todo conversion, root placement for existing boards, and unknown legacy content-edit dates; verify repeated migration, offline sync, and older-client rejection.
3. Roll out cross-board references, transfer recovery, merge metadata, and session handling with revision-safe retries and tests.
4. Roll out responsive UI and expose the new workflows after the corresponding data paths are available.
5. On rollback, prevent older writers from saving upgraded documents; retain backups and recovery records until a compatible migration or forward fix is available.
