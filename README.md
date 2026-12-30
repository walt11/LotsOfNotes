# LotsOfNotes

[Privacy Policy](https://walt11.github.io/LotsOfNotes/privacy/) · [Downloads](https://github.com/walt11/LotsOfNotes/releases)

Read the policy offline in **Settings → Privacy → Privacy Policy** on iPhone, iPad, or Mac. The apps share `app/privacy-policy.txt`. Run `python3 scripts/privacy_page.py` after editing it to update the public page.

LotsOfNotes is an offline rich-text notebook for Apple Silicon Macs. Its desktop client uses the Joplin 3.7.24 note models and sync engine and can connect to your own Joplin Server. The app has its own profile and sync settings.

For the native iPhone and iPad application, open `ios/LotsOfNotes.xcodeproj`. The mobile setup guide includes device signing, attachment downloads and sync instructions. [iPhone and iPad guide](ios/README.md)

The [Android development build](android/README.md) supports Android 10 and later with a current Android System WebView. It uses a development signing key and is intended for testing.

## Play media and record voice memos

Use the paperclip to attach a local audio or video file. On mobile, use **Photo library** for videos or **Choose file** for audio and video. Download missing attachments before going offline. Tap Play in the note to start. Drag the timeline, change speed with **1×**, or adjust volume. On iOS, use the device volume buttons for video. The last playback position stays on this device.

For audio, choose **… → Compact** for a play/pause button beside the filename and attachment menu. Switch back to **Player** to see the timeline without interrupting playback.

Open an audio or video attachment’s **…** menu and choose **Text link** to show only the filename and attachment controls. Tap the filename to play it temporarily, then choose **Hide player**. Choose **… → Player** to keep the controls visible. In a read-only note, changes last only for that view.

AMR narrowband and wideband recordings (including .amr and .awb) play offline after download. The player decodes a temporary copy on the device and keeps the original attachment intact. Decoded AMR audio is limited to 96 MiB, approximately 104 minutes for narrowband and 52 minutes for wideband. Use the attachment menu to save longer recordings.

Use **↶10** and **10↷** to skip ten seconds in either direction. Tap a point on the audio waveform to jump there. **Mute** silences the player and **Unmute** restores the previous volume.

For a local audio or video attachment, choose **Repeat → Entire file** to keep playing it. To review a passage, start playback, pause at the beginning of the passage, and choose **Repeat → Set start**. Move the timeline forward at least half a second and choose **Set end**. Press Play if paused. Choose **Off** to continue normally. Moving the timeline outside the selected passage also ends the loop. Repeat settings clear when you close the player.

Choose **More formatting (…) → Record voice memo**. Allow microphone access. Use **Pause** and **Resume** to take a break without adding silence. Choose **Stop & attach** or **Cancel**. Keep the note open while recording. Recordings are limited to 30 minutes. Mac saves WAV and mobile saves AAC in M4A. Treat the saved file like any other attachment when sharing, backing up or syncing a notebook.

Audio can continue while the app is in the background with the note open. Closing or locking a note stops playback. Use the full-screen and picture-in-picture controls for video where the device supports them. **More formatting (…) → Video link** adds a YouTube or Vimeo play link. Opening it contacts the provider in a separate in-app viewer. Availability depends on the network and the provider's embed permissions.

Playback depends on device codecs. Try MP3, AAC, WAV or H.264 MP4 for cross-platform use. Small local files up to 12 MiB load a preview when visible. Waveforms depend on the web audio decoder. Larger files load on demand. Video and Mac audio playback are limited to 256 MiB. Use the attachment menu to save an original file that the player cannot decode.

## Resize table columns

In a writable note, drag the right edge of a cell with your mouse. On a touchscreen, tap a cell and drag the handle on its right edge. The guide shows the new width. Release to save, or use Undo to restore the previous width. Scroll horizontally inside a wide table to see the other columns.

Choose **Table → Reset column widths** to restore automatic sizing. In a merged cell the handle adjusts the last column it covers. Plain Markdown tables cannot store column widths. Resizing uses the rich editor’s usual conversion to HTML.

## Edit photos on Mac, iOS and Android

Select a downloaded photo in a writable note and choose **… → Crop & Rotate**. Drag a corner to crop or drag inside the frame to reposition it. Rotate in quarter turns. **Save** applies the framing to this placement only. Reopen the editor to adjust it, or choose **Revert to original** from the photo menu. **Save edited copy** exports the visible area and **Save original** exports the unchanged attachment.

The note stores the framing alongside its original photo reference. The full attachment stays available to everyone with access to the note. Older clients and Markdown exports may show the entire picture. For sensitive photos, use an edited copy in a separate note before sharing. Previously flattened edits cannot recover pixels missing from the attached file.

## Open the Mac app

Open `dist/LotsOfNotes.app` in Finder. To build from source, extract the entire source kit and double-click **Build and Open.command**. The build requires Apple Silicon Joplin Desktop 3.7.24 in Applications, Python 3 and Apple's Command Line Tools with Swift. It verifies the upstream archive, builds the native macOS authentication helper and signs the bundle locally. Local builds reuse the previous app’s signing certificate and store its public fingerprint in the project’s local build cache so clean builds keep the same identity. For a first build with multiple Apple Development certificates, choose a fingerprint from `security find-identity -v -p codesigning` and set `LOTSOFNOTES_SIGN_IDENTITY` before building. Use `-` for an ad hoc build, which may prompt for Keychain access again after updates.

### Stable Mac updates

**Upgrading from Mac build 52 or 53** — These versions can stop after verifying an update because they cannot remove a temporary copy of the app. For this upgrade, save your work and quit LotsOfNotes. Extract the notarized ZIP for build 54 or later, then drag LotsOfNotes.app into Applications and choose Replace. Keep your existing library and settings. Open the app from Applications and check the version in Settings → Software Updates. Future updates can use the built-in updater.

Install the notarized app in Applications. From Mac build 63 onward, **LotsOfNotes → Check for Updates…** opens Sparkle’s standard Mac update window with release notes, download progress and installation choices. **Settings → Software Updates** shows the result inline when you are current.

Choose **LotsOfNotes → Software Updates** to change **Check Daily** and **Download Automatically**. Existing choices migrate the first time Sparkle starts. New installations check daily and ask before downloading. Sparkle can install automatically downloaded updates on quit. Finish backups and restores, allow sync to finish, close detached writers and save outstanding drafts before restarting. Development builds and disposable app profiles do not check the public feed.

Only stable Apple Silicon releases with a newer version and build are eligible. Sparkle verifies the signed feed, app identity and signed ZIP before extraction. The stock Joplin updater stays off. Earlier releases use the original signed GitHub release marker to install the first Sparkle build.

For maintainers, increment both values in `scripts/build_mac.py`. After Developer ID verification and approved notarization, staple the ticket and run `node scripts/prepare_stable_mac.cjs [release-notes.txt]`. The optional plain text file supplies the notes in the native update window. This step verifies Gatekeeper and creates a ZIP, signed appcast and legacy release marker under `dist/stable-*`. Preserve the private key at `~/.config/lotsofnotes/stable-ed25519.pem` outside the repository. Losing it requires a manual upgrade to trust a new key.

Only after explicit approval for that build, publish the printed tag as the latest stable GitHub release. Attach **both the unchanged ZIP and appcast.xml** and include the unchanged marker from `release-notes.md` in the release description. The appcast points to the versioned ZIP. Pushing source alone never publishes an update. After a local development build, run `python3 tests/mac_sparkle_smoke.py` for the signed loopback Sparkle upgrade. Add `--automatic` to check automatic downloads and installation on quit. Run `python3 tests/mac_update_smoke.py` for the previous updater. These tests use disposable app identities.

### Developer ID signing

Use `python3 scripts/build_mac.py --developer-id` for a separate distribution build at `dist/developer-id/LotsOfNotes.app`. This requires a valid Developer ID Application certificate and its private key in the build Mac’s Keychain for the project team. The build requests secure timestamps, enables the hardened runtime and checks the signed bundle. Run `python3 scripts/verify_bundle.py --developer-id` to verify the team, signing certificate type, hardened runtime, timestamp and bundled assets. The development build and its cached signing identity remain intact. Notarization and distribution require separate approval for the exact build.

## Write and navigate on Mac · Build 25

Click **New Note** or press **⌘N**. Enter a title and press Return to write. Use **⇧⌘F** for Focus mode, which hides the library and note list.

Open **Settings** with **⌘,**. Under **Writing**, adjust font, text size, spacing and line length. With **Use a comfortable line length in Focus mode** enabled, the column adapts to the window and narrows in Focus. Moving the line length slider sets a fixed preference for both views, including **Full width** at the right end. Existing widths are preserved. **Appearance** controls light or dark mode, accent color and visibility of the original Joplin tutorial notes.

Choose **Settings → Appearance → Theme** to change the workspace on this device. **Journal** pairs ruled pages with serif type. **Studio** uses rounded cards and a separate writing sheet. **Terminal** uses a compact monospaced list. **Editorial** gives headlines more space and centers the note title. **Blueprint** uses a drafting grid and outlined controls. Choose **Classic** to restore the original interface. Each design supports light, dark and system brightness. Choose the system writing font to follow the theme’s typography. Changing themes leaves your notes and exported formatting intact.

**Settings → Appearance → Notebook tree** changes the notebook rows independently of the workspace theme. **Minimalist** hides counts and uses fine branch lines. **Premium Library** enlarges your notebook covers. **Structured Explorer** highlights the selected branch and shows its path below the tree. **Native Apple** uses blue folders and a solid selection. **Color-coded** gives a top-level notebook and its descendants the same tint. Colors can repeat across branches. **Classic** keeps the original layout and is the default. This choice stays on the device. Icon styles leave your saved covers available on the notebook shelf.

Your personal top-level **Inbox** stays first in the notebook list and gallery. Other notebooks keep their saved order.

Notebook branches start folded. Click a disclosure arrow to show one level. Closing a branch folds all its descendants. Your Mac remembers open branches when you switch spaces or reopen the app. Creating a nested notebook opens the path to it. You can show or hide subnotebooks above the note list independently.

Use **Edit → Undo** (⌘Z) and **Edit → Redo** (⇧⌘Z) or the curved arrows on the formatting bar. Title and body share up to 100 steps for the open note, fewer for large notes. This includes checkboxes, formatting, attachments, tables and replacements. Reversals autosave. A new edit clears Redo. Reopening the note, loading another revision or locking the editor clears this history. The Markdown source sheet has separate Undo and Redo controls.

| Action | Where to find it |
| --- | --- |
| Search the library | **⌘G** |
| Find or replace in this note | **⌘F** or **⌘R** |
| Show or hide formatting | **Aa** or **⇧⌘A** |
| Change font or size | On the formatting bar, choose **Aa** beside Bold or **More → Formatting and editing → Font and size**. Select text first or place the caret where you want to start typing. Choose a font, a size from 8 to 96 px, or both, then click **Apply**. |
| Insert a tab | Press **Tab** in the note body or Markdown source. In a table, Tab moves to the next cell. |
| Edit a collapsible section | Backspace stops at the start of a collapsible section’s body. Return before the first title character inserts a line above the section. Return moves any title suffix into the body. Repeated Return stays inside. To continue outside, click below the section. |
| Start a bullet list | Type `-`, `+` or `*` followed by Space at the start of a line. Return adds another item. Press Return on an empty item to finish the list. |
| Apply styles, colors, lists and tables | Bottom formatting bar. **More** holds tools that do not fit. |
| Insert a note link or collapsible section | Formatting bar → **More** |
| Insert a TeX formula | **⇧⌘M** or **More → Insert → TeX formula** |
| Highlight code | Code blocks detect syntax offline. Click inside a block and choose a language beside **Leave code**, **Auto** for detection, or **Plain text** to turn colors off. Markdown fences keep their language. |
| Remove grouping | Click inside a block and choose **Remove code block**, **Remove quote** or **Ungroup section**. The text stays in the note. Undo restores the group. |
| Finish a code block | **Leave code** or **⌘Return**. Return keeps blank lines in code. |
| Open outline, backlinks and counts | **Note information** or **⇧⌘I** |
| Save a template or use one | **File → Save as Template** or **File → New from Template** |

Type `[[` and part of a note title to insert a link. Exact titles appear first. Create a linked note from a private notebook to keep the new note private. Find includes collapsed sections and temporarily opens them to show matches. Replace All includes matches in collapsed sections.

Use **More → Tools and preferences → Editor preferences** to change typing shortcuts, checklist behavior, the initial body style, photo and PDF defaults, and text spacing. **More → Tools and preferences → Arrange toolbar** changes the order of the tools. Type `/h2`, `/2x2` or `/date` in the body for quick formatting and insertion. See the [editor behavior guide](UPNOTE-EDITOR.md).

Place the cursor inside a section, quote or code block to show its **…** menu. Copy or cut the block as a unit, remove the grouping while keeping its contents, or change the background of a quote or section. To resume an earlier numbered list, put the cursor in the later list and choose **More → Continue from the list above**. Select several table cells and press Backspace to clear their contents without removing rows or columns.

Choose **Markup…** from a photo’s menu to draw on that copy in the note. **Remove markup** restores the underlying photo with any crop or rotation still applied. The original attachment stays unchanged. Use **More → Insert → Drawing** for a blank canvas. Saving inserts a PNG at the cursor. See the [editor comparison](UPNOTE-EDITOR.md) for keyboard behavior and testing limits.

In a checklist, Return creates a new unchecked item. Return on an empty item resumes normal writing. In a table, Tab and Shift+Tab move between cells. Use the cell controls to add or remove rows and columns.

In **Find and Replace**, enable **Match case** or **Whole words** to narrow matches before replacing text. Use the arrows to check matches. A single Undo reverses Replace All.

### Library and search

On Mac, pinch the trackpad, hold Shift and scroll a mouse wheel, or press Shift with plus or minus to zoom only the note title and contents. When typing, use Command with plus or minus or Shift with the numeric keypad so you can still enter `+` and `_`. Click the zoom percentage or press Command–0 to restore 100%. In **Settings → Appearance → Shift + scroll**, choose **Scroll horizontally** to use wide tables without zooming. Zoom leaves note formatting unchanged.

Toggle the sidebar with the toolbar button or **View → Toggle Sidebar**. It opens over the library in narrow windows. Use the chevrons to collapse sections and expand notebook trees. Drag pane dividers to resize, or choose **View → Reset Pane Widths**. The list’s **Sort and display notes** menu switches between previews and compact rows and sets sorting for the current notebook or tag. Pin a note to group it above others or click its star for **Quick Access**.

Search begins in the location shown in the field. Use the scope button above the results to widen a search to the space, return to the original scope or search all accessible spaces. Add **Open tasks** (`is:task`), **Attachments** (`has:attachment`), **Pinned** (`is:pinned`), **Quick Access** (`is:starred`), **Pending sync** (`is:pending`) and **Conflicts** (`is:conflict`) from the filter menu or type the tokens. Click a filter to remove it. Saved searches appear under **Smart notebooks**. If an edit removes a match, the active note stays open. Choose **Show in notebook** under **Outside these results** to reveal its location.

### Spaces, notes and notebooks

Click the space name or press **⌘J** to switch, create or rename a space. New top-level notebooks belong to the selected space. Subnotebooks inherit their parent’s space unless explicitly reassigned.

Subnotebooks appear together above the notes, with a note count for each child. Open a child to browse deeper. The arrow beside its name in the notes list returns directly to its parent, even after you open other notes. Use **Notebook actions → Hide subnotebooks** or **Show subnotebooks** to change this list independently of the sidebar. The list follows sidebar order and visibility and disappears during search.

In the editor, paste a web address or email address, or type it and press Space or Return. Links beginning with **https://**, **http://** or **www.** are recognized outside code. Click a link to open it, change its text or destination, or remove the link while retaining its text. With the cursor in a link, **⌘K** opens the editor directly.

Use **⋯** in the editor or notebook heading, or right-click the corresponding row. In a menu, Right Arrow opens a group. Left Arrow or Escape returns to the previous level.

- **Copy App Link** copies a direct link to the note or notebook. Opening it requires access to that item in LotsOfNotes.
- **Note actions → Organize** offers moving, additional notebooks, tags, protection, templates and eligible merge or Markdown source actions. **Export and print** includes publishing.
- **Notebook actions → Organize** includes rename, cover, notebook space, move and **Set as capture default** for eligible private notebooks. **Access and storage** contains offline files and local locks. **Share notebook** invites people to the notebook.
- Choose **Notebook cover** to pick a folder, notebook or landscape, or upload an image. Folders and notebooks share [16 matching colors](assets/CoverColors.png) alongside their original designs. The preview keeps transparent areas. When the app detects a white background around the subject, turn off **Remove white background** to keep it. Click **Save** to apply the preview.

To reorder notes, open a notebook and clear the search field. Choose **Note actions → Organize → Move up in notebook** or **Move down in notebook**. Pinned notes stay together at the top. The sort menu lets you switch to date or title, then return to **Use manual order**. Sorting a notebook overrides the library default. Tag sorts apply separately in each space.

Drag a note onto a notebook to move it. Option-drag or choose **Organize → Add to notebooks** for additional memberships with compatible sharing permissions. Edits update one note everywhere. Stock Joplin shows the primary notebook and may display LotsOfNotes metadata notebooks. Share through the primary notebook.

**Note actions → Open in New Window** opens a single private, writable note for editing. The app lock must be off, and the note and its parent notebooks must be unprotected. Keep notes with attachments, embedded images or formulas in the main window. The second window supports Undo, Redo, Find and Replace and follows the writing preferences. Use **Return to main window** to resume editing there. Attachment, formula and internal link insertion, notebook controls and note information require the main editor.

### Attachments

Attach a file with the paperclip. **Settings → Sync → Download attachments** defaults to **When I open a note**, including files below the visible area. You can choose **When a preview is visible** or **When I click a file**. List thumbnails use local copies.

Open **…** on a document to choose its display style. **File row** places a small thumbnail beside the name without page controls. **Preview** offers size choices in **…**. Thumbnail hides page controls. Choose **Preview** again to leave Thumbnail and restore the arrows at Medium size. Small, Medium and Large show the arrows for multipage documents. **Compact Link** fits the name on one line. **Full Filename** wraps the entire name. Drag from the dotted handle at the left of a card or preview caption. Long names shorten in the middle to keep the extension visible. The menu shows the full filename. Changing styles in a read-only note lasts only for the current view. Photos retain their image controls.

Use **… → Save attachment as…** to save a copy of the original file, even if it has no preview. Click a photo first to show its menu. Choose a destination in the save dialog. Saving a copy leaves the note and its attachment unchanged.

Click a filename to open the original, except for XPS and OXPS. **Description** reveals long captions and screenshot text separately. If a preview fails, the file stays a text link with any needed download or retry action. Once a preview succeeds, choose **Text**, **Thumbnail**, **Small**, **Medium** or **Large**. Unscaled images can show **Original**. PDFs, XPS and OXPS previews have page controls. Click below a final attachment or press Down Arrow from its controls to continue writing.

Use **Move attachment** in the file menu or activate its handle with the keyboard. Choose a cursor position, section, heading or end of the note. You can also drag a preview or its dotted handle to the blue insertion mark. Hover over a collapsed section title to open it. Drop on the title to append the attachment or point inside the section to choose the position. Press Escape to cancel or ⌘Z to undo.

XPS and OXPS previews render locally. Click the filename to enlarge the preview, show a text-only attachment inline or retry a failed preview. To open the original in another application, use **… → Open original externally…**. Joplin may warn before opening an unfamiliar extension.

Rich-text notes sync display choices for each occurrence. Read-only changes are temporary. Inline limits are 24 MiB for PDFs, 16 MiB for images, 64 MiB for XPS or OXPS and 256 KiB for text. Larger files remain available through the filename.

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

## Automatic backups on Mac

Open **Settings → Backups → Set up backups**. Use **Choose folder** to select a private local folder outside cloud storage. Confirm the displayed path, choose hourly, daily or weekly, then save. Settings shows the last run, exclusions by reason, and a suggested next step if a backup fails. Daily, attachments and an immediate first backup are selected initially. Scheduling stays off until you save a destination. To pause it, choose **Off** in **Manage backups**. **Back up now** works independently of the schedule.

The Mac app checks while open and unlocked and catches up on overdue runs at launch or when you return. Each dated folder includes eligible private and shared notebooks across spaces, including new notebooks and read-only shares, their notes, original source, tags and optionally attachments. Missing files may need to download. Locked, trashed, encrypted and conflicting notes are excluded. Notes with incomplete or inconsistent sharing information are skipped until the notebook and note agree. Restoring a shared notebook creates a private copy without collaborators or sharing permissions. Settings and credentials are excluded. Existing notebook schedules remain separate.

Use **Password protect new copies** to encrypt a backup. Choose a unique password of at least 12 characters and keep it separately. The app uses Keychain to protect the saved password for unattended runs. Earlier copies keep their original protection. Without this option the folder contains readable files. Any device restoring an encrypted copy needs the original password. Folder structure and file sizes may remain visible.

**Retention.** The newest 3, 10, 30 or 90 snapshots stay in the chosen folder. Older copies move to **Archived snapshots** and still use disk space. Check the last success and excluded count under **Backups**. A failed scheduled run retries after at least five minutes while eligible. For collections exceeding 256 MiB of note text, use individual **Notebook actions → Local backups** schedules on smaller branches.

Choose **Verify backup** to check a dated folder without importing it. The app verifies each new snapshot before publishing it and rehearses the note and notebook relationships in a disposable database. Verification checks the manifest structure and compares the original note text, Markdown and included files with their SHA-256 checksums. Only restore packages you trust. These checks detect damage but cannot authenticate who created the folder.

**Library health** checks the database, available space, missing parents and cached downloads. A changed file may be an intentional edit. Compare it with a known good copy before replacing it. Open a missing attachment to fetch it. Cache cleanup checks a limited batch of eligible old downloads with confirmed server copies. It preserves local originals and active files.

Before importing or moving a notebook to Trash, a local recovery point saves eligible active note text in the profile’s Recovery folder. It uses the library backup password when configured. These points exclude attachments, protected items, trash and conflicts. They consume local disk space. **Restore a recovery point** creates a separate private copy. Use a full backup for device loss.

If startup fails repeatedly, recovery mode pauses startup before Joplin begins synchronization. You can show local files, quit or retry. A failed upgrade can also offer the previously working release. Preserve your profile before changing app versions. No automatic downgrade occurs.

**Sync and recovery** now shows batch progress, pauses suspicious removals, offers a server comparison and keeps recent activity counts locally. Check the account and another device before approving removals. An active share or encrypted account can limit the items available for comparison. See [reliability and test coverage](RELIABILITY.md).

**Incomplete backup** means a link target or attachment could not be retrieved. The note source is preserved. Restore disconnects unavailable links, so keep earlier copies until a complete backup succeeds. Sync, download missing attachments or repair dead note links and try again. An incomplete run skips archiving. If only archiving fails, the new snapshot remains available and the next complete run retries archiving.

New packages preserve pins, Quick Access entries for included notes and notebooks, notebook covers, manual note order and notebook sort overrides. Full Mac backups group top-level notebooks from custom spaces under named private folders. This keeps imported copies together without changing your live spaces. Backups exclude device preferences, revision history, sharing permissions and credentials.

Use **Restore from folder** and select the dated folder containing **LotsOfNotes.json**. Keep the package intact. Restore verifies checksums and creates a private copy with new IDs, which can sync as new notes. The original library stays in place. If a write fails, the app attempts to roll back the new notes and notebooks. If the app quits unexpectedly, locks or detects changes to imported content, review the remaining **Restoring notes** folder. Rename it to keep that partial copy or move it to Trash before retrying the same package.

## Import from UpNote

Dated Markdown exports can include tags as a list and the original creation date. When those fields are present and valid, the importer keeps them for new notes. A missing notebook path still requires a separate source for recovery.

1. In UpNote on the Mac, finish syncing and export all notes as separate HTML files or use a dated UpNote Markdown export with its metadata. Keep the export root, space folders, filenames, assets and links together.
2. Choose **File → Import from UpNote** or **Settings → Import → Import from UpNote**. Select the top-level folder. If paths are missing, choose **Recover notebook structure**. This reads UpNote’s local notebook index on the Mac and matches it to the export. The export alone cannot reveal a missing hierarchy.
3. Compare **Before** and **After import** for a sample of the notebook paths. Open **Unfiled**, **Missing files** or **Skipped** to inspect warnings. Expand **Review individual notes** for all destinations. Check additional memberships and unresolved links. UpNote locks do not transfer. A locked or ambiguous match stays out of the recovery plan. When recovery cannot establish a placement, check the unfiled and excluded counts.
4. If you previously imported the same folder, use **Repair placement**. Matching flat notes are refiled without making duplicates. Manual moves stay in place. **Restore verified links** is a separate choice limited to bodies unchanged since conversion. Reopening recovery for the same export offers placement undo where the placement is still unchanged. Restored links remain intact.

The importer creates a private **Imported from UpNote** tree. A stopped import waits for the current note. Reselect the same source and options to continue. For ordinary Markdown batches, retry with the same files and destination to recognize completed notes.

## Sync and recovery

For the first sync after upgrading, start on the device with your preferred covers and sorting. Finish syncing there before opening the upgraded app on other devices. The app imports existing choices using a low priority so a later explicit edit or reset wins. If different devices already supplied competing local choices, reselect the desired cover or sort and sync again. Unlock protected notebooks before migrating their covers.

Covers travel through your private organization catalog, including the prepared PNG or JPEG thumbnail when you choose a photo. The original full-size file stays on the device. Stock Joplin may display extra metadata folders. Leave those folders private and intact.

1. Open **Settings → Sync**, enter your Joplin Server address, email and password, then choose **Connect to server**. After the encryption keys arrive, encrypted accounts can use **Unlock notes** with the encryption password.
2. Sync starts automatically. The default interval is five minutes while the app runs. Use **File → Sync Now** to start manually. Requests made during a manual sync share a follow-up pass for newer edits. The Mac checks for a fresh completion report from the same account before confirming success.
3. Click the toolbar status for **Sync and recovery**. Check the last successful sync and distinguish local save failures from an upload pause. Review waiting notes, use **Retry sync** after fixing the reported problem, or open **Sync settings**.
4. For saved local drafts, open **Settings → Recovery → Recover a draft**, compare the draft and current note, and use **Save copy** in a notebook with matching sharing permissions.
5. For sync conflicts, choose **Review local conflicts**, open a copy and click **Compare**. Inspect changed paragraphs and files. **Keep both** saves a separate recovered note. For compatible private versions in the same notebook and format, select **Combine both versions** and choose **Create merged copy**. The original versions remain available.

## History, locks and Trash

**Note actions → Version history** previews available Joplin revisions. Select a saved revision and choose **Compare with current note** to highlight changes. Restore a copy or replace the note. Replacement saves a checkpoint first.

Use **Note actions → Organize → Protect note** or **Notebook actions → Access and storage → Protect notebook**. A notebook lock covers its descendants. Open **Settings → Privacy → Manage access locks** to configure app protection or authenticate to review protected names and paths. Unlocking lasts until the app leaves the foreground. Removing protection leaves the item unlocked on this Mac until you protect it again. These local screen locks are separate from Joplin encryption and disk protection.

Choose **Move notebook to Trash** from the notebook menu. If blocked, expand the listed categories to review local locks, Joplin locks, encryption or permissions. Authenticate to unlock a local item, or resolve a remote restriction and sync before choosing **Check again**. Eligible notes can move separately to a private destination.

Use **Trash** to restore a note or notebook. Restore the parent notebook first when prompted. Clear any search to reveal **Empty Trash**. Check the space and counts carefully. Permanent deletions sync and affect shared notebooks.

## Sharing and publishing

1. Choose **Notebook actions → Share notebook**. Review the note count and included subnotebooks. Sharing includes attachments and future changes. Sharing a nested notebook moves it to the top level.
2. Enter the recipient’s email on the same server and review their access. When available, select **Can view** or **Can edit**. Choose **Send invitation**. If the encryption key changed, verify its fingerprint directly with the recipient before continuing.
3. The recipient syncs and opens **Invitations** in the sidebar or **Settings → Sharing** to check the sender, notebook and access before choosing **Accept** or **Decline**.

To publish one note publicly, choose **Note actions → Export and print → Publish to web**. Check server support and any existing link. Click **Publish** to create a public address. Use the same sheet to revoke it.

## Web clipper and local storage

**File → Install Web Clipper** gives you a bookmark to add to your browser. Click the bookmark while viewing a page to send a selection, article text, or the page link to LotsOfNotes. Review the text and destination notebook before saving. The clipper works locally through macOS and needs an openable installation of LotsOfNotes on the same Mac. Retry a failed clip from **Library actions** beside the space name during the same unlocked session.

Working data is under `~/Library/Application Support/LotsOfNotes/profile`. App preferences and the draft journal use the sibling `electron` directory. Spaces, memberships, templates, history, note text and attachment references synchronize through Joplin. LotsOfNotes also syncs saved searches, Quick Access stars and pins via its private organization data. Attachments added on this Mac upload with the note. Notebook covers, custom thumbnails, manual note order, and sorting choices sync between Mac build 23 and iOS build 27 or later. Pane sizes, preview visibility, and window layout stay local.

## Current boundaries

Compatible Joplin clients can also sync and share notebooks. See [release notes](RELEASE-1.1.md) for testing and sync limitations. The UpNote desktop guides describe the reference interactions. [Editor settings](https://help.getupnote.com/write-and-edit/format-your-text/line-length) · [Formatting](https://help.getupnote.com/write-and-edit/format-your-text) · [Note information](https://help.getupnote.com/write-and-edit/info-panel) · [Exporting from UpNote](https://help.getupnote.com/import-and-export/export-notes)

## Build and verification

Use `python3 scripts/verify_bundle.py` after building. The [release checklist](UPSTREAM.md) covers upstream changes, signature checks and generating an asset manifest for both apps.

Run `python3 scripts/build_mac.py` to rebuild. Tests use disposable profiles. Run `node tests/joplin-backend.cjs` (Node 24 or newer) to exercise real Joplin SQLite models and a two-profile filesystem sync. Run `node tests/privacy.cjs` for lock-policy tests. The Mac integration tests exercise the interface under `tests/`. A two-account Joplin Server session is required to confirm invitations, account-specific permissions, publishing and end-to-end encryption on your own server.


## Smart notebooks, recovery and sync activity

These features are available on Mac, iOS and Android.

- Use **Smart notebooks** in the sidebar to name a live search. For example, `tag:travel has:attachment` collects notes with both a travel tag and an attachment. Save an existing search to keep its scope. Matching notes stay in their original notebooks. Existing saved searches use this same list.
- Choose **Keep offline** on a note or notebook. Notebook pins cover subnotebooks and additional memberships. Keep the app open and connected while it downloads files. A pin protects cached files from automatic cleanup. Removing a pin restores normal retention and keeps files covered by other pins.
- Open **Sync activity** from note actions on Mac or Android, or from **Note details** on iOS. Activity is device-local. Typing bursts are grouped. The Mac reports Joplin sync records and identifies confirmed local saves when its pending state clears. A sync time does not guarantee a second device has downloaded the note.
- Use **Compare with server** on Mac or Android, or **Note details → Compare versions** on iOS, to read the configured server copy. Comparing does not overwrite the note or resolve a conflict. Compare saved versions from history. Source lines include formatting and attachment references, not the binary contents of files.
- Open portable import and choose a notebook, note or file instead of the entire backup. Notebook selections include descendants. Restore keeps parent paths, additional memberships and referenced files. An individual file opens in its own new note. Restored copies are private and receive new IDs. They can sync when uploads are enabled. Links to notes outside the selection are disconnected. Use **Verify backup** to check the entire package separately.
