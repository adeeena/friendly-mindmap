# Tasks

## 1. Compatibility and data foundations

- [x] 1.1 Version shared board/reference/merge metadata and validators, including unknown legacy edit times; verify old and new fixtures migrate without data loss and unknown-newer schemas remain protected.
- [x] 1.2 Update guest and account persistence plus import/export to preserve the new fields and pending work; verify round trips and mixed-version rejection.
- [x] 1.3 Update cloud contracts and API/database migration as needed for new metadata and safe older-client behavior; verify API contract and compatibility tests.
- [x] 1.4 Document schema, deployment order, recovery, and rollback restrictions; verify documentation matches the implemented compatibility behavior.

## 2. Child todos and checklists

- [x] 2.1 Implement idempotent migration of each legacy child-todo to a separate checklist copy while retaining original child nodes and content; verify nested children, files, repeated loads, imports, and two-device migration.
- [x] 2.2 Remove child-todo controls and automatic child checkboxes without removing migrated content; verify old and new boards no longer expose the removed mode.
- [x] 2.3 Add checklist-to-normal-node conversion preserving title, item order, and checked markers as plain text; verify empty, checked, unchecked, and long items.
- [x] 2.4 Make long checklist item text wrap and remain editable on mobile and desktop; verify spaced and unbroken text using focused UI tests.
- [x] 2.5 Update user-facing checklist and migration documentation; verify described conversion and preserved content against tests.

## 3. Reliable synchronization and authentication

- [ ] 3.1 Reproduce the reported unexpected logout/device message with controlled same-account sessions; record the trigger in an automated regression test and distinguish it from real expiry and account changes.
- [x] 3.2 Implement per-unit client edit metadata and three-way merge of independent changes; verify concurrent different-node, property, checklist, attachment, and structural edits.
- [x] 3.3 Resolve competing edits by client timestamp with deterministic ties and durable accessible recovery; verify equal/missing/skewed clocks, rich-text conflicts, delete-versus-edit, and missing attachment fallback.
- [x] 3.4 Integrate merging with revision checks, outbox leases, retries, and account isolation; verify lost acknowledgements, overlapping tabs, rebase races, offline reload, and older clients.
- [ ] 3.5 Correct reproduced session interruption without weakening revocation, expiry, CSRF, or account switching; verify two devices remain signed in and genuine failures retain pending work.
- [x] 3.6 Suppress routine sync/device interruptions, retain intervention-required errors, and explain disabled login controls; verify missing fields, busy state, auth-required state, and successful reconnect.
- [x] 3.7 Document merge semantics, client-clock limitations, recovery access, and actionable sync states; verify documentation against supported workflows.

## 4. Board dates and ordering

- [x] 4.1 Persist and synchronize last-content-edit times separately from camera and sync updates; verify content edits change the date while camera-only moves do not, and legacy dates remain unknown.
- [x] 4.2 Add alphabetical default and last-edit ascending/descending controls with localized labels and deterministic unknown/tie handling; verify sorting and displayed timestamps.
- [x] 4.3 Document board sorting and unknown legacy dates; verify descriptions match the UI.
- [x] 4.4 Add workspace-scoped nested folder records and board placement, migrating existing boards to the root; verify guest/account isolation, reload, and folder cycle rejection.
- [x] 4.5 Support offline folder and board-placement operations in the durable outbox and cloud API; verify reconnect, idempotent retry, concurrent moves, and deletion-versus-edit recovery with attachments.
- [x] 4.6 Add accessible folder create, rename, move, expand, and board-placement controls with per-folder sorting; verify phone, tablet, keyboard, and desktop navigation.
- [x] 4.7 Add explicit recursive folder-delete confirmation and durable deletion of nested folders and boards; verify cancel, interruption, retries, and existing board deletion safeguards.
- [x] 4.8 Document folder organization, recursive deletion, offline behavior, and workspace isolation; verify the documented workflows against tests.

## 5. References, reparenting, and subtree moves

- [x] 5.1 Implement validated workspace-scoped cross-board references and navigation; verify keyboard/touch use, unavailable targets, and guest/account isolation.
- [x] 5.2 Add an explicit reparent action for roots and subtrees with cycle prevention; verify touch and keyboard workflows retain descendants and reject invalid parents.
- [x] 5.3 Add confirmation and durable idempotent subtree transfer into a new board; verify cancellation, source retention on failure, and new-root hierarchy.
- [x] 5.4 Preserve attachments, internal links, and cross-boundary/inbound references throughout staged moves; verify offline, missing-file, policy-rejection, interrupted, and retry cases.
- [x] 5.5 Update collapse badges and accessible labels to count direct children; verify a node with nested grandchildren reports only its immediate children.
- [x] 5.6 Document cross-board references, reparenting, and move/recovery behavior; verify instructions against guest and account workflows.

## 6. Mobile editing and controls

- [x] 6.1 Reproduce and correct contextual-toolbar overlap at phone width; verify all node actions are reachable at 375 CSS pixels and in tablet layouts.
- [x] 6.2 Correct touch editing and camera behavior around focus, keyboard, panning, and pinch; verify the edited node stays visible without unrelated camera jumps and browser accessibility zoom remains available.
- [x] 6.3 Keep toolbars, dialogs, toasts, and banners within the visual viewport and safe areas; verify narrow/short screens, long localized messages, and keyboard-open states.
- [x] 6.4 Redesign mobile settings and attachment controls while preserving previews, downloads, transfer states, policies, and accessibility; verify phone/tablet screenshots and keyboard interaction.
- [x] 6.5 Hide Notes when selection is not exactly one node and preserve edited notes; verify clear selection, multi-selection, and reselect behavior.
- [x] 6.6 Verify touch add/connect/reattach actions need no hover or physical keyboard and remain accessible; update relevant editor documentation.

## 7. Integrated verification

- [x] 7.1 Run focused unit, API/contract, and browser tests covering the changed paths; verify builds and record any environment-dependent limitations.
- [x] 7.2 Exercise the full phone and tablet workflow in an isolated browser, including editing, settings, checklist, attachment, toasts, and cross-board navigation; verify no obstructed controls or horizontal overflow.
- [x] 7.3 Exercise two-device offline editing, folder organization and recursive deletion conflicts, conflict recovery, session continuity, and interrupted subtree transfer end to end; verify all edits and attachments survive or remain recoverable.
- [x] 7.4 Validate keyboard/rotation behavior on real iOS and Android devices when available; record any unverified device-specific behavior explicitly.

## Workflow follow-up

- Reconcile the completed predecessor cloud, auth, settings, attachment, and structure deltas with the main specs before archiving this change; revise any conflicting requirements, especially prior conflict-copy-only behavior.

Verification note: focused web tests (93), the folder API integration test, nested-folder Chromium browser test (including three repeat runs), and web/API builds passed. The previously observed full API-suite streaming-memory test still needs a follow-up (21/22 tests passed; the 256 MiB test exceeded its external-memory threshold); the full suite was not rerun in this verification pass.

Authentication follow-up: controlled API coverage confirms two independent same-account sessions remain valid and distinguishes session replacement, revocation, and expiry. The reported client-visible “opened from another device” interruption was not reproduced in this environment, so tasks 3.1 and 3.5 remain open pending a reproducible scenario; session protections were not weakened.
