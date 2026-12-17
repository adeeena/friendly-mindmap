# Proposal

## Why

User testing on desktop and phone surfaced a batch of interaction bugs and missing affordances in v1.1.0: the Hand tool is a one-way switch, the node context menu can render off-screen, adding or editing a node can make the viewport jump, the emoji picker has no working search, file attachment is hard to reach (especially on phone), the notes editor overflows its panel, rich text has no code block, board creation allows empty/duplicate names, and there is no dedicated integration-test account on the deployed stack. This change fixes all of them in one coherent UX-hardening pass for v1.2.

## What Changes

- **Hand tool toggle**: pressing `H` toggles between Hand and Pointer (previously `H` only activated Hand). On touch devices a sticky Hand toggle stays reachable so panning does not require menus.
- **Single-tap edit on touch**: tapping an already-selected node enters text edit (double-tap still works for unselected nodes).
- **Context menu clamping**: the node context menu (and edge menu) always renders fully inside the viewport.
- **Viewport stability**: adding a child/sibling/root or finishing an edit never resets or refits the camera; the view pans only minimally to keep the affected node visible.
- **Emoji catalog + search**: the picker gains "mouse face" (🐭) and "shopping bag" (🛍️), and the picker input filters the emoji grid by keyword (typing a literal emoji still works).
- **Emoji settings tab**: Settings gains an "Emojis" tab where the user picks up to 12 custom quick-bar emojis and reorders them by drag and drop; the order persists.
- **Attachments**: the notes panel attachments section is a drop zone (with phone-friendly large target), and Ctrl/Cmd+V with files in the clipboard asks for confirmation before attaching them to the selected node.
- **Notes panel**: the note editor scrolls within a bounded height instead of overflowing the panel.
- **Rich text**: notes and node text support fenced code blocks (```) in the editor, sanitizer, and Markdown/HTML/plain exports.
- **Board naming**: creating or renaming a board with an empty name defaults to "Board YYYY-MM-DD HH:mm" (local time); creating or renaming to a name that already exists (case-sensitive) is rejected with an inline error.
- **Root emphasis and one-sided layout** (+1): root nodes are visually distinguished, and the layout modes pin the root at the tree's start edge — Horizontal = root at left-center with everything to the right only, Vertical = root at top-center with everything below only.
- **Send root subtree to another board** (+2): the context menu of a root node offers "Send to board…" to move the root and all descendants (with attachments and internal links) to another board after confirmation.
- **Integration test account**: a dedicated `e2e` account exists on the deployed stack (aether, 192.168.88.100) and stack-e2e is wired to consume credentials via environment variables.

Delete-with-confirmation for boards already exists and is covered by the `board-persistence` spec; no change needed there (regression coverage only).

## Capabilities

### New Capabilities
- `app-settings`: settings dialog tabs beyond appearance/language, including the quick-emoji editor (pick up to 12, drag-and-drop reorder, persisted).

### Modified Capabilities
- `editor-tools`: `H` toggles Hand/Pointer; sticky Hand toggle reachable on touch layouts.
- `canvas-viewport`: context/edge menus clamped to the viewport; single-tap edit on already-selected nodes; camera stability on add/edit (no jumps, minimal reveal pan).
- `node-content`: fenced code blocks in rich text; notes editor bounded scroll; attachment drop zone in the notes panel; paste-files-with-confirmation; emoji catalog additions (🐭, 🛍️) and keyword search in the emoji picker.
- `board-persistence`: board create/rename naming rules — timestamped default name and case-sensitive duplicate rejection.
- `auto-layout`: root-node visual emphasis; one-sided layout modes pinning the root at the left-center (Horizontal) or top-center (Vertical) edge of its tree.
- `mindmap-structure`: "Send to board…" on root nodes moves the whole subtree (nodes, attachments, internal links) to another board after confirmation.

## Impact

- Web app (`web/src/app`): `ui/editor-shell.ts` (H toggle command, paste handler, context menu clamping), `ui/viewport.ts` (tap-to-edit, menu clamping), `ui/notes-panel.ts` (drop zone, scroll), `ui/emoji-bar.ts` + `ui/quick-emojis.ts` (search, catalog, ordering API), `ui/settings-dialog.ts` (new Emojis tab), `ui/rich-editor.ts` + `core/rich-text.ts` (codeBlock), `persistence/board-session.ts` + `ui/board-dialogs.ts` + `ui/toolbar.ts` (naming validation), `editor/editor-store.ts` (reveal after mutations), `i18n.ts` (new keys in en/fr/hu), `styles/_editor.scss` (notes scroll, drop zone, touch hand toggle, menu clamp).
- Tests: unit specs (`*.spec.ts`) plus Playwright `e2e` (chromium/webkit/mobile) and `stack-e2e` for the deployed stack.
- Infrastructure: an `e2e` account on the aether Docker host, provisioned via the `bootstrap-admin` compose service (already done and verified); credentials live in a server-side secret file, never in the repo. `web/stack-e2e/loop.spec.ts` reads `STACK_URL`, `STACK_ADMIN_USER/PASSWORD`, `STACK_BASIC_USER/PASSWORD`, `STACK_STATE_FILE` from the environment.
- Not changed: server API (no server-side board-name uniqueness in this change), storage schemas, export formats beyond adding code-block rendering to Markdown export.
