# Lots of Notes 1.1 • Development build

December 12, 2026 · macOS 1.1.0 build 22 · iOS 1.1 build 15

**Use disposable profiles and a test server before migrating your library.** This is a source kit. The Mac application is built separately. Opening it normally uses the existing LotsOfNotes profile. Back up that profile while the app is closed before testing with personal data. The source includes no personal notes, local signing overrides or compiled binaries.

## macOS build 22 and iOS build 15

- Tap a line near the bottom of an iPhone note and the editor scrolls enough to keep the insertion point above the keyboard and formatting bar. It checks the position again when the keyboard finishes moving. Scrolling alone leaves the cursor where you placed it.
- The cover picker on Mac and iOS adds eight folder designs and eight notebook designs alongside the eight existing landscapes. Your previous cover choices stay in place.
- Uploaded artwork keeps its transparency. When white surrounds a contrasting subject, the preview offers to remove it while preserving white details inside the image. Turn off **Remove white background** to keep the white border. Existing JPEG thumbnails get the same detection for display without rewriting the saved file. If an older thumbnail already cropped part of a logo, choose the original image again.

## macOS build 21 and iOS build 14

### Editing and search

- On iPhone, tapping the formatting arrow and **More** keeps the selected text and software keyboard in place. Markdown uses the text view’s own undo history for each draft. Find uses a compact field and larger controls. A hidden table menu no longer intercepts Escape.
- Both editors preserve copied images, links and formulas more reliably. Original image size can be restored after resizing. Tables preserve merged cells when adding rows. Opening table tools keeps the caret in the selected cell. Escape dismisses the tools before the workspace search. Editing unsupported source prompts for protection first.
- Mac Find offers **Match case** and **Whole words**. Both apps accept `is:pinned` and `is:starred` in library search. Mac matches file labels stored in notes. iOS also matches accessible attachment filenames and lets you name and rename saved searches.
- iOS checks thumbnail dimensions and file type before drawing. Small PDF pages fill the preview. Files without a renderable preview remain links.

### Organization, import and recovery

- Both apps preserve original note dates and Joplin task status, due dates and completion dates in portable Markdown collections. Mac reads valid creation dates and tag lists from dated UpNote Markdown exports. Rich Markdown export recognizes more attachment links.
- On iOS, set the sort field and direction for one notebook or tag without changing another list. **Use manual order** restores a synced arrangement. **Use default sort** returns other lists to the library setting.
- iOS preserves device protection when moving items outside a protected notebook. It also guards against tag edits while links or names are still syncing.
- Mac draft recovery checks current access and offers **Retry save** without overwriting newer edits. History and Trash restores recheck the destination. Restoring an old version preserves revision order if the system clock has moved backwards.
- A Mac list refresh now retries when a completed save invalidates the snapshot. Applying a tag while the editor saves no longer drops the sidebar update.
- The Mac clipper rechecks the destination before saving. Window commands follow focus. An inactive editor no longer accepts outdated menu commands.

### Sync

- iOS checks new uploads by reading the result back. With weak or date-only checks, the app also verifies the item before overwriting it. Unconfirmed changes stay in the queue. A repeating server cursor stops with an error.
- A saved sign-in must match the local library. Restoring a library without matching credentials may require signing in again with its owner’s account. Interrupted encryption unlocks cannot reopen a locked session. Unknown sharing permissions are treated conservatively.
- Mac checks for account and invitation changes before applying actions. Sync errors include guidance for disk space, server quotas and rate limits.

### Release verification

The included `release-assets.json` lists the interface files checked against these signed development builds. Use `scripts/verify_bundle.py` to check a local rebuild. This record covers web assets and build numbers. Native code still requires a signed build and runtime testing.

Before migrating, test your server and proxy with disposable accounts. No local check can guarantee that a server without atomic conditional writes will prevent every simultaneous edit.

## macOS build 20 and iOS build 13

### Finding notes

- Compact lists give titles more room. On Mac, the sidebar becomes a drawer below 940 pixels and restores the saved layout when the window widens. iOS keeps full touch targets for notebook disclosure buttons and uses shorter dates.
- Search by location or combine words with `is:task`, `has:attachment`, `is:pending` and `is:conflict`. New saved searches remember their scope. Empty views explain which collection or filter has no results.
- Opening a Mac note link reveals its row even beyond the first batch. An active note can stay open on Mac and iPad when an edit takes it out of the current results. The editor still closes when access is lost.
- On iOS, Back returns to the originating collection from To-do or a notebook gallery. Quick Access groups shortcuts. Notebook pickers include path search and recent destinations, which clear when the app locks or moves to the background.

### Writing and reading

- Highlighted text stays legible across appearances. Display adjustments leave the stored formatting intact. Long titles wrap, and wide tables scroll inside the writing column.
- The Mac note menu groups organization, export and printing. Copy App Link is available for both notes and notebooks. Formatting actions that no longer fit remain available in More.
- On iPhone, switch between list and text tools with the arrow. One paperclip opens the insert options and keeps the insertion point. Read-only notes hide editing controls.
- Files without previews show a filename. Long image descriptions can be inspected separately. The gap between adjacent files accepts a click and Return even when image metadata has not loaded.
- Mac Focus mode defaults to a comfortable line length when no width was saved. The second writing window shares writing and appearance settings. The editor and Note information count words the same way.

### Sync, sharing and recovery

- Save and sync status distinguish a local write from a server upload. A successful new local write retires the matching stale error. Sync and recovery provide the reason for a pause and ways to retry.
- Conflict review preserves repeated lines and labels additions, removals, moves and file changes. Use Next change to move through differences.
- Notebook invitations show the available destination, recipient and role information. If the server sets access, the screen explains the restriction. When a notebook cannot move to Trash, the app groups blockers by reason and explains the next step.
- UpNote review shows proposed paths, unfiled notes, missing files and exclusions. Choose **Markdown only** for text or **Markdown with files and folders** for a portable export.
- Settings groups writing, appearance, account and recovery actions. On iOS the Share extension keeps the private destination visible alongside warnings. Empty widgets open setup and protected widgets hide note content.

## macOS build 19 and iOS build 12

- The note toolbar now has Undo and Redo. Use ⌘Z and ⇧⌘Z with a hardware keyboard. The Mac Edit menu follows the focused editor, including a separate writing window or a search field.
- The open note shares one sequence of title and body changes. Typing groups into short runs. Checkbox changes, file links, formatting and Replace All can be reversed in one step each. Undoing a rich-text conversion restores the original Markdown. The Mac checks the local conversion and current revision before saving that reversal.
- The Markdown source editor has its own controls. On iOS, changes to the source draft continue to use local draft recovery.
- The rich editor retains up to 100 steps in memory, subject to a size limit. Opening or reloading a note clears the sequence. New edits clear Redo. Undo does not reverse library operations such as deleting a notebook.

## macOS build 18 and iOS build 11

- Sync preserves equal-timestamp competing versions, recovers orphaned private drafts, verifies new attachment bytes and resumes interrupted share changes. Wi-Fi policy covers both directions. Some uploads require an additional verification download.
- Review conflicts with timestamps, changed paragraphs and files. Keep both is the default. Eligible private versions can be combined in a new note.
- Editing protects source revisions and captures mobile Markdown drafts. The editor handles pasted files, list deletion and Undo, heading jumps, formulas and media. Compact lists, accessible controls and resizable panes have new regression checks.
- Mac UpNote repair handles existing flat imports, manual moves, verified links and placement undo. Ordinary Markdown imports support retry. Both platforms export and restore unencrypted portable Markdown collections with original attachments.
- Mac builds require an explicit opt-in for ad hoc signing. The test app has a separate stable identity. Keep using the same Apple Development certificate.

The full change register and device verification checklist are in **LotsOfNotes-Release-Report-18-11.md**.

## macOS build 17

Clean builds now reuse the same Apple Development certificate even when the previous app has been removed from the build folder. The disposable Mac test app has a separate product name for Keychain access.

## macOS build 16

The Mac build reuses its Apple Development certificate across updates. The first launch after switching from an ad hoc signature may ask for access to the existing Safe Storage item in Keychain.

## macOS build 15 and iOS build 10

Image attachment links use the filename. The preview retains the original image description for screen readers. This also applies to previously imported UpNote screenshots.

## macOS build 14

In **File → Import from UpNote…**, select the top-level HTML or Markdown export. When an export has notes without notebook paths, **Recover notebook structure** matches them using the UpNote library synced to this Mac. Review the proposed paths and excluded entries, then choose **Import notes**. Recovery includes nested and empty notebooks and preserves multiple memberships. Locked or unmatched entries are excluded from recovery. A plain export import brings in the files you selected without their UpNote locks.

## macOS build 13 and iOS build 9

- Choose **Default** under Text Color to reset a selection or resume typing in the normal theme color. Other formatting stays in place.
- Local conflict copies are labeled separately from locked notes. They can be moved to Trash individually or with their notebook and restored without changing the original.
- In Trash, **Empty Trash** shows a confirmation with the current space and counts. Permanent deletions sync to other devices. A restored note or protected child blocks a stale or incomplete request. Clear the search first.

## macOS build 12 and iOS build 8

- Choose Delete Notebook in notebook actions on Mac or swipe left on an iPhone notebook. Confirm to move the notebook, nested notebooks and their notes to Trash. Restore the parent to bring them back together. Items already in Trash stay there.
- Press Return between attachments to put the second file on the next line. Undo and Redo preserve the original references.
- On iPhone, More keeps the current text selection while you choose formatting. Text Color sits beside Highlight Color.

## iOS build 7

- Find, Insert, Note information and a single Note actions menu now share the top navigation bar. The menu includes focus mode, export, Markdown source when available, links and organization.
- The editor draws the paperclip directly in the attachment button. A WebKit snapshot test checks for a visible symbol inside the tap target.

## Mac build 11

- The **Add to notebooks** plus in the editor footer sits level with the notebook label. It has a transparent background, a subtle hover highlight and a visible keyboard focus ring.

## iOS build 6

- Pull down in the library, notebook gallery or a note list to sync. The existing sync button remains available.
- Long-press a note or notebook and choose **Copy App Link**. Paste a link into another note to jump to its target. Access permissions and locks still apply.
- The iOS icon fills the Home Screen tile. The formatting bar keeps the three list options together beside the paperclip. The word count and Aa strip have been removed.
- To regenerate the iOS icon from its vector source, run `swift scripts/make-icon.swift --ios` from the project root.

## iOS build 5 and Mac build 10

- Collapsible sections have a light rounded outline, a chevron and aligned Title and Content hints. Return moves from title to body.
- Both clients can import multiple UTF-8 Markdown files and export individual notes. Mac notebook exports create a folder. iPhone list exports create a ZIP. Markdown preserves attachment references. For embedded files use HTML.
- Checked native Markdown source and duplicate filenames in the Joplin desktop models and the iOS SQLite store. WebKit checks cover section layout, editing, folding, placeholder exclusion, Markdown conversion and reopening a converted note.

## iOS build 4 and Mac build 9

- Both editors show a filename link until a preview succeeds. Unsupported, oversized or damaged files have no size menu. Download and retry remain available. Viewing a file leaves the note unchanged.
- iOS now checks a fresh copy of an item before updating or deleting it on servers without usable version headers, then verifies the result. Unconfirmed changes stay queued. Detected note conflicts preserve both copies. Servers that enforce conditional requests still receive those requests.

## iOS build 3

- Backspace removes empty tasks, including the last task in a list. Deleting a label entirely resumes plain text. The editor keeps adjoining tasks and protects rows containing files, formulas or nested lists.
- The library uses tighter rows and smaller gaps between sections. Note previews occupy one line, with the date beside the title. The list options menu can hide previews. The notebook gallery uses smaller covers.
- The development build uses the same bundle identifiers and signing configuration as build 2.

## What changed

The numbers refer to the December 11 code review.

| Findings | Changes | What to verify |
|---|---|---|
| 01, 02, 05 | The phone propagates failed saves, keeps conflict copies read-only and provides recovery actions. Mac draft recovery can offer drafts after the original disappears. | Edit offline, change or delete the original elsewhere, restart and recover the draft. Check both bodies. |
| 03, 04, 06, 07 | iOS checks server versions, pauses unsafe writes and reports unresolved changes. It isolates malformed names and dependent records. A local rename can preserve a remote move. | Restore an older server copy. Confirm the newer edit stays local. Check that two other clients converge after a conflict. |
| 08, 09, 10 | Private Inbox preferences, share indicators, sharing checks and template protection reduce unintended disclosure. iOS shows the proposed contents and rechecks the list after sync. | Try an all-shared space, relock a template, then review a share containing a deleted or protected note. |
| 11, 12 | Mac remote addresses require HTTPS outside local development. Preview, export and copy paths check attachment access. | Test with two accounts, including revoked access and a file referenced across notebooks. |
| 13–16 | Multi-line selection produces distinct tasks. Import and task handling understand additional checkbox formats. Heading fragments, inline links and table spans survive unrelated edits in tested cases. | Check real exports with nested tasks, custom anchors, empty cells, merged rows and linked files. |
| 17, 18 | iOS checks for orphaned downloads and incomplete HTML exports. Cleanup protects pinned, active and staged files and checks server availability for current synced files. | Interrupt a download, turn off the server, export, reconnect and open an offloaded file again. |
| 19, 20 | Sync acknowledgements skip unnecessary projection work. Concurrent phone downloads can share one account check. | On the 5,000-note synthetic fixture, median acknowledgement took about 2.1 ms, previously 13.7 ms. Median save was about 2.3 ms. These are local measurements. |

## New workflows and limits

- **Recovery** opens from iOS Settings. Inspect the local and current versions and keep both. Individual file retry stays with the attachment. Mac sync status opens recovery actions. A server restore still needs a decision about which version to keep.
- **Migration** opens from Import from UpNote on Mac. Expand an individual entry to inspect the original and converted HTML, notebook paths and attachment hashes. This compares markup. It does not measure visual equivalence. The importer checks for changed source files and warns about conversion discrepancies.
- **Storage** supports automatic download on open, notebook pins and adjustable retention. iOS adds Wi-Fi controls and a preview of upcoming cache checks. Pinning fetches current files. Verify later additions before going offline. Server verification can defer cleanup indefinitely if HEAD is unsupported.
- **Tasks** includes individual checklist entries and native to-do information. Mac supports jumping to an item. Mobile supports direct changes for recognized syntax. Use the full editor for unsupported markup. Check custom class-only lists and nested lists on a device.
- **Organization** shares pins, Quick Access and saved-search data through the catalog. Mac reads synchronized manual order. Device layout remains local. Backlinks can navigate across accessible spaces.
- **Writing** offers Markdown source editing alongside visual editing. Rich edits can convert Markdown to HTML. Mobile history is local. Mac uses Joplin revisions. The shared editor also resets composition on a note switch, commits it on blur and falls back to plain text for empty HTML clipboard data.
- **Desktop** supports a second writing window and merging selected private notes while retaining originals. Use the main editor for locked, shared, attachment-rich or formula notes. A WebKit test covers the secondary editor and live preference updates. Check window switching and focus on a Mac before distribution.

## Build and validation

Mac requires Apple Silicon, stock Joplin Desktop 3.7.24, Swift and Python 3.9 or later. Build with `python3 scripts/build_mac.py`. Run `python3 scripts/verify_bundle.py` to check the local signature, source parity and packaged hashes. Mac build 20 matched 100 packaged files. Rebuild after changing the shared editor. The kit does not include a notarized installer. For iOS see `ios/README.md`.

Run these from the project root on macOS with Node 24 and Xcode installed.

```sh
node --test tests/{account,clipper,conflict-compare,export,inspector,library-state,privacy,publish,runtime-menu,saved-searches,tutorial}.cjs
node tests/joplin-backend.cjs
for suite in ios/Tests/run-*.sh; do sh "$suite" || exit 1; done
osascript -l JavaScript ios/Tests/EditorWebKitChecks.js
osascript -l JavaScript ios/Tests/CollectionRenderChecks.js
python3 tests/review/run.py
sh tests/portable-roundtrip.sh
osascript -l JavaScript tests/desktop-browser.js
osascript -l JavaScript tests/settings-browser.js
python3 tests/prepare_workspace_qa.py
```

Open the temporary WorkspaceQA app printed by the last command. It uses an isolated profile and a local sync target. It relaunches once and records the outcome in the printed report path.

Builds 20 and 13 passed 38 Node tests, the two-profile Joplin backend suite, eight Swift host suites, WebKit checks and portable Markdown round trips in both directions. The signed test bundle completed 36 checks across two launches. The iOS test targets compiled. The signed iOS app, Share extension and widget passed signature verification. The earlier release report covers Mac build 18 and iOS build 11.

**Release checks still open**

1. Test live account sync on a disposable server with two accounts behind the intended proxy. Include simultaneous edits with missing validators. A read followed by a write is not atomic.
2. Verify the physical iPhone and iPad with background suspension, memory pressure, actual network changes, capture extensions, keyboard switching, VoiceOver, and hardware keyboard resizing.
3. Confirm normal Mac launch after an upgrade, permission changes, a second writing window and real Keychain behavior. Keep an independent backup through migration.
4. Test legacy keys and encrypted sharing with stock Joplin. Unsupported active keys stop sync. Previously queued in-place attachment replacements may require reattaching a file.
5. Before changing the pinned desktop dependency, inspect upstream changes and rerun the integration tests.
