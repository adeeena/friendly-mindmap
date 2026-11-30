# Tasks

## 1. Tool modes and hotkeys

- [ ] 1.1 Make `H` toggle Hand/Pointer in the `tool.hand` command in `web/src/app/ui/editor-shell.ts`; update the hotkey spec scenario wording in tooltips if needed
- [ ] 1.2 Add a thumb-reachable sticky Hand toggle to the always-visible corner group on coarse-pointer layouts (`styles/_editor.scss` + `editor-shell.ts`)
- [ ] 1.3 Unit/e2e: `H` toggles both ways; hand stays active after a touch pan (mobile project)

## 2. Canvas viewport fixes

- [ ] 2.1 Single tap on an already-selected node enters edit in `ui/viewport.ts` (keep double-tap for unselected nodes, keep 3px drag threshold)
- [ ] 2.2 Clamp the node context menu into the viewport on both axes (measure in `afterRenderEffect` in `editor-shell.ts`); extend the same clamp to the edge menu horizontally (`ui/edge-menu.ts`)
- [ ] 2.3 Camera stability: call `revealNode(id)` after `addChild`/`addSibling`/`createRootAt` in `editor/editor-store.ts`; focus the rich editor with `preventScroll: true` in `ui/rich-editor.ts`
- [ ] 2.4 e2e: right-click near right/bottom edge keeps menu on screen; tap-selected-node edits on mobile; adding a child off-screen pans minimally without zoom change

## 3. Emoji catalog, search, settings tab

- [ ] 3.1 Add 🐭 (nature) and 🛍️ (objects) to `EMOJI_CATEGORIES` in `ui/quick-emojis.ts`
- [ ] 3.2 Add emoji keyword metadata and keyword filtering of the picker grid in `ui/emoji-bar.ts` (literal emoji submit still works)
- [ ] 3.3 Add `setCustom(list)` (cap 12, persisted to `EMOJI_STORAGE_KEY`) to `QuickEmojis`
- [ ] 3.4 New "Emojis" tab in `ui/settings-dialog.ts`: add/remove custom emojis (max 12) and drag-and-drop reorder (with button alternative for touch)
- [ ] 3.5 i18n keys for all of the above in en/fr/hu (`i18n.ts`); unit tests for search filtering and the cap

## 4. Attachments and clipboard files

- [ ] 4.1 Drop zone on the attachments section in `ui/notes-panel.ts` (dragover highlight, drop attaches via `session.attach`, large touch target)
- [ ] 4.2 In `editor-shell.ts` `onPaste`: if `clipboardData.files` is non-empty and one node is selected, confirm via `confirmDialog` (file names + node) then attach; if no selection, toast; text paste unchanged otherwise
- [ ] 4.3 e2e: drop file onto the drop zone attaches; paste file with confirmation attaches only after confirming

## 5. Rich text code blocks and notes scroll

- [ ] 5.1 Enable TipTap `codeBlock` in `richExtensions()` (`ui/rich-editor.ts`)
- [ ] 5.2 Allow `codeBlock` in the sanitizer and handle it in `richToHtml` (`<pre><code>`), `richToMarkdown` (``` fences), `richToPlain` (newlines) in `core/rich-text.ts`
- [ ] 5.3 Bound the notes editor height with internal scroll (`styles/_editor.scss` `.bm-note-editor .ProseMirror`)
- [ ] 5.4 Unit tests for sanitize/export round-trip of codeBlock; e2e: type a code block in a note, reload, still a block

## 6. Board naming rules

- [ ] 6.1 `BoardSession.create`/`rename`: empty name -> `Board YYYY-MM-DD HH:mm` local time; reject exact case-sensitive duplicates against the workspace board list (excluding self on rename) with an error result
- [ ] 6.2 Surface the error inline in the board switcher create/rename forms (`ui/board-dialogs.ts`) and as a toast for toolbar rename (`ui/toolbar.ts`); i18n en/fr/hu
- [ ] 6.3 Unit tests for default-name format and duplicate rejection (case-sensitive, self-rename allowed); e2e for create-empty and duplicate-create flows

## 7. Integration-test account (ops, server aether)

- [ ] 7.1 Provision `e2e` account on aether via `bootstrap-admin` compose service — DONE (verified: `POST /api/auth/login` returns 200 with Origin `https://mindmap.adena.dev`; password in `~adena/.secrets/e2e-account-password` on the server, mode 600, not in git)
- [ ] 7.2 Wire `STACK_URL=https://mindmap.adena.dev`, `STACK_ADMIN_USER/PASSWORD` (and `STACK_BASIC_USER/PASSWORD` via a second bootstrapped account if the harness needs a non-admin) plus `STACK_STATE_FILE` for `web/stack-e2e/loop.spec.ts`; document the env contract in the repo (docs or CI variable names only, never the password)
- [ ] 7.3 Run `STACK_URL=... npx playwright test web/stack-e2e` against the deployed stack with the e2e account and confirm the loop passes

## 9. Root emphasis and one-sided layout (+1)

- [ ] 9.1 Add a `root` style for parentless nodes in `ui/node-view.ts` + `styles/_editor.scss` (accent fill, semibold, AA contrast in both themes)
- [ ] 9.2 Lock the one-sided anchoring with unit tests in `layout/layout.spec.ts`: Horizontal => root is leftmost and vertically centered on its children block, Vertical => root topmost and horizontally centered; Balanced unchanged
- [ ] 9.3 e2e: root renders with the emphasis style; switching direction to Horizontal keeps all children strictly right of the root

## 10. Send root subtree to another board (+2)

- [ ] 10.1 Add "Send to board…" to the node context menu in `ui/editor-shell.ts`, visible only when the node has no parent
- [ ] 10.2 Implement the move in `persistence/board-session.ts` (or a dedicated method): copy subtree + internal links, paste as new root on the target board, copy attachment blobs with fresh ids, delete subtree from source (dropping dangling cross-links), save both boards; confirmation dialog before executing; board picker excludes the current board
- [ ] 10.3 i18n keys (en/fr/hu) for the menu item, dialog and errors
- [ ] 10.4 Unit tests for the move (structure, attachments, links dropped/kept) and e2e: send root to another board, verify both boards afterwards

## 11. Verification

- [ ] 11.1 `cd web && npm test` (jest unit suite) green
- [ ] 11.2 `cd web && npx playwright test` (chromium, webkit, mobile projects) green, including new scenarios
- [ ] 11.3 `cd web && npm run build` green; AXE checks in a11y-ux.spec.ts still pass
- [ ] 11.4 `openspec validate --change v1-2-ux-hardening` clean
