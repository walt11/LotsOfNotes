# Editor behavior comparison

On December 29, 2026, I ran the installed Mac App Store version of UpNote 9.22.9 signed out in a temporary profile. I used generated text, images, a text attachment and a two-page PDF. I inspected the Edit and Format menus and editor preferences, clicked toolbar controls and sent keyboard input at different caret positions. The input probes covered 32 line prefixes, 25 inline examples and 64 combinations of keys and caret positions across eight block types. The reference was the Mac app. The LotsOfNotes comparisons use the shared editor on macOS, iOS and Android.

## Behavior observed in the editor

| Area | Reference observation and LotsOfNotes behavior |
| --- | --- |
| Line markers | Space after one through six hashes, an asterisk, plus, hyphen, digits and a period, `[]`, `[x]` or `>` changes the line. A leading space before the hyphen, `1)`, `a.` and seven hashes stay literal. Hyphen and Space makes an ordinary bullet. Hyphen and Return stays literal. |
| Inline markers | Paired asterisks and underscores apply emphasis. Tildes strike through, backticks format code, double equals highlight and double dollar signs delimit TeX. Single dollars stay literal. The next typed character leaves the completed style. |
| Headings | Return midway splits a heading. Return at the end returns to body text. Shift-Return breaks a line. |
| Rules and code | Return after three dashes, stars or underscores creates a divider. Three backticks with an optional language start code. Inside code Tab advances to a four-column stop. Return retains blank lines. |
| Collapsible sections | Return at the front of a nonempty title inserts a paragraph above and keeps the caret in the title. In the middle it moves the suffix into the body. At the end it enters the body. Repeated Return adds lines inside the section. Click or tap below it to continue outside. Select several body lines normally. |
| Lists | Return continues a row or exits an empty row. Tab indents. Backspace at the start removes list formatting. Removing the last character of a checklist label preserves the checkbox. |
| Quotes and preformatted code | At the first character Return creates a line above. Backspace there removes the group formatting. Without a selection a new group can be inserted between two parts of a paragraph. A selection can span several lines. |
| Slash commands | Type a slash and a search term, then use the arrow keys and Return, Tab or a pointer. Examples include `/h2`, `/2x2` and `/date`. Escape dismisses the choices. |
| Tables | The size picker offers square tables from 2 to 10. Return inserts a line break inside a cell. Tab advances and adds a row at the end. Shift-Tab goes back. The table menu supports structural edits, cell backgrounds, rectangular merges and copying. |
| Pictures and files | The reference image presets measured 50%, 75% and 100%. LotsOfNotes preserves previously saved photo sizes until resized. Drag the resize handle or use its arrow keys. The underlying attachment stays unchanged. PDF preview height and the choice of link or preview are configurable. |
| Templates | Insert a text template at the caret. Date and time tokens such as `{{YYYY}}` and `{{date}}` expand outside code. Use New from Template for files and internal references so the app can check access to the destination. |

## Controls inspected

The reference Edit and Format menus, slash picker and settings provided the command inventory below. Inspection of a menu entry alone does not verify its complete behavior.

- Text tools include six heading levels, body text, bold, italic, underline, strikethrough, subscript, superscript, text color, highlight, four alignments, inline code and clear formatting.
- Structure tools include list types, task toggling, indentation, paragraph movement, quote, code block, collapse and expand, divider, page break, tables and directional row and column insertion.
- Insert tools include links, video, TeX, dates, time, templates, images and files. If the host denies direct clipboard access, the Markdown commands open a text field for manual copy or paste. The table copy fallback provides tab-separated text.
- **Start speaking** and **Stop speaking** use an offline voice on hosts with speech synthesis. The automated checks use a simulated speech service to verify selection handling, local voice choice and cancellation. Actual speaker output and device voice availability remain unverified.
- **More → Editor preferences** controls Markdown shortcuts, slash commands, tag suggestions, spell checking, code wrapping, task order and appearance, initial body style, image size, PDF display, line length, spacing and room below the note. **Arrange toolbar** changes tool order.

## Deliberate differences and verification limits

- UpNote allowed Backspace to merge the first body line into the title. LotsOfNotes protects this boundary at the owner's request. Forward Delete also stops at the end of the title.
- LotsOfNotes retains an independent note title, existing defaults and its synchronized document format. Normal desktop Tab inserts an actual tab. UpNote inserted a wide space in the plain text probe.
- Menu locations, keyboard layout, native pickers, OS text services, clipboard permissions, dictation, AutoFill and accessibility behavior depend on the host. I did not validate every native service, external provider, paid or account-dependent workflow, keyboard layout or physical touch gesture. No live account was connected to the comparison profile.

## Native menu checks

The Mac main and detached windows expose **Edit → Paste and Match Style**, **Emoji & Symbols** and a **Format** menu. The Edit commands use the [Electron menu roles](https://www.electronjs.org/docs/latest/api/menu-item) and [system character picker](https://www.electronjs.org/docs/latest/api/app#appshowemojipanel-macos-windows). The Format menu sends paragraph, inline, alignment, list, table, section, code and insertion commands to the focused body. Unsupported detached actions such as file import stay out of that window. The detached renderer uses the bundled Markdown parser to convert clipboard text locally.

The menu records and the editor commands are tested separately. The harness never reads the system clipboard. A stub returns synthetic Markdown for the detached window. Other cases deny the clipboard to exercise recovery. This does not establish how other applications interpret every pasteboard format.

Dailymotion support requires a [player ID and video ID](https://developers.dailymotion.com/reference/migration-guide-new-embed-endpoint). A standard share link alone does not supply the player configuration.

## Repeatable checks

- `tests/editor-behavior-browser.js` exercises both toolbar layouts with generated notes. `tests/section-markdown-browser.js` checks section navigation, selection, title boundaries and serialization. The checklist, links, code, tables, undo and visual writer suites exercise related editing paths.
- `python3 tests/mac_smoke.py` runs against a locally built Mac package and a disposable library. `osascript -l JavaScript ios/Tests/EditorWebKitChecks.js` exercises shared code in WebKit. The Xcode scheme runs packaged WKWebView and simulator UI checks.
- For Android, open a fresh WebView Shell at `about:blank` on the disposable LotsNotesAPI35 emulator. From the repository root run `ANDROID_SERIAL=emulator-5554 node android/tests/editor-webview.mjs` with the actual emulator serial. This uses the browser engine with a stub native bridge. It does not install the app or exercise the Android system picker, native storage or phone keyboard.

## Coverage by reference topic

These links index the [UpNote editor guide](https://help.getupnote.com/write-and-edit) and its subtopics. The [shortcut list](https://help.getupnote.com/resources/keyboard-shortcuts) supplements the installed menus. A tested case covers the stated action only. Inspection means a code or UI review. An automated key event in a web view bypasses the host's shortcut routing.

| Reference area | Evidence and limitations |
| --- | --- |
| [write & edit](https://help.getupnote.com/write-and-edit) | Used temporary notes and both toolbar layouts. Desktop and touch layouts have different menus. |
| [Format your text](https://help.getupnote.com/write-and-edit/format-your-text) | Tested headings 1–6, paragraph conversion, color and highlight persistence, inline styles and alignment. Native menu dispatch is a separate check. |
| [Write with Markdown](https://help.getupnote.com/write-and-edit/format-your-text/write-with-markdown) | Probed typed prefixes and paired markers. Tested ordinary bullets, code fences, inline formatting, dividers and arrow replacements. Markdown clipboard fallback has a denial test. |
| [Editor typography](https://help.getupnote.com/write-and-edit/format-your-text/editor-typography) | Checked font selection, font size and applying style to selected text. Font availability varies by host. |
| [Line length](https://help.getupnote.com/write-and-edit/format-your-text/line-length) | Inspected line width, margins, spacing and extra writing space. Theme and orientation combinations need visual checks. |
| [Page break](https://help.getupnote.com/write-and-edit/format-your-text/page-break) | Tested insertion and serialization. Physical printers were outside the test. |
| [Text direction](https://help.getupnote.com/write-and-edit/format-your-text/text-direction) | Inspected RTL and LTR controls. Mixed bidirectional input and system keyboards need manual checks. |
| [Add content to your notes](https://help.getupnote.com/write-and-edit/add-content-to-your-notes) | Checked insert commands and safe fallbacks. The mobile pickers are native. |
| [Images](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/images) | Probed resize presets. Tested resizing, crop and rotation, marking up a placement, undo, removal and preservation of the original. The in-app pen differs from system Markup. |
| [Attachments](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/attachments) | Used generated image, text and PDF attachments. Tested adjacent typing, drag, display options and undo. Cloud provider pickers were not exercised. |
| [Link to internal files and folders](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/link-to-internal-files-and-folders) | Desktop uses the local link command. Device-local paths are not portable across devices. |
| [Embed videos](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/embed-videos) | Checked allowed YouTube, Vimeo and Dailymotion player URL forms and rejection of unrelated domains. Playback uses an isolated player on explicit request. External streaming untested. |
| [Preview PDF files](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/preview-pdf-files) | Opened a two-page fixture and checked presentation and navigation. No private PDF was used. |
| [Scan documents](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/scan-documents) | Inspected phone scan actions. Physical camera and scanner capture unverified. |
| [Drawing & handwriting](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/drawing-and-handwriting) | Phone capture uses the existing native or canvas drawing path. Desktop creates a PNG from a blank canvas. Pencil pressure, handwriting recognition and native tool equivalence unverified. |
| [Checklists](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/checklists) | Exercised Return, empty rows, toggles, deletion, selection, reopening and ordering. See simulator results below. |
| [Lists](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/lists) | Tested conversion, indentation, moving items, removing markers, continuing numbering across a gap and restarting at 1. |
| [Links](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/links) | Tested pasted and typed URLs, balanced punctuation, editing, removal, undo and redo. |
| [Date and Time](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/date-and-time) | Inspected date and time choices, tested local template expansion. Locale and time zone combinations remain open. |
| [Tables](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/tables) | Probed direct dimensions, cell Return and Tab, and rectangular deletion. Exercised merged cells, multi-row and multi-column operations, styling, sizing, history and serialization. |
| [Collapsible section](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/collapsible-section) | Probed title positions, body Return and text selection. Tested insertion above the title, split, protected boundary, outside caret, multiple lines, color and ungroup. |
| [Quotes](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/quotes) | Checked quote insertion, color, context controls and clipboard denial. Rich cross-app clipboard round trips need manual checks. |
| [Code blocks](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/code-blocks) | Tested language selection, syntax display, Tab stops, literal paste, blank lines, exit, undo and persistence. |
| [LaTeX formulas](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/latex-formulas) | Exercised formula entry and local rendering. No exhaustive TeX package comparison. |
| [Slash menu](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/slash-menu) | Probed heading, date, time, table, color, list, quote and divider suggestions. Both layouts use the same command inventory. |
| [Search in a note](https://help.getupnote.com/write-and-edit/search-in-a-note) | Tested search, replacement, undo and clearing the query on note change. Native hardware routing tracked separately. |
| [Links between notes](https://help.getupnote.com/write-and-edit/links-between-notes) | Inspected note choices, heading links and back references. Cross-account permissions were not exercised. |
| [Typewriter mode](https://help.getupnote.com/write-and-edit/typewriter-mode) | Inspected centered writing mode. Exact behavior with a physical keyboard and floating iPad keyboard remains unverified. |
| [Templates](https://help.getupnote.com/write-and-edit/templates) | Checked insertion and date/time expansion. For attachments or internal references use New from Template to preserve access checks. |
| [Info Panel](https://help.getupnote.com/write-and-edit/info-panel) | Inspected the information surface. The clients present it differently. |
| [Word count](https://help.getupnote.com/write-and-edit/info-panel/word-count) | Checked the existing inspector and counts. Language-specific segmentation remains unverified. |
| [Table of contents](https://help.getupnote.com/write-and-edit/info-panel/table-of-contents) | Checked heading navigation and heading-link actions. Deep links to another device were not exercised. |

The second reference session also exercised a 3-by-3 table with letters A through I. Dragging from A to E and pressing Backspace cleared A, B, D and E while preserving the table. Selecting several paragraphs before creating a section placed the selection in the body and left the new title empty. The signed-out profile was closed and removed.

## Verification record

- The final local Mac bundle passed signature verification and the smoke suite. Its two editor layouts passed **549 assertions** in the behavior suite, plus separate table, section, history, task, attachment and link tests. The detached window test in `tests/settings-browser.js` passed for pasting fresh Markdown and applying an H3 through the menu.
- The Android APK built locally, including the current phone writer and its assets. All **72** Android model and backup tests passed. The first Android WebView drawing test failed a combined assertion. After splitting it into separate PNG and persisted-reference checks, both passed on retry. The original failure was not reproducible.
- iPhone simulator tests use a disposable library. An initial run lost keyboard focus when creating a task after typing a title. After covering the title-to-body transition in the touch handler, the simulator passed typing two tasks, deleting an empty third row, returning to ordinary text, quitting and reopening, and toggling tasks. More with selected text and Find with the on-screen close controls passed.
- The final Android 15 WebView pass exercised all eight suites and passed **547 behavior assertions**. Two Option-key tests run on non-Android engines only. After the emulator's Activity service failed to start on resume, restarting the disposable emulator without a wipe restored the service. The final run exited successfully and the emulator was paused again.
- The full project regression script passed, including the WebKit writer checks, Joplin checks on disposable data, model recovery, portable exports and native menu tests. No test used a live sync account or real note library.
- The final iPhone 17 simulator build passed **40 of 40** packaged tests. This included the first-responder Escape command, direct text insertion, accessibility dismissal, section selection and the shared attachment suite. The earlier whole UI run covered 17 flows with one failure in the hardware shortcut flow. The targeted runs above followed changes to the editor.
- **Open issue** — Escape did not dismiss Find in two earlier keyboard UI runs. Subsequent hardware runs skipped when the simulator reported no connected keyboard. Two temporary diagnostic variants also failed when sending the key to the application or sending ASCII Escape to the field. The event trace detected typing and deletion but no Escape press or close action. The temporary instrumentation and diagnostic variants were removed. The existing hardware UI test remains in place. The last targeted Xcode command returned failure because of the ASCII input diagnostic. A passing direct handler test cannot establish that the physical key reaches it.
- To reproduce with a paired keyboard, open a disposable note, type a few words and press Command-F. Search for a word, move to the next match, type a suffix that produces no match, delete it and press Escape while the search field has focus. Check that the field disappears. Then enable Focus mode, return to the body and press Escape. Check that navigation returns. Also verify that cancelling an active composition leaves the search UI available.
