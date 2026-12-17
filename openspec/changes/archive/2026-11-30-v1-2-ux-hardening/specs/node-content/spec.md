# Spec Delta

## MODIFIED Requirements

### Requirement: Emoji and icon
The system SHALL let the user attach one emoji or icon to a node, shown before its text; the emoji picker catalog SHALL include "mouse face" (🐭) and "shopping bag" (🛍️), and its input SHALL filter the catalog by keyword (for example typing "mouse" shows 🐭) while still accepting a literal pasted emoji.

#### Scenario: Add emoji
- **WHEN** the user chooses the emoji "🛒" for node "Groceries"
- **THEN** the node shows "🛒" before its text

#### Scenario: Search emoji by keyword
- **WHEN** the user opens the emoji picker and types "bag"
- **THEN** the grid shows 🛍️ (shopping bag) among the matches

#### Scenario: Paste literal emoji
- **WHEN** the user pastes "🐭" into the picker input and submits
- **THEN** 🐭 is applied to the node and added to the quick bar

### Requirement: Rich text
Node text and notes SHALL support multiple lines, bold, italic, hyperlinks and fenced code blocks (```), with Cmd/Ctrl+B, Cmd/Ctrl+I, Cmd/Ctrl+K (while editing) and a code-block shortcut; links open in a new tab with safe link attributes, and only http, https and mailto links are allowed. Code blocks SHALL survive sanitize, save/reload, and SHALL export as fenced blocks in Markdown, `<pre><code>` in HTML and raw text with newlines in plain text.

#### Scenario: Bold text
- **WHEN** the user selects a word while editing and presses Cmd/Ctrl+B
- **THEN** the word is rendered bold and stays bold after save and reload

#### Scenario: Code block round-trips
- **WHEN** the user wraps a line in a code block, saves, and reloads
- **THEN** the code block is still rendered as a block and the Markdown export contains a fenced ``` block

#### Scenario: Unsafe link rejected
- **WHEN** the user tries to add a link with a "javascript:" URL
- **THEN** the link is not created

### Requirement: Notes panel
The system SHALL let users attach a rich-text note to a node, edited in a side panel for the selected node; the note editor SHALL scroll within a bounded height so long notes never push the panel's attachments or the panel itself outside the viewport; nodes with notes show a note indicator.

#### Scenario: Open notes
- **WHEN** the user selects node "A" and opens the notes panel
- **THEN** the panel shows and edits "A"'s note, and "A" shows a note indicator once the note is non-empty

#### Scenario: Long note scrolls inside the editor
- **WHEN** the note grows beyond the editor's maximum height
- **THEN** the editor area scrolls internally and the attachments section stays reachable without the panel overflowing the screen

### Requirement: Attachments
The system SHALL let users attach files of any type to a node, up to 10 MB per file, stored with the board; the notes panel SHALL provide a drop zone over the attachments section that accepts dragged files (with a visible highlight and a large touch-friendly target), and pasting (Ctrl/Cmd+V) files from the clipboard SHALL ask for confirmation — naming the files and the target node — before attaching them to the selected node. Nodes show an attachment count, and the notes panel lists attachments for opening, downloading, and removing.

#### Scenario: Attach a file
- **WHEN** the user drops a 2 MB PDF onto node "A"
- **THEN** the file is attached to "A" and listed in the panel

#### Scenario: Drop onto the drop zone
- **WHEN** the user drags a file over the attachments section of the notes panel and releases
- **THEN** the file is attached to the panel's node and listed, with a visible drop highlight while hovering

#### Scenario: Paste files with confirmation
- **WHEN** node "A" is selected, the clipboard holds files, and the user presses Ctrl/Cmd+V on the canvas
- **THEN** a confirmation dialog lists the file names and "A", and the files are attached only after confirming

#### Scenario: Paste files without selection
- **WHEN** no node is selected, the clipboard holds files, and the user presses Ctrl/Cmd+V on the canvas
- **THEN** no attachment is created and the user is told a node must be selected first

#### Scenario: Too large
- **WHEN** the user attaches a 12 MB file
- **THEN** the attachment is refused with a message stating the 10 MB limit

#### Scenario: Image preview
- **WHEN** the attached file is an image
- **THEN** the panel shows a thumbnail preview
