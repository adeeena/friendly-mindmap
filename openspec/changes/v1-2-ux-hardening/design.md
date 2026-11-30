# Design

## Context

v1.1.0 (branch `work/v1.2`, base `7fb4aa1`) is an Angular 20 standalone-components app; all state lives in signal-based services (`EditorStore`, `BoardSession`, `QuickEmojis`), rich text is TipTap wrapped by `bm-rich-editor` and sanitized by `core/rich-text.ts`, and i18n has en/fr/hu catalogs in `i18n.ts`. The deployed stack on aether (nginx :6610 -> API -> Postgres/RustFS, Caddy at mindmap.adena.dev) already has accounts; an `e2e` admin account was provisioned there via `docker compose run --rm -T --no-deps -v ~/.secrets/e2e-account-password:/run/secrets/account_password:ro bootstrap-admin` and verified with `POST /api/auth/login` (HTTP 200, Origin must be `https://mindmap.adena.dev`). `web/stack-e2e/loop.spec.ts` consumes `STACK_URL`, `STACK_ADMIN_USER/PASSWORD`, `STACK_BASIC_USER/PASSWORD`, `STACK_STATE_FILE` from env.

## Goals / Non-Goals

**Goals:** the 14 UX items from the v1.2 feedback list, implemented in the web app with unit + e2e coverage, without changing storage schemas or the server API.

**Non-Goals:** server-side board-name uniqueness enforcement (client-side only for now); a non-admin account creation path (the CLI only bootstraps admins — a second account, if needed for `STACK_BASIC_USER`, is provisioned the same way); changing export file formats beyond code-block rendering in Markdown.

## Decisions

1. **H toggles Hand/Pointer** — in `editor-shell.ts` the `tool.hand` command becomes `run: () => s.setTool(s.tool() === 'hand' ? 'pointer' : 'hand')`. Escape already returns to Pointer; no new state needed. The sticky-hand ask on touch is satisfied because the Hand *tool* is already persistent while active; we additionally surface the Hand toggle in the always-visible bottom-left corner group on coarse-pointer layouts (`@media (pointer: coarse)` in `_editor.scss`) so it is thumb-reachable.
2. **Single-tap edit on touch** — in `viewport.ts` `onPointerUp`, when the tap lands on an already-selected node and the tool is pointer, call `store.beginEdit(nodeId)` on the first tap; keep the existing double-tap path for unselected nodes so drag-to-move is not broken (drag threshold stays 3px).
3. **Menu clamping** — after `contextMenu.set(...)`, an `afterRenderEffect` in `editor-shell.ts` measures `.bm-context-menu` and clamps `x/y` to `[0, viewport - menuSize]` (same approach `edge-menu.ts` already uses vertically; extend to both axes for both menus).
4. **Camera stability** — `EditorStore.addChild/addSibling/createRootAt` call the existing `revealNode(id)` after mutation (pan-minimal, no zoom change); `RichEditor` focuses the ProseMirror view with `preventScroll: true` to stop the browser scrolling the page when the mobile keyboard opens. No `fitToScreen`/`camera.set` on edit paths.
5. **codeBlock** — enable TipTap `codeBlock` in `richExtensions()` (drop `codeBlock: false`), add `'codeBlock'` to `ALLOWED_NODES` in `core/rich-text.ts` with no attrs, render `<pre><code>` in `richToHtml`, fenced ``` in `richToMarkdown`, and preserve newlines in `richToPlain`. Default TipTap shortcut Mod-Alt-C applies.
6. **Notes scroll** — CSS only: `.bm-note-editor .ProseMirror { max-height: ~40vh; overflow: auto; }` inside `_editor.scss`; the panel keeps `overflow: auto` as backstop.
7. **Attachment drop zone + paste** — the `.bm-attachments` section in `notes-panel.ts` gets `(dragover)`/`(drop)` with a highlight class, reusing `session.attach(node.id, file)`; the whole section acts as the phone-friendly target. In `editor-shell.ts` `onPaste`, check `e.clipboardData.files` first: if files exist and exactly one node is selected, show the existing `confirmDialog` listing file names + node label, then attach each; if no selection, toast "select a node first"; text paste behavior unchanged when no files are present.
8. **Emoji catalog + search** — add 🐭 to the `nature` category and 🛍️ to `objects` in `EMOJI_CATEGORIES`; add a small keyword map (emoji -> search terms, incl. English aliases like "mouse", "bag") in `quick-emojis.ts`; in `emoji-bar.ts` the picker input filters the grid when the text is not a single emoji, and still submits literal emojis via `firstEmoji`.
9. **Emoji settings tab** — new `app-settings` capability: `settings-dialog.ts` gets an `emojis` tab rendering `QuickEmojis.all()` custom part with HTML5 drag-and-drop reorder plus add (from picker) / remove; `QuickEmojis` gains `setCustom(list: string[])` persisting to `EMOJI_STORAGE_KEY`, still capped at `MAX_CUSTOM_EMOJIS = 12`.
10. **Board naming** — `BoardSession.create`/`rename` validate: trim, slice 200, empty -> `Board ${yyyy-MM-DD HH:mm}` (local time via `Intl.DateTimeFormat`); duplicate = exact case-sensitive match against `boards()` names (excluding the board being renamed); rejection returns an error the board dialog shows inline (and the toolbar rename shows a toast). Works for both local and account workspaces since it checks the session's board list.
11. **i18n** — all new strings added to en, fr and hu in `i18n.ts` (`MessageKey` union first).
12. **E2E account** — ops-only, already executed on aether: user `e2e` (admin), password stored in `~adena/.secrets/e2e-account-password` (chmod 600) on the server, never in git. stack-e2e consumes it via `STACK_*` env; a runbook line goes in the change's tasks, not in the app.

## Risks / Trade-offs

- Single-tap-edit on selected nodes changes muscle memory (tap to select, tap again to edit); mitigated by keeping double-tap for unselected nodes and by the 3px drag threshold. Covered by mobile e2e.
- Clipboard files on paste are only exposed by some browsers (Chromium yes, some WebKit builds only for images); the confirmation dialog degrades to text paste when no files are present.
- Client-side duplicate-name check can race with another tab/device creating the same name; the server does not enforce uniqueness in this change (noted as follow-up).
- `revealNode` after add may still pan when the new node is genuinely off-screen — that is intended (minimal reveal), not a jump.
- Drag-and-drop reorder in settings uses HTML5 DnD (fine on desktop); on touch, up/down buttons are provided as the accessible alternative.
