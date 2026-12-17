# Tasks

## 1. Tool modes and hotkeys

- [x] 1.1 Make `H` toggle Hand/Pointer in the `tool.hand` command in `web/src/app/ui/editor-shell.ts`; update the hotkey spec scenario wording in tooltips if needed
- [x] 1.2 Add a thumb-reachable sticky Hand toggle to the always-visible corner group on coarse-pointer layouts (`styles/_editor.scss` + `editor-shell.ts`)
- [x] 1.3 Unit/e2e: `H` toggles both ways; hand stays active after a touch pan (mobile project)

## 2. Canvas viewport fixes

- [x] 2.1 Single tap on an already-selected node enters edit in `ui/viewport.ts` (keep double-tap for unselected nodes, keep 3px drag threshold)
- [x] 2.2 Clamp the node context menu into the viewport on both axes (measure in `afterRenderEffect` in `editor-shell.ts`); extend the same clamp to the edge menu horizontally (`ui/edge-menu.ts`)
- [x] 2.3 Camera stability: call `revealNode(id)` after `addChild`/`addSibling`/`createRootAt` in `editor/editor-store.ts`; focus the rich editor with `preventScroll: true` in `ui/rich-editor.ts`
- [x] 2.4 e2e: right-click near right/bottom edge keeps menu on screen; tap-selected-node edits on mobile; adding a child off-screen pans minimally without zoom change

## 3. Emoji catalog, search, settings tab

- [x] 3.1 Add 🐭 (nature) and 🛍️ (objects) to `EMOJI_CATEGORIES` in `ui/quick-emojis.ts`
- [x] 3.2 Add emoji keyword metadata and keyword filtering of the picker grid in `ui/emoji-bar.ts` (literal emoji submit still works)
- [x] 3.3 Add `setCustom(list)` (cap 12, persisted to `EMOJI_STORAGE_KEY`) to `QuickEmojis`
- [x] 3.4 New "Emojis" tab in `ui/settings-dialog.ts`: add/remove custom emojis (max 12) and drag-and-drop reorder (with button alternative for touch)
- [x] 3.5 i18n keys for all of the above in en/fr/hu (`i18n.ts`); unit tests for search filtering and the cap

## 4. Attachments and clipboard files

- [x] 4.1 Drop zone on the attachments section in `ui/notes-panel.ts` (dragover highlight, drop attaches via `session.attach`, large touch target)
- [x] 4.2 In `editor-shell.ts` `onPaste`: if `clipboardData.files` is non-empty and one node is selected, confirm via `confirmDialog` (file names + node) then attach; if no selection, toast; text paste unchanged otherwise
- [x] 4.3 e2e: drop file onto the drop zone attaches; paste file with confirmation attaches only after confirming

## 5. Rich text code blocks and notes scroll

- [x] 5.1 Enable TipTap `codeBlock` in `richExtensions()` (`ui/rich-editor.ts`)
- [x] 5.2 Allow `codeBlock` in the sanitizer and handle it in `richToHtml` (`<pre><code>`), `richToMarkdown` (``` fences), `richToPlain` (newlines) in `core/rich-text.ts`
- [x] 5.3 Bound the notes editor height with internal scroll (`styles/_editor.scss` `.bm-note-editor .ProseMirror`)
- [x] 5.4 Unit tests for sanitize/export round-trip of codeBlock; e2e: type a code block in a note, reload, still a block

## 6. Board naming rules

- [x] 6.1 `BoardSession.create`/`rename`: empty name -> `Board YYYY-MM-DD HH:mm` local time; reject exact case-sensitive duplicates against the workspace board list (excluding self on rename) with an error result
- [x] 6.2 Surface the error inline in the board switcher create/rename forms (`ui/board-dialogs.ts`) and as a toast for toolbar rename (`ui/toolbar.ts`); i18n en/fr/hu
- [x] 6.3 Unit tests for default-name format and duplicate rejection (case-sensitive, self-rename allowed); e2e for create-empty and duplicate-create flows

## 7. Integration-test account (ops, server aether)

- [x] 7.1 Provision e2e accounts on aether: `e2e` (admin) via the `bootstrap-admin` compose service and `e2e-basic` (role basic) via argon2 hash + SQL insert; both verified with `POST /api/auth/login` (200, correct roles). Passwords live in `~adena/.secrets/e2e-account-password` and `~adena/.secrets/e2e-basic-password` on the server (mode 600), never in git
- [x] 7.2 Add `web/playwright.stack.config.ts` (testDir `stack-e2e`, no webServer, baseURL from `STACK_URL`) and document the env contract (`STACK_URL`, `STACK_STATE_FILE`, `STACK_ADMIN_USER/PASSWORD`, `STACK_BASIC_USER/PASSWORD`) in its header comment — variable names only, never passwords
- [x] 7.3 Validate the stack harness locally WITHOUT touching preprod: `STACK_URL=http://localhost:6610 STACK_STATE_FILE=/tmp/s.json STACK_ADMIN_USER=x STACK_ADMIN_PASSWORD=x STACK_BASIC_USER=x STACK_BASIC_PASSWORD=x npx playwright test -c playwright.stack.config.ts --list` lists the loop tests. Rule (agreed with user): stack-e2e runs only against a locally composed stack or CI — never against the preprod machine; the e2e accounts on aether are for provisioning verification only

## 9. Root emphasis and one-sided layout (+1)

- [x] 9.1 Add a `root` style for parentless nodes in `ui/node-view.ts` + `styles/_editor.scss` (accent fill, semibold, AA contrast in both themes)
- [x] 9.2 Lock the one-sided anchoring with unit tests in `layout/layout.spec.ts`: Horizontal => root is leftmost and vertically centered on its children block, Vertical => root topmost and horizontally centered; Balanced unchanged
- [x] 9.3 e2e: root renders with the emphasis style; switching direction to Horizontal keeps all children strictly right of the root

## 10. Send root subtree to another board (+2)

- [x] 10.1 Add "Send to board…" to the node context menu in `ui/editor-shell.ts`, visible only when the node has no parent
- [x] 10.2 Implement the move in `persistence/board-session.ts` (or a dedicated method): copy subtree + internal links, paste as new root on the target board, copy attachment blobs with fresh ids, delete subtree from source (dropping dangling cross-links), save both boards; confirmation dialog before executing; board picker excludes the current board
- [x] 10.3 i18n keys (en/fr/hu) for the menu item, dialog and errors
- [x] 10.4 Unit tests for the move (structure, attachments, links dropped/kept) and e2e: send root to another board, verify both boards afterwards

## 11. Verification

- [x] 11.1 `cd web && npm test` (jest unit suite) green — 283/283 across 26 suites
- [x] 11.2 Local playwright run: chromium 97 passed / 0 failed and webkit 85 passed / 0 failed, including all new scenarios (H toggle, sticky hand, tap-to-edit, menu clamp, camera stability, emoji search + settings tab, board naming rules, code block, send-to-board). The mobile project was not executed — the user halted further e2e runs on this machine; stack-e2e never runs against preprod (local/CI only)
- [x] 11.3 `cd web && npm run build` green (production bundle complete; AXE scenarios passed within the chromium run above)
- [x] 11.4 `openspec validate --changes` clean — 3/3 changes pass, including v1-2-ux-hardening
