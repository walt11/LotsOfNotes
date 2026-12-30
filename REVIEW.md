# LotsOfNotes review ledger

Active applications only. The separate Rust worktree is preserved. The inventory covers tracked files including assets, tests and third-party code. A file check describes only the named operation. Passing it does not verify every behavior in the file.

## Verification snapshot, 2026-12-30

The inventory covers 420 tracked files at 193cbed plus six new test files. It includes upstream assets, test fixtures and tooling. The working tree also contains local review documents outside the application sources. This review is incomplete.

- The final `sh scripts/run-tests.sh` passed, including 83 Android checks. The synthetic Swift, WebKit, desktop and performance probes in `python3 tests/review/run.py` also passed.
- Mac packaging, bundle verification and smoke tests passed. Settings reconstructed 39 choices from saved values. Local updater simulations passed. No app was released.
- iPhone 17 simulator results combine the original run and targeted retries. 41 editor and 17 UI tests passed. The font picker and docked keyboard scenarios passed on retry. Hardware Escape in Find failed once and then skipped twice.
- Android local APK verification and all four native emulator checks passed. WebView passed 582 editor assertions and 165 setting choices. It created nested notebooks, rendered pins and Quick Access, searched by accent and tag, then loaded a fresh Library from in-memory records.
- Of 314 applicable workflow and platform combinations, 234 have a passing scenario, 21 have inspection evidence, 58 are unreviewed and one is blocked. The separate control index lists 989 candidate locations and tracks narrower checks. It does not enumerate every dynamic menu or gesture.
- 182 file rows still need a logic review. A parser pass or a build alone leaves those rows open. The UpNote comparison uses the existing editor behavior baseline. A fresh side-by-side comparison of all applications remains open.

## Check descriptions

See [the control index](REVIEW-CONTROLS.md) for individual locations. The workflow status covers the scenario in the evidence column. A test of the model or editor does not establish device UI parity. Source files with only a mechanical check stay **unreviewed** for logic. Asset and metadata checks are marked **inspected** for the operation listed. No file is marked fully reviewed on the strength of a parser, compiler or test suite. The inventory covers the original 420 tracked files plus new tests.

- **M** runs the signed local Mac bundle against disposable profiles with `tests/mac_smoke.py`.
- **W** runs the shared editor in desktop WebKit with `ios/Tests/EditorWebKitChecks.js`. Both toolbar layouts are exercised. **S** runs `tests/settings-browser.js`.
- **I** runs the iPhone 17 simulator tests in `LotsEditorTests` and `LotsOfNotesUITests` with independent stores.
- **L** runs isolated model and protocol checks in `scripts/run-tests.sh`, including simulated server responses.
- **A** runs Android model, search, navigation and backup tests with Node. **V** runs the shared editor on the Android emulator in WebView Shell.
- **P** verifies the local Mac bundle and Android APK. No distribution or personal-device installation is included.

## Traced behavior

| Scenario | Input and visible result | Storage and reopen evidence |
|---|---|---|
| Mac writing family | The local helper enumerates Core Text families. The main window updates the open Settings panel when the catalog arrives. A detached writer receives the list when opened. | The settings test reconstructs the panel from its saved preferences. The Mac smoke test changes the selected font, exercises undo and redo, types more and saves. The 180-family WebKit probe checks names through HTML serialization. Individual glyph rendering remains open. |
| iPhone writing family | The SwiftUI list searches UIFont families and updates a sample. The selected item stays near the top with the presets. | AppStorage uses editorFontStyle. LibraryFlowUITests selects Courier New, returns to Settings, reopens the picker, checks the selection and switches back to System. A cold device launch with a newly installed font remains open. |
| Android writing family | The local bridge reads named system families and aliases. The picker updates the writing sample. | The native emulator check validates names. WebView independently runs packaged scripts with in-memory preferences, closes Settings and checks the reconstructed picker. Device-specific font rendering remains open. |
| Selected text | Opening Font scans intersecting text runs, ignores non-editable content and shows the computed family or Mixed. | A size-only change keeps inherited and mixed families. VisualWriter covers inherited, quoted, imported and non-Latin families. The sanitizer retains supported family names. |
| Date edited | The list and Today use the user edit time with a fallback to the item update. | Mac and Android comparator fixtures simulate a metadata-only sync. LibraryCatalogChecks exercises SQLite reopening on iOS. Mac save guards and Android widget receipts retain the item version. |
| Android widget tasks | Each visible checkbox maps to an original input or a synthesized list marker. Drafts are excluded. | The widget fixture renders the updated HTML, checks the exact Markdown and preserves code examples. A launcher tap through a real widget remains open. |
| Android navigation | A pending save may finish after another Back, lock or destination change. Compose checks the destination again. | The harness holds a promise open and counts writes. Cancellation saves nothing. A rapid double tap saves one note. Physical touch timing remains open. |
| Android scan | The picker can return after Close. A stale response cannot replace the current sheet. | The fixture verifies both image IDs go to discardScan and no replacement sheet opens. Native camera capture and file removal remain open. |
| Mac update | Settings offers retry after an initial error and ignores stale replies. | The settings fixture reverses response order. Two local update fixtures exercise restart, progress, detached editor shutdown and relaunch. |
| Backup and sync | Desktop backup setup can dismiss while working. Model checks cover delayed uploads, conflicts, revoked access and missing files. | Local fixtures reopen stores, validate backups, restore into isolated libraries and simulate interruptions. Live accounts are excluded. |

A file marked **tested** means that the named script or fixture ran successfully. This status does not certify all branches in the file.

The initial hardware Escape interaction failed while Find was open. The native key-routing tests passed. Later simulator runs could not detect a hardware keyboard. Hardware Escape remains unresolved.

## Workflow inventory

Each entry needs input, visible result, saved state and reopen checks where applicable. Check failures, cancellation, privacy and keyboard or touch behavior separately. Compare editor behavior against UPNOTE-EDITOR.md, keeping the protected section title. A dash indicates a platform-specific workflow.

| Workflow | Mac | iOS | Android | Evidence |
|---|---|---|---|---|
| Library · First launch and migration | unreviewed | unreviewed | unreviewed |  |
| Library · Create note and default Inbox | tested | tested | tested | M · disposable Mac profile · I · create and reopen a starred note · A · personal Inbox ordering against manual ranks · A · rapid taps and navigation away while resolving Inbox |
| Library · Create nest and rename notebook | tested | tested | tested | M · retention, offline retry and notebook creation · A · nested placement, tags, cover and star replicated to a second memory client · I · CreateNotebookAndMoveNote, creation only · V · saved nested note with tag, pin and star, rendered lists and search, new Library from serialized records |
| Library · Reparent notebook and undo | inspected | unreviewed | unreviewed | L · competing notebook mutations |
| Library · Delete notebook and recover | tested | tested | unreviewed | L · desktop fixtures and disposable profiles · I · DeleteAndRestoreNotebook |
| Library · Expand and collapse tree | tested | tested | unreviewed | L · desktop-library-browser.js disclosure state and pin indicator · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery |
| Library · Quick Access | tested | tested | tested | M · disposable Mac profile · A · nested placement, tags, cover and star replicated to a second memory client · V · saved nested note with tag, pin and star, rendered lists and search, new Library from serialized records · I · WriteStarAndReopenNote |
| Library · Pin and unpin | tested | tested | tested | L · desktop-library-browser.js disclosure state and pin indicator · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · pinIcon and pinned rank comparator · V · saved nested note with tag, pin and star, rendered lists and search, new Library from serialized records |
| Library · Subnotebook drilldown and back | tested | tested | unreviewed | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · I · NestedNotebookList |
| Library · Sort notes by edited date | tested | tested | tested | L, A · user edit order after metadata changes and iOS catalog reopen |
| Library · Manual ordering | tested | tested | tested | M · disposable Mac profile · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · A · personal Inbox ordering against manual ranks |
| Library · Covers and notebook icons | tested | tested | tested | I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return · M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · A · nested placement, tags, cover and star replicated to a second memory client |
| Library · Spaces and switching | tested | tested | inspected | L · desktop fixtures and disposable profiles · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · space filters and placement metadata |
| Library · Tag index and removed tags | unreviewed | unreviewed | tested | A · isolated model · A · link updates and removed tags |
| Library · Tags and rename | tested | tested | tested | M · disposable Mac profile · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · A · nested placement, tags, cover and star replicated to a second memory client · V · saved nested note with tag, pin and star, rendered lists and search, new Library from serialized records |
| Library · Search and clear | tested | tested | tested | M · disposable Mac profile · A · filter matching, case and accents · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · L · keyboard navigation across 172 notes · A · unavailable and malformed saved scope · V · saved nested note with tag, pin and star, rendered lists and search, new Library from serialized records |
| Library · Saved and smart searches | tested | tested | tested | A · filter matching, case and accents · M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery |
| Library · Backlinks and internal links | tested | tested | unreviewed | L · desktop fixtures and disposable profiles · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery |
| Library · Multi-select and batch edit | tested | tested | inspected | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · L · LibraryBatchChecks · batch selection and stale reference check |
| Library · Duplicates and merge | tested | unreviewed | tested | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · A · plaintext refusal, Trash guards, linked-file merge and cleanup eligibility |
| Library · Move and copy | tested | tested | unreviewed | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · I · CreateNotebookAndMoveNote |
| Library · Trash and restore | tested | tested | tested | L · desktop fixtures and disposable profiles · A · plaintext refusal, Trash guards, linked-file merge and cleanup eligibility · I · UndoPersonalNoteTrash |
| Library · History and restore | tested | tested | tested | L · local fixtures · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · A · interrupted save journal and undo recovery |
| Library · Templates | tested | tested | inspected | L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · M · template slash command · destination selection and linked template restrictions |
| Library · Daily note | unreviewed | unreviewed | unreviewed |  |
| Library · Task filters | unreviewed | tested | tested | L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery · V · pending tasks with imported markers and literals |
| Library · Reminders | unreviewed | unreviewed | unreviewed |  |
| Library · Note details and word count | tested | inspected | unreviewed | inspector.wordCount and details display · PhoneWriter to MobileWriter and NoteEditorView · L · inspector statistics |
| Editor · Title and first paragraph | unreviewed | tested | unreviewed | I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return |
| Editor · Visual editing and autosave | tested | tested | tested | M · disposable Mac profile · I · packaged editor and widget logic · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter |
| Editor · Markdown source and drafts | tested | tested | tested | I · packaged editor and widget logic · L, A · Markdown and interrupted draft recovery |
| Editor · Undo and redo | tested | tested | tested | M, I, W · editor checks · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter |
| Editor · Selection and clipboard | unreviewed | tested | unreviewed | I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return |
| Editor · Text emphasis and reset | tested | tested | tested | M, W, V · shared editor behavior cases |
| Editor · Color and highlighting | tested | tested | tested | M, W, V · editor-behavior-browser.js markers and commands |
| Editor · Font selection | tested | tested | tested | M, S, W · selection, change, reset and reopen checks · I · packaged editor and widget logic · V · VisualWriter |
| Editor · Font size | tested | tested | tested | M, S, W · selection, change, reset and reopen checks · I · packaged editor and widget logic · V · VisualWriter |
| Editor · Headings | tested | tested | tested | M, W, V · shared editor behavior cases |
| Editor · Inline markers | tested | tested | tested | M, W, V · shared editor behavior cases |
| Editor · Slash commands | tested | tested | tested | M, W, V · editor-behavior-browser.js markers and commands |
| Editor · Keyboard shortcuts | tested | blocked | tested | M, V · editor shortcuts with synthesized keys · I · HardwareKeyboardFindAndEscape |
| Editor · Tab and indentation | tested | tested | tested | M · disposable Mac profile · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter · I · TableEditingInPackagedWebKit |
| Editor · Bullets and numbering | tested | tested | tested | M, I, W · editor checks · M, W, V · shared editor behavior cases |
| Editor · Checklists | tested | tested | tested | M, I, W · editor checks · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter |
| Editor · Collapsible title and body | tested | tested | tested | M, I, W · editor checks · M, W, V · shared editor behavior cases |
| Editor · Multi-line selection | tested | tested | unreviewed | M, I, W · editor checks |
| Editor · Quotes | tested | tested | tested | M, W, V · shared editor behavior cases |
| Editor · Code blocks and syntax | tested | unreviewed | tested | M · disposable Mac profile · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter |
| Editor · Dividers | tested | tested | tested | M, W, V · shared editor behavior cases |
| Editor · Links and automatic detection | tested | unreviewed | tested | M · disposable Mac profile · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter |
| Editor · TeX | tested | tested | tested | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · M, W, V · editor-behavior-browser.js markers and commands |
| Editor · Table insertion and traversal | tested | tested | tested | M, I, W · editor checks · V · table size slash command and tab traversal |
| Editor · Table resize and structure | tested | tested | tested | M · disposable Mac profile · M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter · I · TableEditingInPackagedWebKit · I · table editing |
| Editor · Cell color and merge | tested | tested | tested | M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter · I · TableEditingInPackagedWebKit |
| Editor · Find and replace | tested | tested | tested | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · V · editor-behavior-browser.js replace and undo · I · FindAndExitFocusWithKeyboard |
| Editor · Outline | tested | inspected | unreviewed | M · disposable Mac profile · PhoneWriter to MobileWriter and NoteEditorView |
| Editor · Read-only note | tested | unreviewed | tested | M, V · CodeBlockBrowser, LinkEditing, TableEditBrowser, EditorUndo, ChecklistReturnBrowser and VisualWriter |
| Editor · Caret above keyboard | — | tested | unreviewed | I · TappingLastLineRevealsCaretAboveKeyboard |
| Editor · Focus mode | tested | tested | unreviewed | I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return · M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees |
| Files · Attach and remove | tested | tested | inspected | M · disposable Mac profile · I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return · attachment destination after asynchronous compose |
| Files · Preview styles | tested | tested | unreviewed | M · disposable Mac profile · I · SmallPDFThumbnailFillsBoundsAndUnsupportedFilesStayTextOnly |
| Files · Drag and move | unreviewed | unreviewed | unreviewed |  |
| Files · Export originals | unreviewed | unreviewed | unreviewed |  |
| Files · Image crop rotation and revert | tested | tested | tested | M, I, W · editor checks · A · isolated model |
| Files · PDF and XPS pagination | tested | tested | unreviewed | M · disposable Mac profile · I · packaged editor and widget logic |
| Files · Audio video playback | tested | tested | unreviewed | M · disposable Mac profile · I · packaged editor and widget logic |
| Files · AMR and compact playback | tested | unreviewed | unreviewed | M · disposable Mac profile |
| Files · Recording | tested | tested | unreviewed | M · disposable Mac profile · I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return |
| Files · Offline cache and eviction | tested | tested | tested | L · store, capture and protocol fixtures · M · retention, offline retry and notebook creation · A · plaintext refusal, Trash guards, linked-file merge and cleanup eligibility |
| Files · Failed download and retry | tested | tested | tested | A · interrupted page and delta retry · L · interrupted reads, sign-out, reauthentication, paged download and expiration · M · retention, offline retry and notebook creation |
| Sync · Sign in and reconnect | unreviewed | tested | unreviewed | L · interrupted reads, sign-out, reauthentication, paged download and expiration |
| Sync · First sync and progress | tested | tested | tested | A · interrupted page and delta retry · L · interrupted reads, sign-out, reauthentication, paged download and expiration · M · first filesystem sync |
| Sync · Incremental sync | tested | tested | tested | M · disposable Mac profile · L · store, capture and protocol fixtures · A · isolated model |
| Sync · Two-way edits and deletions | tested | tested | tested | L · store, capture and protocol fixtures · A · isolated model · L · desktop fixtures and disposable profiles |
| Sync · Background and low power | tested | tested | tested | L · local fixtures · L · store, capture and protocol fixtures · A · isolated model · V · saved background option with mock schedule call |
| Sync · Conflicts and resolution | tested | tested | tested | L · store, capture and protocol fixtures · A · isolated model · L · desktop fixtures and disposable profiles |
| Sync · Shared notebook permissions | tested | tested | tested | L · store, capture and protocol fixtures · A · isolated model · L · desktop fixtures and disposable profiles |
| Sync · Invitations | tested | unreviewed | unreviewed | L · desktop fixtures and disposable profiles |
| Sync · Publishing and revoke | tested | tested | unreviewed | L · store, capture and protocol fixtures · L · desktop fixtures and disposable profiles |
| Sync · Encryption | tested | tested | tested | L · store, capture and protocol fixtures · L · resource verification and decryption after download · A · plaintext refusal, Trash guards, linked-file merge and cleanup eligibility |
| Sync · Sign out | unreviewed | tested | unreviewed | L · store, capture and protocol fixtures |
| Sync · Interrupted writes and recovery | tested | tested | tested | L · store, capture and protocol fixtures · A · isolated model · L · desktop fixtures and disposable profiles |
| Settings · Writing family | tested | tested | tested | M, S, W · selection, change, reset and reopen checks · V · Settings, preview and reopen via memory bridge · I · catalog · I · WritingFontSearchAndReopen |
| Settings · Size and spacing | tested | inspected | tested | M, S, W · selection, change, reset and reopen checks · V · 165 preference choices including all tree, brightness, theme, accent, size, spacing and width options. Width reset not exercised · MobileSettingsView preferences and labels |
| Settings · Width and reset | tested | inspected | tested | M, S, W · selection, change, reset and reopen checks · V · 165 preference choices including all tree, brightness, theme, accent, size, spacing and width options. Width reset not exercised · MobileSettingsView preferences and labels |
| Settings · Theme and brightness | tested | tested | tested | M · disposable Mac profile · V · 165 preference choices including all tree, brightness, theme, accent, size, spacing and width options. Width reset not exercised · I · WorkspaceThemes |
| Settings · Tree styles | tested | tested | tested | M · move, batch tags, merge preview, smart filters, formula insertion, formatted replace, focus width, 56 covers, parent navigation and five trees · V · 165 preference choices including all tree, brightness, theme, accent, size, spacing and width options. Width reset not exercised · I · WorkspaceThemes |
| Settings · Accent | tested | inspected | tested | S · every listed accent and reopened selection · V · 165 preference choices including all tree, brightness, theme, accent, size, spacing and width options. Width reset not exercised · MobileSettingsView preferences and labels |
| Settings · Locks and relock | tested | tested | tested | I · cover catalog, More with selection, locking, focus, insert menu, typing, audio reads and checklist return · L · desktop fixtures and disposable profiles · A · lock during pending navigation |
| Settings · Privacy policy | tested | tested | unreviewed | M · disposable Mac profile · I · packaged editor and widget logic |
| Transfer · Portable backup | tested | tested | tested | L · local fixtures · L · store, capture and protocol fixtures · A · Markdown selection and backup cipher |
| Transfer · Restore and verify | tested | tested | unreviewed | L · local fixtures · L · store, capture and protocol fixtures |
| Transfer · Export Markdown HTML PDF | tested | unreviewed | tested | A · Markdown selection and backup cipher · L · Markdown round trip, file export and lock checks |
| Transfer · Import files | tested | tested | unreviewed | L · local fixtures · L · staged imports and portable recovery |
| Mac · Automatic backup and schedule | tested | — | — | M · disposable Mac profile |
| Mac · Detached editor | tested | — | — | S · appearance and live changes |
| Mac · Zoom and scroll | tested | — | — | M · disposable Mac profile |
| Mac · UpNote migration | tested | — | — | L · local fixtures |
| Mac · Web clipper | tested | — | — | L · local fixtures |
| Mac · Updates and restart | tested | — | — | S · initial failure and stale reply, no live update · Mac local Sparkle test |
| Mac · Signing and packaging | tested | — | — | P · signed local Mac build · I · simulator build only |
| Mobile · Quick actions | — | inspected | inspected | CaptureQuickActions · registration and delivery · shortcuts.xml and link routing for compose, checklist, search, scan |
| Mobile · Share inbox | — | tested | inspected | L · store, capture and protocol fixtures · sharedIntent and saveCapture queue |
| Mobile · Photo camera capture | — | unreviewed | unreviewed |  |
| Mobile · Scan | — | inspected | tested | A · late picker result after cancellation · VisionKit denial, cancellation and PDF staging |
| Mobile · Drawing | — | inspected | inspected | drawing renderer and attachment handoff |
| Mobile · Widget note choice | — | tested | inspected | Android eligibility and preference checks · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery |
| Mobile · Widget checklist | — | tested | tested | I · packaged editor and widget logic · V · nested, imported and indented tasks |
| Mobile · Widget privacy | — | tested | inspected | I · packaged editor and widget logic · Android eligibility and preference checks |
| Mobile · App lifecycle | — | tested | tested | A · lock and concurrent back during flush · L · interrupted reads, sign-out, reauthentication, paged download and expiration · L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery |
| iOS · Safari extension | — | tested | — | L · store, capture and protocol fixtures |
| iOS · Siri shortcuts | — | unreviewed | — |  |
| iOS · App Group handoff | — | tested | — | L · CaptureInboxChecks, LibraryCatalogChecks and SQLite recovery |
| iOS · Signing and packaging | — | inspected | — | P · signed local Mac build · I · simulator build only |
| Android · Android shortcuts | — | — | inspected | shortcuts.xml and link routing for compose, checklist, search, scan |
| Android · Audio service | — | — | inspected | manifest registration · AudioService play, pause, resume and completion |
| Android · Job scheduling | — | — | tested | LibraryJob scheduling constraints and timeout · Emulator · retry callback survives another job ending |
| Android · APK packaging | — | — | tested | P · APK and assets |

## File inventory

| Path | Area | Status | Evidence |
|---|---|---|---|
| `.github/workflows/tests.yml` | project | inspected | Parsed YAML |
| `.gitignore` | project | inspected | Build and output ignore rules checked |
| `Build and Open.command` | Mac/tooling | unreviewed | Shell syntax |
| `LotsOfNotes-Release-Report-18-11.md` | project | inspected | Local Markdown link scan |
| `README.md` | project | inspected | Local Markdown link scan |
| `RELEASE-1.1.md` | project | inspected | Local Markdown link scan |
| `RELIABILITY.md` | project | inspected | Local Markdown link scan |
| `UPNOTE-EDITOR.md` | project | inspected | editor comparison baseline |
| `UPSTREAM.md` | project | inspected | Local Markdown link scan |
| `android/AndroidManifest.xml` | Android | inspected | service registrations |
| `android/PARITY.md` | Android | inspected | Local Markdown link scan |
| `android/README.md` | Android | inspected | Local Markdown link scan |
| `android/SYNC-REVIEW.md` | Android | inspected | Local Markdown link scan |
| `android/build.sh` | Android | tested | Executed locally · shared script inclusion |
| `android/res/drawable/logo.xml` | Android | inspected | Parsed XML |
| `android/res/drawable/notebook_background.xml` | Android | inspected | Parsed XML |
| `android/res/drawable/notebook_foreground.xml` | Android | inspected | Parsed XML |
| `android/res/drawable/notebook_monochrome.xml` | Android | inspected | Parsed XML |
| `android/res/drawable/widget_background.xml` | Android | inspected | Parsed XML |
| `android/res/layout/line.xml` | Android | inspected | Parsed XML |
| `android/res/layout/widget.xml` | Android | inspected | Parsed XML |
| `android/res/values/actions.xml` | Android | inspected | Parsed XML |
| `android/res/values/app.xml` | Android | inspected | Parsed XML |
| `android/res/xml/shortcuts.xml` | Android | inspected | Parsed XML |
| `android/res/xml/widget.xml` | Android | inspected | Parsed XML |
| `android/src/AudioService.java` | Android | inspected | playback, completion, loop scheduling and pause |
| `android/src/BackupCipher.java` | Android | unreviewed | APK Java compilation |
| `android/src/CaptureProvider.java` | Android | unreviewed | APK Java compilation |
| `android/src/DocumentScan.java` | Android | unreviewed | APK Java compilation |
| `android/src/LibraryDatabase.java` | Android | unreviewed | APK Java compilation |
| `android/src/LibraryJob.java` | Android | inspected | job start and overlap, timeout and teardown |
| `android/src/MainActivity.java` | Android | inspected | bridge replies and named font discovery |
| `android/src/NotesWidget.java` | Android | inspected | task acknowledgments |
| `android/src/Portable.java` | Android | unreviewed | APK Java compilation |
| `android/src/Server.java` | Android | unreviewed | APK Java compilation |
| `android/src/WidgetSettings.java` | Android | unreviewed | APK Java compilation |
| `android/tests/PhotoExportCheck.java` | Android | tested | Executed locally · emulator crop and bytes |
| `android/tests/RecoveryCheck.java` | Android | tested | Executed locally · emulator SQLite checks |
| `android/tests/backup-cipher.cjs` | Android | tested | Executed locally · Node syntax |
| `android/tests/bundle.py` | Android | unreviewed | Python AST |
| `android/tests/device.mjs` | Android | unreviewed | Node syntax |
| `android/tests/editor-webview.mjs` | Android | tested | Executed locally · packaged settings and isolated editor bridge |
| `android/tests/interop.cjs` | Android | unreviewed | Node syntax |
| `android/tests/model.cjs` | Android | tested | Executed locally · tag updates, portable selection and attachment references |
| `android/tests/photo-export.sh` | Android | unreviewed | Shell syntax |
| `android/tests/recovery.sh` | Android | unreviewed | Shell syntax |
| `android/web/background.js` | Android | inspected | retry and late edits |
| `android/web/bridge.js` | Android | unreviewed | Node syntax |
| `android/web/capture.js` | Android | inspected | scan source ownership, drawing, change of sheet, save and cancellation |
| `android/web/encryption.js` | Android | unreviewed | Node syntax |
| `android/web/mobile.css` | Android | unreviewed | Rule brace balance |
| `android/web/mobile.js` | Android | inspected | font settings, navigation after flush, search and tasks |
| `android/web/model.js` | Android | inspected | save, visibility and Inbox |
| `android/web/portable.js` | Android | inspected | selection validation and asynchronous resource collection |
| `android/web/sharing.js` | Android | unreviewed | Node syntax |
| `android/web/shell.html` | Android | unreviewed | HTML parsed, 8 unique IDs, 0 references |
| `android/web/widgets.js` | Android | inspected | task source mapping, draft exclusion, display labels |
| `app/account.css` | app | unreviewed | Rule brace balance |
| `app/account.js` | app | unreviewed | Node syntax |
| `app/adapter.js` | app | inspected | snapshot editing timestamp and version separation |
| `app/app.js` | app | inspected | font loading, Inbox and detached window |
| `app/attachments.css` | app | unreviewed | Rule brace balance |
| `app/attachments.js` | app | unreviewed | Node syntax |
| `app/clipper.js` | app | unreviewed | Node syntax |
| `app/code-syntax.js` | app | unreviewed | Node syntax |
| `app/conflict-compare.js` | app | unreviewed | Node syntax |
| `app/covers.css` | app | unreviewed | Rule brace balance |
| `app/covers/book-blush.webp` | app | inspected | Image dimensions |
| `app/covers/book-butter.webp` | app | inspected | Image dimensions |
| `app/covers/book-cherry.webp` | app | inspected | Image dimensions |
| `app/covers/book-cobalt.webp` | app | inspected | Image dimensions |
| `app/covers/book-emerald.webp` | app | inspected | Image dimensions |
| `app/covers/book-field.webp` | app | inspected | Image dimensions |
| `app/covers/book-gold.webp` | app | inspected | Image dimensions |
| `app/covers/book-graphite.webp` | app | inspected | Image dimensions |
| `app/covers/book-grid.webp` | app | inspected | Image dimensions |
| `app/covers/book-ice.webp` | app | inspected | Image dimensions |
| `app/covers/book-iris.webp` | app | inspected | Image dimensions |
| `app/covers/book-lagoon.webp` | app | inspected | Image dimensions |
| `app/covers/book-leather.webp` | app | inspected | Image dimensions |
| `app/covers/book-lilac.webp` | app | inspected | Image dimensions |
| `app/covers/book-linen.webp` | app | inspected | Image dimensions |
| `app/covers/book-marble.webp` | app | inspected | Image dimensions |
| `app/covers/book-mint.webp` | app | inspected | Image dimensions |
| `app/covers/book-navy.webp` | app | inspected | Image dimensions |
| `app/covers/book-orange.webp` | app | inspected | Image dimensions |
| `app/covers/book-peach.webp` | app | inspected | Image dimensions |
| `app/covers/book-ruby.webp` | app | inspected | Image dimensions |
| `app/covers/book-seafoam.webp` | app | inspected | Image dimensions |
| `app/covers/book-silver.webp` | app | inspected | Image dimensions |
| `app/covers/book-spiral.webp` | app | inspected | Image dimensions |
| `app/covers/folder-archive.webp` | app | inspected | Image dimensions |
| `app/covers/folder-blush.webp` | app | inspected | Image dimensions |
| `app/covers/folder-butter.webp` | app | inspected | Image dimensions |
| `app/covers/folder-canvas.webp` | app | inspected | Image dimensions |
| `app/covers/folder-cobalt.webp` | app | inspected | Image dimensions |
| `app/covers/folder-coral.webp` | app | inspected | Image dimensions |
| `app/covers/folder-emerald.webp` | app | inspected | Image dimensions |
| `app/covers/folder-gold.webp` | app | inspected | Image dimensions |
| `app/covers/folder-graphite.webp` | app | inspected | Image dimensions |
| `app/covers/folder-ice.webp` | app | inspected | Image dimensions |
| `app/covers/folder-iris.webp` | app | inspected | Image dimensions |
| `app/covers/folder-lagoon.webp` | app | inspected | Image dimensions |
| `app/covers/folder-lilac.webp` | app | inspected | Image dimensions |
| `app/covers/folder-manila.webp` | app | inspected | Image dimensions |
| `app/covers/folder-mint.webp` | app | inspected | Image dimensions |
| `app/covers/folder-orange.webp` | app | inspected | Image dimensions |
| `app/covers/folder-peach.webp` | app | inspected | Image dimensions |
| `app/covers/folder-plum.webp` | app | inspected | Image dimensions |
| `app/covers/folder-projects.webp` | app | inspected | Image dimensions |
| `app/covers/folder-ruby.webp` | app | inspected | Image dimensions |
| `app/covers/folder-sage.webp` | app | inspected | Image dimensions |
| `app/covers/folder-seafoam.webp` | app | inspected | Image dimensions |
| `app/covers/folder-silver.webp` | app | inspected | Image dimensions |
| `app/covers/folder-sky.webp` | app | inspected | Image dimensions |
| `app/detached-preload.js` | app | unreviewed | Node syntax |
| `app/detached.html` | app | unreviewed | HTML parsed, 1 unique IDs, 16 references |
| `app/detached.js` | app | inspected | writing preferences and catalog |
| `app/editor.css` | app | unreviewed | Rule brace balance |
| `app/editor.js` | app | inspected | font dialog, selection, sanitization, imported tasks |
| `app/export.css` | app | unreviewed | Rule brace balance |
| `app/export.js` | app | unreviewed | Node syntax |
| `app/find-replace.css` | app | unreviewed | Rule brace balance |
| `app/find-replace.js` | app | unreviewed | Node syntax |
| `app/formula.js` | app | unreviewed | Node syntax |
| `app/history.css` | app | unreviewed | Rule brace balance |
| `app/history.js` | app | unreviewed | Node syntax |
| `app/icons/attach.png` | app | inspected | Image dimensions |
| `app/icons/back.png` | app | inspected | Image dimensions |
| `app/icons/book.png` | app | inspected | Image dimensions |
| `app/icons/books.png` | app | inspected | Image dimensions |
| `app/icons/check.png` | app | inspected | Image dimensions |
| `app/icons/chevron.png` | app | inspected | Image dimensions |
| `app/icons/clock.png` | app | inspected | Image dimensions |
| `app/icons/close.png` | app | inspected | Image dimensions |
| `app/icons/cloud.png` | app | inspected | Image dimensions |
| `app/icons/compose.png` | app | inspected | Image dimensions |
| `app/icons/copy.png` | app | inspected | Image dimensions |
| `app/icons/down.png` | app | inspected | Image dimensions |
| `app/icons/envelope.png` | app | inspected | Image dimensions |
| `app/icons/export.png` | app | inspected | Image dimensions |
| `app/icons/focus.png` | app | inspected | Image dimensions |
| `app/icons/globe.png` | app | inspected | Image dimensions |
| `app/icons/info.png` | app | inspected | Image dimensions |
| `app/icons/leaf.png` | app | inspected | Image dimensions |
| `app/icons/link.png` | app | inspected | Image dimensions |
| `app/icons/list.png` | app | inspected | Image dimensions |
| `app/icons/lock.png` | app | inspected | Image dimensions |
| `app/icons/more.png` | app | inspected | Image dimensions |
| `app/icons/move.png` | app | inspected | Image dimensions |
| `app/icons/new-book.png` | app | inspected | Image dimensions |
| `app/icons/new-note.png` | app | inspected | Image dimensions |
| `app/icons/notes.png` | app | inspected | Image dimensions |
| `app/icons/people.png` | app | inspected | Image dimensions |
| `app/icons/pin.png` | app | inspected | Image dimensions |
| `app/icons/pinned.png` | app | inspected | Image dimensions |
| `app/icons/print.png` | app | inspected | Image dimensions |
| `app/icons/restore.png` | app | inspected | Image dimensions |
| `app/icons/search.png` | app | inspected | Image dimensions |
| `app/icons/settings.png` | app | inspected | Image dimensions |
| `app/icons/shared.png` | app | inspected | Image dimensions |
| `app/icons/sidebar.png` | app | inspected | Image dimensions |
| `app/icons/sort.png` | app | inspected | Image dimensions |
| `app/icons/star.png` | app | inspected | Image dimensions |
| `app/icons/starred.png` | app | inspected | Image dimensions |
| `app/icons/sync.png` | app | inspected | Image dimensions |
| `app/icons/tags.png` | app | inspected | Image dimensions |
| `app/icons/tasks.png` | app | inspected | Image dimensions |
| `app/icons/text.png` | app | inspected | Image dimensions |
| `app/icons/trash.png` | app | inspected | Image dimensions |
| `app/icons/unfocus.png` | app | inspected | Image dimensions |
| `app/icons/warning.png` | app | inspected | Image dimensions |
| `app/icons/window.png` | app | inspected | Image dimensions |
| `app/import-upnote.js` | app | unreviewed | Node syntax |
| `app/inspector.css` | app | unreviewed | Rule brace balance |
| `app/inspector.js` | app | inspected | word count display |
| `app/library-state.js` | app | inspected | save acknowledgement and version check |
| `app/markdown.js` | app | unreviewed | Node syntax |
| `app/media.js` | app | unreviewed | Node syntax |
| `app/note-tools.css` | app | unreviewed | Rule brace balance |
| `app/note-tools.js` | app | unreviewed | Node syntax |
| `app/notebook-covers.js` | app | unreviewed | Node syntax |
| `app/organization.css` | app | unreviewed | Rule brace balance |
| `app/organization.js` | app | unreviewed | Node syntax |
| `app/popovers.js` | app | unreviewed | Node syntax |
| `app/portable-format.js` | app | unreviewed | Node syntax |
| `app/portable.js` | app | unreviewed | Node syntax |
| `app/privacy-policy.txt` | app | inspected | Privacy page and bundle comparison |
| `app/privacy.css` | app | unreviewed | Rule brace balance |
| `app/privacy.js` | app | unreviewed | Node syntax |
| `app/publish.js` | app | unreviewed | Node syntax |
| `app/saved-searches.js` | app | inspected | filter parsing and matching |
| `app/style.css` | app | unreviewed | Rule brace balance |
| `app/symbols.css` | app | unreviewed | Rule brace balance |
| `app/table-editor.css` | app | unreviewed | Rule brace balance |
| `app/table-editor.js` | app | unreviewed | Node syntax |
| `app/templates.js` | app | unreviewed | Node syntax |
| `app/tutorial.js` | app | unreviewed | Node syntax |
| `app/vendor/amr-LICENSE.txt` | app | inspected | Nonempty bundled notice |
| `app/vendor/amr-core.min.js` | app | unreviewed | Node syntax |
| `app/vendor/highlight-LICENSE.txt` | app | inspected | Nonempty bundled notice |
| `app/vendor/highlight.min.js` | app | unreviewed | Node syntax |
| `app/writing-settings.css` | app | unreviewed | Rule brace balance |
| `app/writing-settings.js` | app | inspected | font normalization, picker, update request order |
| `app/xps.js` | app | unreviewed | Node syntax |
| `assets/CoverColors.png` | project | inspected | Image dimensions |
| `assets/Logo.png` | project | inspected | Image dimensions |
| `docs/.nojekyll` | project | inspected | Pages marker present |
| `docs/privacy/index.html` | project | unreviewed | HTML parsed, 13 unique IDs, 0 references |
| `extensions/build.cjs` | Mac/tooling | unreviewed | Node syntax |
| `extensions/package.sh` | Mac/tooling | unreviewed | Shell syntax |
| `ios/Configuration/App-Info.plist` | iOS | inspected | Property list validation |
| `ios/Configuration/Local.entitlements` | iOS | inspected | Property list validation |
| `ios/Configuration/Signing.xcconfig` | iOS | inspected | Xcode simulator build configuration |
| `ios/EditorTests/AttachmentWritingTests.swift` | iOS | inspected | family catalog checks |
| `ios/EditorTests/MarkdownSourceTests.swift` | iOS | unreviewed | Swift parse |
| `ios/FEATURES.md` | iOS | inspected | Local Markdown link scan |
| `ios/LotsOfNotes.xcodeproj/project.pbxproj` | iOS | inspected | Property list validation |
| `ios/LotsOfNotes.xcodeproj/project.xcworkspace/contents.xcworkspacedata` | iOS | inspected | Parsed XML |
| `ios/LotsOfNotes.xcodeproj/xcshareddata/xcschemes/LotsOfNotes.xcscheme` | iOS | inspected | Parsed XML |
| `ios/LotsOfNotes/App/LotsOfNotesApp.swift` | iOS | inspected | widget task validation |
| `ios/LotsOfNotes/App/MobilePrivacy.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/App/MobileSettingsView.swift` | iOS | inspected | font settings, preview and reset |
| `ios/LotsOfNotes/App/WidgetPrivacySettings.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Assets.xcassets/AccentColor.colorset/Contents.json` | iOS | inspected | Parsed JSON |
| `ios/LotsOfNotes/Assets.xcassets/AppIcon.appiconset/Contents.json` | iOS | inspected | Parsed JSON |
| `ios/LotsOfNotes/Assets.xcassets/AppIcon.appiconset/Icon.png` | iOS | inspected | Image dimensions |
| `ios/LotsOfNotes/Assets.xcassets/Contents.json` | iOS | inspected | Parsed JSON |
| `ios/LotsOfNotes/Editor/AttachmentThumbnail.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Editor/MarkdownDraft.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Editor/MobileWriter.swift` | iOS | inspected | initial web preferences and reload |
| `ios/LotsOfNotes/Editor/NoteEditor.html` | iOS | unreviewed | HTML parsed, 1 unique IDs, 21 references |
| `ios/LotsOfNotes/Editor/NoteEditorView.swift` | iOS | inspected | Find field focus and key routing |
| `ios/LotsOfNotes/Editor/NotePhotoPicker.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Editor/PhoneWriter.css` | iOS, Android | unreviewed | Rule brace balance |
| `ios/LotsOfNotes/Editor/PhoneWriter.js` | iOS, Android | inspected | writing preferences and native bridge |
| `ios/LotsOfNotes/Editor/Vendor/Editor-Licenses.txt` | iOS, Android | inspected | Nonempty bundled notice |
| `ios/LotsOfNotes/Editor/Vendor/katex.min.js` | iOS, Android | unreviewed | Node syntax |
| `ios/LotsOfNotes/Editor/Vendor/marked.min.js` | iOS, Android | unreviewed | Node syntax |
| `ios/LotsOfNotes/Encryption/JoplinE2EE.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/CaptureQuickActions.swift` | iOS | inspected | shortcut registration and warm and cold scene delivery |
| `ios/LotsOfNotes/Integrations/CaptureRoute.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/CollectionArchive.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/CollectionExporter.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/DeviceCapture.swift` | iOS | inspected | scanner errors, cancellation, drawing renderer and staging |
| `ios/LotsOfNotes/Integrations/NoteFileExporter.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/PortableImportView.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/PortableNotes.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/SharedCaptureInbox.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/StoreCaptureImport.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Integrations/WidgetNotes.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/ConflictComparison.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryBatch.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryDatabase.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryEditing.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryOrganization.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryResources.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryStore.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibrarySync.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Model/LibraryTypes.swift` | iOS | inspected | editedAt fallback |
| `ios/LotsOfNotes/PrivacyInfo.xcprivacy` | iOS | inspected | Property list validation |
| `ios/LotsOfNotes/Sync/JoplinItem.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Sync/JoplinServer.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Sync/JoplinSharing.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/Sync/JoplinSync.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/UI/LibraryActions.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/UI/LibraryBatchView.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/UI/LibraryCatalog.swift` | iOS | inspected | filter matching and Inbox |
| `ios/LotsOfNotes/UI/LibraryPanels.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/UI/LibrarySheets.swift` | iOS | unreviewed | Swift parse |
| `ios/LotsOfNotes/UI/LibraryView.swift` | iOS | inspected | new note destination |
| `ios/LotsOfNotes/UI/MobileBookCover.swift` | iOS | unreviewed | Swift parse |
| `ios/README.md` | iOS | inspected | Local Markdown link scan |
| `ios/ShareExtension/Info.plist` | iOS | inspected | Property list validation |
| `ios/ShareExtension/PrivacyInfo.xcprivacy` | iOS | inspected | Property list validation |
| `ios/ShareExtension/SafariCapture.js` | iOS | unreviewed | Node syntax |
| `ios/ShareExtension/ShareViewController.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/CaptureInboxChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/CaptureStoreChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/CollectionArchiveChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/CollectionRenderChecks.js` | iOS | unreviewed | Node syntax |
| `ios/Tests/E2EEChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/E2EEInterop.cjs` | iOS | unreviewed | Node syntax |
| `ios/Tests/EditorWebKitChecks.js` | iOS | tested | Executed locally · Node syntax |
| `ios/Tests/Fixtures/joplin-native-e2ee.json` | iOS | inspected | Parsed JSON |
| `ios/Tests/JoplinProtocolChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/LibraryBatchChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/LibraryCatalogChecks.swift` | iOS | inspected | edited ordering and search cases |
| `ios/Tests/LibraryStoreTests.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/MarkdownDraftChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/ModelRecoveryChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/PortableChecks.swift` | iOS | unreviewed | Swift parse |
| `ios/Tests/SafariClipChecks.cjs` | iOS | unreviewed | Node syntax |
| `ios/Tests/run-batch-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-capture-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-catalog-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-draft-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-model-recovery-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-portable-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-store-tests.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/Tests/run-sync-checks.sh` | iOS | tested | Executed locally · Shell syntax |
| `ios/UITests/LibraryFlowUITests.swift` | iOS | inspected | Find, caret and font scenarios |
| `ios/Widget/CaptureWidgets.swift` | iOS | unreviewed | Swift parse |
| `ios/Widget/Info.plist` | iOS | inspected | Property list validation |
| `ios/Widget/NoteWidgets.swift` | iOS | unreviewed | Swift parse |
| `ios/project.yml` | iOS | inspected | Parsed YAML |
| `release-assets.json` | project | inspected | Parsed JSON |
| `scripts/account-hook.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/build_mac.py` | Mac/tooling | tested | Executed locally · Python AST |
| `scripts/build_sparkle.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/build_xps.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/check_sizes.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/history-hook.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/joplin-hook.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/make-covers.swift` | Mac/tooling | unreviewed | Swift parse |
| `scripts/make-icon.swift` | Mac/tooling | unreviewed | Swift parse |
| `scripts/make_symbols.swift` | Mac/tooling | unreviewed | Swift parse |
| `scripts/prepare_stable_mac.cjs` | Mac/tooling | unreviewed | Node syntax |
| `scripts/privacy_page.py` | Mac/tooling | unreviewed | Python AST |
| `scripts/run-tests.sh` | Mac/tooling | unreviewed | Shell syntax |
| `scripts/runtime/attachment-cache.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/backup-codec.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/clipper-main.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/export-main.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/main-entry.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/menu-keys.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/preview-attachment.swift` | Mac/tooling | inspected | font list mode |
| `scripts/runtime/privacy-auth.swift` | Mac/tooling | unreviewed | Swift parse |
| `scripts/runtime/privacy-main.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/reliability.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/sparkle-main.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/sparkle.m` | Mac/tooling | inspected | local signed update fixture |
| `scripts/runtime/stable-public.pem` | Mac/tooling | inspected | Public key parse |
| `scripts/runtime/stable-update.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/sync-policy.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/update-progress.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/update-progress.swift` | Mac/tooling | unreviewed | Swift parse |
| `scripts/runtime/updates-main.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/upnote-index.js` | Mac/tooling | unreviewed | Node syntax |
| `scripts/runtime/xps-preview.c` | Mac/tooling | inspected | Mac build and preview check |
| `scripts/sparkle_feed.cjs` | Mac/tooling | unreviewed | Node syntax |
| `scripts/verify_bundle.py` | Mac/tooling | tested | Executed locally · Python AST |
| `scripts/verify_icon.swift` | Mac/tooling | unreviewed | Swift parse |
| `tests/account.cjs` | project | tested | Executed locally · Node syntax |
| `tests/amr.cjs` | project | tested | Executed locally · Node syntax |
| `tests/appearance-interop.js` | project | unreviewed | Node syntax |
| `tests/attachment-download.cjs` | project | tested | Executed locally · Node syntax |
| `tests/attachment-preview.cjs` | project | tested | Executed locally · Node syntax |
| `tests/attachment-tail-browser.js` | project | unreviewed | Node syntax |
| `tests/attachments-browser.js` | project | unreviewed | Node syntax |
| `tests/auto-sync-browser.js` | project | unreviewed | Node syntax |
| `tests/checklist-return-browser.js` | project | unreviewed | Node syntax |
| `tests/clipper-browser.js` | project | unreviewed | Node syntax |
| `tests/clipper.cjs` | project | tested | Executed locally · Node syntax |
| `tests/code-block-browser.js` | project | unreviewed | Node syntax |
| `tests/code-syntax.cjs` | project | tested | Executed locally · Node syntax |
| `tests/conflict-compare.cjs` | project | tested | Executed locally · Node syntax |
| `tests/desktop-browser.js` | project | tested | Executed locally · temporary preferences and draft data |
| `tests/desktop-library-browser.js` | project | unreviewed | Node syntax |
| `tests/edit-in-place-browser.js` | project | unreviewed | Node syntax |
| `tests/editor-behavior-browser.js` | project | unreviewed | Node syntax |
| `tests/editor-protection-browser.js` | project | unreviewed | Node syntax |
| `tests/editor-undo-browser.js` | project | unreviewed | Node syntax |
| `tests/export-browser.js` | project | unreviewed | Node syntax |
| `tests/export.cjs` | project | tested | Executed locally · Node syntax |
| `tests/extensions.cjs` | project | tested | Executed locally · Node syntax |
| `tests/files-in-notes-browser.js` | project | unreviewed | Node syntax |
| `tests/find-replace-browser.js` | project | unreviewed | Node syntax |
| `tests/formula-browser.js` | project | unreviewed | Node syntax |
| `tests/formula.cjs` | project | tested | Executed locally · Node syntax |
| `tests/history.cjs` | project | tested | Executed locally · Node syntax |
| `tests/import-upnote.cjs` | project | tested | Executed locally · Node syntax |
| `tests/inspector.cjs` | project | tested | Executed locally · Node syntax |
| `tests/ios-cover-image.sh` | project | tested | Executed locally · Shell syntax |
| `tests/joplin-backend.cjs` | project | tested | Executed locally · Node syntax |
| `tests/library-features-browser.js` | project | unreviewed | Node syntax |
| `tests/library-state.cjs` | project | tested | Executed locally · Node syntax |
| `tests/link-editing-browser.js` | project | unreviewed | Node syntax |
| `tests/mac-sync-resilience.cjs` | project | tested | Executed locally · Node syntax |
| `tests/mac_ocr.js` | project | tested | Executed locally · Node syntax |
| `tests/mac_smoke.py` | project | tested | Executed locally · font choices and relaunch |
| `tests/mac_sparkle_smoke.py` | project | tested | Executed locally · Python AST |
| `tests/mac_update_smoke.py` | project | tested | Executed locally · Python AST |
| `tests/media-browser.js` | project | unreviewed | Node syntax |
| `tests/notebook-covers-browser.js` | project | unreviewed | Node syntax |
| `tests/ondemand-sync.cjs` | project | tested | Executed locally · Node syntax |
| `tests/organization.cjs` | project | tested | Executed locally · Node syntax |
| `tests/popovers-browser.js` | project | unreviewed | Node syntax |
| `tests/portable-encryption.json` | project | inspected | Parsed JSON |
| `tests/portable-paths.cjs` | project | tested | Executed locally · Node syntax |
| `tests/portable-roundtrip.sh` | project | unreviewed | Shell syntax |
| `tests/portable.cjs` | project | tested | Executed locally · Node syntax |
| `tests/power-sync.cjs` | project | tested | Executed locally · Node syntax |
| `tests/prepare_workspace_qa.py` | project | unreviewed | Python AST |
| `tests/privacy.cjs` | project | tested | Executed locally · Node syntax |
| `tests/publish.cjs` | project | tested | Executed locally · Node syntax |
| `tests/reliability.cjs` | project | tested | Executed locally · Node syntax |
| `tests/review/bench.swift` | project | unreviewed | Swift parse |
| `tests/review/desktop.cjs` | project | inspected | isolated profile and privacy fixtures |
| `tests/review/editor.js` | project | unreviewed | Node syntax |
| `tests/review/run.py` | project | tested | Executed locally · fixture isolation and dependency loading |
| `tests/review/sync.swift` | project | unreviewed | Swift parse |
| `tests/runtime-menu.cjs` | project | tested | Executed locally · Node syntax |
| `tests/saved-searches.cjs` | project | tested | Executed locally · stable sorting when sync changes a timestamp |
| `tests/section-markdown-browser.js` | project | unreviewed | Node syntax |
| `tests/select-spacing-browser.js` | project | unreviewed | Node syntax |
| `tests/settings-browser.js` | project | tested | Executed locally · font choices and stale replies |
| `tests/sparkle-feed.cjs` | project | tested | Executed locally · Node syntax |
| `tests/stable-update.cjs` | project | tested | Executed locally · Node syntax |
| `tests/table-edit-browser.js` | project | unreviewed | Node syntax |
| `tests/templates.cjs` | project | tested | Executed locally · Node syntax |
| `tests/text-color-browser.js` | project | unreviewed | Node syntax |
| `tests/title-alignment-browser.js` | project | unreviewed | Node syntax |
| `tests/tutorial.cjs` | project | tested | Executed locally · Node syntax |
| `tests/upnote-recovery.cjs` | project | tested | Executed locally · Node syntax |
| `tests/visual-writer-browser.js` | project | inspected | selection and inheritance assertions |
| `tests/workspace-regression.js` | project | unreviewed | Node syntax |
| `tests/workspace-writing-input.cjs` | project | tested | Executed locally · Node syntax |
| `tests/xps-browser.js` | project | unreviewed | Node syntax |
| `tests/xps_fixture.py` | project | unreviewed | Python AST |
| `android/tests/FontCatalogCheck.java` | Android | tested | Executed locally · Test source |
| `android/tests/navigation.cjs` | Android | tested | Executed locally · Test source |
| `android/tests/search.cjs` | Android | tested | Executed locally · Test source |
| `android/tests/widget-browser.js` | Android | tested | Executed locally · Test source |
| `android/tests/capture.cjs` | Android | tested | Executed locally · Test source |
| `android/tests/JobQueueCheck.java` | Android | tested | Executed locally · Test source |
