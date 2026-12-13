# Lots of Notes

Lots of Notes is an offline rich-text notebook for Apple Silicon Macs. Its desktop client uses the Joplin 3.7.24 note models and sync engine and can connect to your own Joplin Server. The app has its own profile and sync settings.

For the native iPhone and iPad application, open `ios/LotsOfNotes.xcodeproj`. The mobile setup guide includes device signing, attachment downloads and sync instructions. [iPhone and iPad guide](ios/README.md)

## Open the Mac app

Open `dist/LotsOfNotes.app` in Finder. To build from source, extract the entire source kit and double-click **Build and Open.command**. The build requires Apple Silicon Joplin Desktop 3.7.24 in Applications, Python 3 and Apple's Command Line Tools with Swift. It verifies the upstream archive, builds the native macOS authentication helper and signs the bundle locally. Local builds reuse the previous app’s signing certificate and store its public fingerprint in the project’s local build cache so clean builds keep the same identity. For a first build with multiple Apple Development certificates, choose a fingerprint from `security find-identity -v -p codesigning` and set `LOTSOFNOTES_SIGN_IDENTITY` before building. Use `-` for an ad hoc build, which may prompt for Keychain access again after updates.

## Write and navigate on Mac · Build 22

Click **New Note** or press **⌘N**. Enter a title and press Return to write. The note joins the notebook or tag you are viewing, starts a checklist in To-do, and otherwise goes to Inbox. An untouched draft is discarded when you leave it. Adding a tag, adding a second notebook or copying the note’s app link keeps it. Lists, title sorting and note pickers use the first line when a title is blank. Use **⇧⌘F** for Focus mode, which hides the library and note list.

Open **Settings** with **⌘,**. Under **Writing**, adjust font, text size, spacing and line length. New libraries start with a 720-pixel column. With **Use a comfortable line length in Focus mode** enabled, the column adapts to the window and narrows in Focus. Moving the line length slider sets a fixed preference for both views, including **Full width** at the right end. Existing widths are preserved. **Appearance** controls light or dark mode, workspace style and visibility of the original Joplin tutorial notes.

On Mac, iPhone and iPad, **Theme → Workspace styles** changes how you browse and write. On Mac, Timeline puts a connected strip of notes below the page. Blueprint places a table above dot paper. Keepsake pairs a card gallery with a loose sheet. Letterpress moves its numbered index to the right. Field Journal stacks the library above dated slips alongside a bound page. Short windows use side columns to leave room for typing.

On iPhone and iPad the styles keep native navigation. In Keepsake, long-press a card for note actions. Tasks, Trash, templates, mixed collections and accessibility text sizes keep a single-column list. The Classic choices keep the original layout. Switching styles preserves notes and writing preferences.

Use **Edit → Undo** (⌘Z) and **Edit → Redo** (⇧⌘Z) or the curved arrows on the formatting bar. Title and body share up to 100 steps for the open note, fewer for large notes. This includes checkboxes, formatting, attachments, tables and replacements. Reversals autosave. A new edit clears Redo. Reopening the note, loading another revision or locking the editor clears this history. The Markdown source sheet has separate Undo and Redo controls.

| Action | Where to find it |
| --- | --- |
| Search the library | **⌥⌘F** |
| Find or replace in this note | **⌘F** or **⌘R**. **⌘G** and **⇧⌘G** move between matches. |
| Show or hide formatting | **Aa** or **⇧⌘A** |
| Apply styles, colors, lists and tables | Bottom formatting bar. **More** holds tools that do not fit. |
| Insert a note link or collapsible section | Formatting bar → **More** |
| Insert a TeX formula | **⇧⌘M** or **More → TeX formula** |
| Highlight code | Code blocks detect syntax offline. Click inside a block and choose a language beside **Leave code**, **Auto** for detection, or **Plain text** to turn colors off. Markdown fences keep their language. |
| Finish a code block | **Leave code**, **⌘Return**, or Return on the empty final line. Shift+Return keeps a blank line. |
| Open outline, backlinks and counts | **Note information** or **⇧⌘I** |
| Save a template or use one | **File → Save as Template** or **File → New from Template** |

In a checklist, Return creates a new unchecked item. Return on an empty item resumes normal writing. In a table, Tab and Shift+Tab move between cells. Use the cell controls to add or remove rows and columns.

In **Find and Replace**, enable **Match case** or **Whole words** to narrow matches before replacing text. Use the arrows to check matches. A single Undo reverses Replace All.

### Library and search

Toggle the sidebar with the toolbar button or **View → Toggle Sidebar**. It opens over the library in narrow windows. Use the chevrons to collapse sections and expand notebook trees. Drag pane dividers to resize, or choose **View → Reset Pane Widths**. The list’s **Sort and display notes** menu switches between previews and compact rows and sets sorting for the current notebook or tag. Pin a note to group it above others or click its star for **Quick Access**.

Search marks matching words in the results and scrolls the open note to the first match. It begins in the location shown in the field. Use the scope button above the results to widen a search to the space, return to the original scope or search all accessible spaces. Add **Open tasks** (`is:task`), **Attachments** (`has:attachment`), **Pinned** (`is:pinned`), **Quick Access** (`is:starred`), **Pending sync** (`is:pending`) and **Conflicts** (`is:conflict`) from the filter menu or type the tokens. Click a filter to remove it. Saved searches appear under **All Notes**. If an edit removes a match, the active note stays open. Choose **Show in notebook** under **Outside these results** to reveal its location.

### Spaces, notes and notebooks

Use the magnifying glass beside **Notebooks** to filter notebook names. Matching notebooks appear with their parents, even in a collapsed branch. Press **Return** to open the first match or **Escape** to restore the previous tree. Opening a note from search reveals its notebook and keeps the note results in place.

Use **…** beside **Notebooks** to expand or collapse the tree, show or hide note counts, or switch from alphabetical to **Manual order**. Drag a notebook above or below another notebook under the same parent. With a notebook focused, use **⌥↑** or **⌥↓** to reorder it. Plain arrow keys navigate and open or close branches. The manual order syncs with the library. Each device remembers its display choice for each space.

The **+** beside **Notebooks** creates a top-level notebook. To create a child, right-click its parent and choose **New subnotebook**.

Click the space name or press **⌘J** to switch, create or rename a space. New top-level notebooks belong to the selected space. Subnotebooks inherit their parent’s space unless explicitly reassigned.

Use **⋯** in the editor or notebook heading, or right-click the corresponding row. In a menu, Right Arrow opens a group. Left Arrow or Escape returns to the previous level.

- **Copy App Link** copies a direct link to the note or notebook. Opening it requires access to that item in Lots of Notes.
- **Note actions → Organize** offers moving, additional notebooks, tags, protection, templates and eligible merge or Markdown source actions. **Export and print** includes publishing.
- **Notebook actions → Organize** includes rename, cover, notebook space, move and **Set as capture default** for eligible private notebooks. **Access and storage** contains offline files and local locks. **Share notebook** invites people to the notebook.
- Choose **Notebook cover** to pick a folder, notebook or landscape, or upload an image. Folders and notebooks share [16 matching colors](assets/CoverColors.png) alongside their original designs. The preview keeps transparent areas. When the app detects a white background around the subject, turn off **Remove white background** to keep it. Click **Save** to apply the preview.

**⌘-click** notes to select several, or **⇧-click** for a range, then move, tag or trash them from the bar above the list. Press **Delete** in the list to move a note to Trash. **Undo** in the message or **⌘Z** restores it.

Choose **Move** and select a destination, or drag a note onto a notebook. The app asks for confirmation if the move changes who can read the note. Option-drag or choose **Organize → Add to notebooks** for additional memberships with compatible sharing permissions. Edits update one note everywhere. Stock Joplin shows the primary notebook and may display Lots of Notes metadata notebooks. Share through the primary notebook.

**Note actions → Open in New Window** opens a single private, writable note for editing. The app lock must be off, and the note and its parent notebooks must be unprotected. Keep notes with attachments, embedded images or formulas in the main window. The second window supports Undo, Redo, Find and Replace and follows the writing preferences. Use **Return to main window** to resume editing there. Attachment, formula and internal link insertion, notebook controls and note information require the main editor.

### Attachments

Attach a file with the paperclip. **Settings → Sync → Download attachments** defaults to **When I open a note**, including files below the visible area. You can choose **When a preview is visible** or **When I click a file**. List thumbnails use local copies.

Click a filename to open the original. **Description** reveals long captions and screenshot text separately. If a preview fails, the file stays a text link with any needed download or retry action. Once a preview succeeds, choose **Text**, **Thumbnail**, **Small**, **Medium** or **Large**. Unscaled images can show **Original**. PDFs have page controls. Click below a final attachment or press Down Arrow from its controls to continue writing.

Rich-text notes sync display choices for each occurrence. Read-only changes are temporary. Inline limits are 24 MiB for PDFs, 16 MiB for images and 256 KiB for text. Larger files remain available through the filename.

Use **Notebook actions → Access and storage → Keep notebook offline** to download files and keep them locally. **Attachment storage** adjusts the seven-day default retention. Cleanup checks expired downloads against the server first. Local additions, pending edits and files in use stay on the Mac.

### Markdown editing

Opening or renaming a Markdown note keeps its source. The first visual body edit converts it to rich HTML on the same note, preserving its links, notebook and tags. For nonempty Markdown this requires a source checkpoint in Joplin history. Keep history enabled. If the editor warns about unsupported content, choose **Save original and edit** only if you accept the conversion. To keep working in Markdown, use **Note actions → Organize → Edit Markdown source**.

## Collapsible sections

Choose **More → Collapsible section** in the formatting toolbar. Type a title, press Return, and enter the content. Click the chevron to collapse or expand the section. The gray hints disappear as you type and are excluded from the note. Press **⌘.** to insert a section or toggle the current one.

## Markdown files

Choose **File → Import Markdown files** and select one or more UTF-8 `.md` or `.markdown` files. Choose a destination notebook and confirm. The app creates one new Markdown note per file, uses the filename for its title and leaves existing notes alone. Check the destination if you work in shared notebooks. Import up to 16 MiB per file and 64 MiB per selection.

Use **File → Export Note → Markdown only** for one note. For a notebook, choose **Notebook actions → Export → Markdown only** and select a parent folder. Each unlocked note in that notebook gets its own file in a new folder. Duplicate names get numbered suffixes. Subnotebooks are separate.

Notes still in Markdown format export their stored source, including front matter. The visual editor saves body edits as rich text. The Markdown exporter converts headings, lists, checklists, tables, links, formulas and code, and uses HTML for collapsible sections. Styling and merged cells can change. Joplin links still point to the original library. Ordinary Markdown imports leave nearby files alone. Choose HTML for a single file with downloaded resources. Choose **Markdown with files and folders** for a restorable collection.

## Markdown with files and folders

1. Choose **Markdown with files and folders** under **Notebook actions → Export** or **File → Export Note**. Select a parent folder for the new export. A notebook export includes nested notebooks. The app downloads missing files and stops if it cannot include an attachment. Export private, unprotected content only.
2. Keep **Notes**, **Assets**, **Source** and **LotsOfNotes.json** together. Notes contains readable Markdown with relative links. Source retains the original rich text or Markdown for import. The manifest stores hashes, tags, paths, memberships, original note dates, task status, due and completion dates and outside link IDs. These files are unencrypted. Store them privately.
3. Choose **File → Import Markdown with files and folders** and select the folder containing LotsOfNotes.json. Extract an iOS ZIP first. Import verifies the files before creating private copies in a new notebook. A connected account will sync them. IDs are reassigned so imports never overwrite the originals. Links outside the collection are disconnected on import. The package does not include revision history, permissions, account settings or device locks.

Only import packages from trusted sources. Hashes detect unexpected changes to the files. They cannot prove who created the package. Keep an untouched copy for round trips and import edited Markdown separately. A failed Mac database write may leave a partial new notebook. Inspect that notebook before repeating the import.

## Import from UpNote

Dated Markdown exports can include tags as a list and the original creation date. When those fields are present and valid, the importer keeps them for new notes. A missing notebook path still requires a separate source for recovery.

1. In UpNote on the Mac, finish syncing and export all notes as separate HTML files or use a dated UpNote Markdown export with its metadata. Keep the export root, space folders, filenames, assets and links together.
2. Choose **File → Import from UpNote** or **Settings → Import → Import from UpNote**. Select the top-level folder. If paths are missing, choose **Recover notebook structure**. This reads UpNote’s local notebook index on the Mac and matches it to the export. The export alone cannot reveal a missing hierarchy.
3. Compare **Before** and **After import** for a sample of the notebook paths. Open **Unfiled**, **Missing files** or **Skipped** to inspect warnings. Expand **Review individual notes** for all destinations. Check additional memberships and unresolved links. UpNote locks do not transfer. A locked or ambiguous match stays out of the recovery plan. When recovery cannot establish a placement, check the unfiled and excluded counts.
4. If you previously imported the same folder, use **Repair placement**. Matching flat notes are refiled without making duplicates. Manual moves stay in place. **Restore verified links** is a separate choice limited to bodies unchanged since conversion. Reopening recovery for the same export offers placement undo where the placement is still unchanged. Restored links remain intact.

The importer creates a private **Imported from UpNote** tree. A stopped import waits for the current note. Reselect the same source and options to continue. For ordinary Markdown batches, retry with the same files and destination to recognize completed notes.

## Sync and recovery

1. Open **Settings → Sync**, enter your Joplin Server address, email and password, then choose **Connect to server**. After the encryption keys arrive, encrypted accounts can use **Unlock notes** with the encryption password.
2. Sync starts automatically. The default interval is five minutes while the app runs. Use **File → Sync Now** to start manually.
3. Click the toolbar status for **Sync and recovery**. Check the last successful sync and distinguish local save failures from an upload pause. Review waiting notes, use **Retry sync** after fixing the reported problem, or open **Sync settings**.
4. For saved local drafts, open **Settings → Recovery → Recover a draft**, compare the draft and current note, and use **Save copy** in a notebook with matching sharing permissions.
5. For sync conflicts, choose **Review local conflicts**, open a copy and click **Compare**. Inspect changed paragraphs and files. **Keep both** saves a separate recovered note. For compatible private versions in the same notebook and format, select **Combine both versions** and choose **Create merged copy**. The original versions remain available.

## History, locks and Trash

**Note actions → Version history** previews available Joplin revisions. Restore a copy or replace the note. Replacement saves a checkpoint first.

Use **Note actions → Organize → Protect note** or **Notebook actions → Access and storage → Protect notebook**. A notebook lock covers its descendants. Open **Settings → Privacy → Manage access locks** to configure app protection or authenticate to review protected names and paths. Unlocking lasts until the app leaves the foreground. Removing protection leaves the item unlocked on this Mac until you protect it again. These local screen locks are separate from Joplin encryption and disk protection.

Choose **Move notebook to Trash** from the notebook menu. If blocked, expand the listed categories to review local locks, Joplin locks, encryption or permissions. Authenticate to unlock a local item, or resolve a remote restriction and sync before choosing **Check again**. Eligible notes can move separately to a private destination.

Use **Trash** to restore a note or notebook. If a note appears in several notebooks, the app asks before trashing it everywhere and identifies the space to restore it from. To remove just one secondary location, uncheck it under **Organize → Add to notebooks**. Restore the parent notebook first when prompted. Clear any search to reveal **Empty Trash**. Check the space and counts carefully. Permanent deletions sync and affect shared notebooks.

## Sharing and publishing

1. Choose **Notebook actions → Share notebook**. Review the note count and included subnotebooks. Sharing includes attachments and future changes. Sharing a nested notebook moves it to the top level.
2. Enter the recipient’s email on the same server and review their access. When available, select **Can view** or **Can edit**. Choose **Send invitation**. If the encryption key changed, verify its fingerprint directly with the recipient before continuing.
3. The recipient syncs and opens **Invitations** in the sidebar or **Settings → Sharing** to check the sender, notebook and access before choosing **Accept** or **Decline**.

To publish one note publicly, choose **Note actions → Export and print → Publish to web**. Check server support and any existing link. Click **Publish** to create a public address. Use the same sheet to revoke it.

## Web clipper and local storage

**File → Install Web Clipper** gives you a bookmark to add to your browser. Click the bookmark while viewing a page to send a selection, article text, or the page link to Lots of Notes. Review the text and destination notebook before saving. The clipper works locally through macOS and needs an openable installation of Lots of Notes on the same Mac. Retry a failed clip from **Library actions** beside the space name during the same unlocked session.

Working data is under `~/Library/Application Support/LotsOfNotes/profile`. App preferences and the draft journal use the sibling `electron` directory. Spaces, memberships, templates, history, note text and attachment references synchronize through Joplin. Lots of Notes also syncs saved searches, Quick Access stars and pins via its private organization data. Attachments added on this Mac upload with the note. Sorting preferences, notebook covers and pane sizes are local to this Mac.

## Current boundaries

Compatible Joplin clients can also sync and share notebooks. See [release notes](RELEASE-1.1.md) for testing and sync limitations. The UpNote desktop guides describe the reference interactions. [Editor settings](https://help.getupnote.com/write-and-edit/format-your-text/line-length) · [Formatting](https://help.getupnote.com/write-and-edit/format-your-text) · [Note information](https://help.getupnote.com/write-and-edit/info-panel) · [Exporting from UpNote](https://help.getupnote.com/import-and-export/export-notes)

## Build and verification

Use `python3 scripts/verify_bundle.py` after building. The [release checklist](UPSTREAM.md) covers upstream changes, signature checks and generating an asset manifest for both apps.

Run `python3 scripts/build_mac.py` to rebuild. Tests use disposable profiles. Run `node tests/joplin-backend.cjs` (Node 24 or newer) to exercise real Joplin SQLite models and a two-profile filesystem sync. Run `node tests/privacy.cjs` for lock-policy tests. The Mac integration tests exercise the interface under `tests/`. A two-account Joplin Server session is required to confirm invitations, account-specific permissions, publishing and end-to-end encryption on your own server.
