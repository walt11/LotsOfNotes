# LotsOfNotes for iPhone and iPad

LotsOfNotes saves notes on the device and can synchronize them with a Joplin Server. Tap a writable note to start editing. A visual edit to an imported Markdown note saves rich text under its existing Joplin ID. Recently opened attachments stay available offline.

Your personal top-level **Inbox** stays first in the notebook list. Hiding it in the sidebar organizer still works. Other notebooks keep their saved order.

To format part of a note, select text and tap **Aa** on the formatting bar. Swipe the bar sideways if needed. Choose a font, a size from 8 to 96 px, or both, then tap **Apply**. With no selection, the choice applies when you start typing. **Settings → Writing** controls the default reading and writing style on this device.

Backspace stops at the start of a collapsible section’s body. Return before the first title character inserts a line above the section. Return moves any title suffix into the body. Repeated Return stays inside. To continue outside, tap below the section.

Type `[[` and part of a note title to insert a link. Exact titles appear first. Create a linked note from a private notebook to keep the new note private. Find includes collapsed sections and temporarily opens them to show matches. Replace All includes matches in collapsed sections.

Use **More → Tools and preferences → Editor preferences** to change typing shortcuts, checklist behavior, the initial body style, photo and PDF defaults, and text spacing. **More → Tools and preferences → Arrange toolbar** changes the order of the tools. Type `/h2`, `/2x2` or `/date` in the body for quick formatting and insertion. See the [editor behavior guide](../UPNOTE-EDITOR.md).

Place the cursor inside a section, quote or code block to show its **…** menu. Copy or cut the block as a unit, remove the grouping while keeping its contents, or change the background of a quote or section. To resume an earlier numbered list, put the cursor in the later list and choose **More → Continue from the list above**. Select several table cells and press Backspace to clear their contents without removing rows or columns.

Choose **Markup…** from a photo’s menu to draw on that copy in the note. **Remove markup** restores the underlying photo with any crop or rotation still applied. The original attachment stays unchanged. Use **More → Formatting and editing → Find and replace** for a selection of matches or all matches in the current note. See the [editor comparison](../UPNOTE-EDITOR.md) for keyboard behavior and testing limits.

Type `-`, `+` or `*` followed by Space at the start of a line for a bullet list.

Choose **Settings → Appearance → Theme** to change the workspace on this device. **Journal** pairs ruled pages with serif type. **Studio** uses rounded cards and a separate writing sheet. **Terminal** uses a compact monospaced list. **Editorial** gives headlines more space and centers the note title. **Blueprint** uses a drafting grid and outlined controls. Choose **Classic** to restore the original interface. Each design supports light, dark and system brightness. Choose the system writing font to follow the theme’s typography. Changing themes leaves your notes and exported formatting intact.

In the sidebar, tap a notebook’s arrow to show its immediate children. Closing a branch folds the levels below it. This device remembers open branches across launches and space changes. New branches start closed. Creating a subnotebook reveals the path to it.

Subnotebooks appear together above the notes, with a note count for each child. Open a child to browse deeper, or use Back to return. Use **List options → Hide subnotebooks** or **Show subnotebooks** to change this list independently of the sidebar. The list follows sidebar order and visibility and disappears during search.

In the editor, paste a web address or email address, or type it and press Space or Return. Links beginning with **https://**, **http://** or **www.** are recognized outside code. Tap a link to open it, change its text or destination, or remove the link while retaining its text. With the cursor in a link, **⌘K** opens the editor directly.

**Settings → Appearance → Notebook tree** changes the notebook rows independently of the workspace theme. **Minimalist** hides counts and uses fine branch lines. **Premium Library** enlarges your notebook covers. **Structured Explorer** highlights the selected branch and shows its path below the tree. **Native Apple** uses blue folders and a solid selection. **Color-coded** gives a top-level notebook and its descendants the same tint. Colors can repeat across branches. **Classic** keeps the original layout and is the default. This choice stays on the device. Icon styles leave your saved covers available on the notebook shelf.

**Undo and Redo** are the curved arrows beside the paperclip. They work on the title and body, including checkbox toggles and attachments. With a hardware keyboard use ⌘Z and ⇧⌘Z. Each reversal saves like any other edit. The Markdown source sheet keeps separate controls for the draft.

Opening a note starts a new history. The rich editor retains up to 100 steps, fewer for large notes. Editing after Undo clears Redo. Use version history for earlier saved content.

When you tap near the bottom of a note, the editor scrolls the insertion point above the keyboard and formatting toolbar. You can still scroll away to read another part of the note.

## Media in notes

Use the paperclip and choose a file to attach audio or video. Tap Play on a downloaded attachment. Tap **1×** to change speed or drag the timeline to seek. Keep the note open to listen in the background. Closing or locking the note stops playback.

For audio, choose **… → Compact** for a play/pause button beside the filename and attachment menu. Switch back to **Player** to see the timeline without interrupting playback.

Open an audio or video attachment’s **…** menu and choose **Text link** to show only the filename and attachment controls. Tap the filename to play it temporarily, then choose **Hide player**. Choose **… → Player** to keep the controls visible. In a read-only note, changes last only for that view.

AMR narrowband and wideband recordings (including .amr and .awb) play offline after download. The player decodes a temporary copy on the device and keeps the original attachment intact. Decoded AMR audio is limited to 96 MiB, approximately 104 minutes for narrowband and 52 minutes for wideband. Use the attachment menu to save longer recordings.

Use **↶10** and **10↷** to skip ten seconds in either direction. Tap a point on the audio waveform to jump there. **Mute** silences the player and **Unmute** restores the previous volume.

For a local audio or video attachment, choose **Repeat → Entire file** to keep playing it. To review a passage, start playback, pause at the beginning of the passage, and choose **Repeat → Set start**. Move the timeline forward at least half a second and choose **Set end**. Press Play if paused. Choose **Off** to continue normally. Moving the timeline outside the selected passage also ends the loop. Repeat settings clear when you close the player.

Open the editor’s **More formatting (…)** menu and select **Record voice memo**. Use **Pause** and **Resume** to take a break without adding silence. Choose **Stop & attach** to keep the memo. Leaving the app during capture discards the unfinished recording. Choose **Video link** for an online YouTube or Vimeo player. See [media support and size limits](../README.md#play-media-and-record-voice-memos).

## Resize table columns

In a writable note, drag the right edge of a cell with your mouse. On a touchscreen, tap a cell and drag the handle on its right edge. The guide shows the new width. Release to save, or use Undo to restore the previous width. Scroll horizontally inside a wide table to see the other columns.

Choose **Table → Reset column widths** to restore automatic sizing. In a merged cell the handle adjusts the last column it covers. Plain Markdown tables cannot store column widths. Resizing uses the rich editor’s usual conversion to HTML.

## Run in Xcode

1. Extract the complete project. Keep the `app` and `ios` directories beside each other because both clients use the same editing engine.
2. Open `ios/LotsOfNotes.xcodeproj` in Xcode. Select the **LotsOfNotes** scheme and an iPhone or iPad simulator, then choose **Product → Run**. The deployment target is iOS 17.
3. For a physical device, select your Apple development team under **Signing & Capabilities** on the app, **NotesShare** and **NotesWidget** targets. Device signing requires an App Group provisioned for all three. The included group is `group.net.lotsofnotes.shared`. If your team uses a different identifier, update the entitlement and the group constants in SharedCaptureInbox.swift and WidgetNotes.swift. Choose the phone as the run destination and run the app.

This source kit includes the app and both extensions. Build with your team to install on a physical device or distribute through TestFlight. The project includes its generated scheme and embeds its JavaScript dependencies. XcodeGen is only needed after changing project.yml.

## Pull to sync and copy links

Pull down from the top of the Library, a note list, or the notebook grid to run a Joplin sync. With no server connected, this opens Settings. The refresh spinner waits for the current sync to finish. A short message confirms the result or shows pending changes and conflicts.

Long-press a note or notebook and tap **Copy App Link**. You can also use **Note actions** in the editor or **List options → Notebook actions** inside a notebook. Paste the link into another note or an app that accepts custom URLs. Tapping it opens LotsOfNotes in the correct space. The link keeps working after a rename and contains only the item type and ID. The receiving device must already have access to the item. Sync that device first if the item is new. Locked content still requires authentication.

## Lists and checklists

From **List options → Sort notes**, choose a field and direction in a notebook or tag. Each notebook remembers its own choice. Tags remember their sort separately in each space. Use **Use default sort** to follow the library setting again. If the notebook has a synced arrangement, **Use manual order** restores it. Library, notebook and per-space tag sort choices sync across devices. Sorting by date or title preserves the manual arrangement. Choose **Arrange manually** to change the order on both iOS and Mac. Compact list and note preview preferences stay on this device.

Note lists show the title and date together, with up to one line of preview underneath. The current notebook name is omitted from its own note list. For a single line at standard text sizes, choose **List options → Use compact list**. **Show note previews** restores previews. The library tree keeps its expandable hierarchy and notebook counts. Tap Notebooks for a grid of covers.

Long-press a notebook and tap **Change cover**. Tap a folder, notebook or landscape to use it. Folders and notebooks share [16 matching colors](../assets/CoverColors.png) alongside their original designs. To use your own image, tap **Choose a photo**. The preview keeps transparency and offers **Remove white background** when it detects white around the subject. Tap **Use photo** to apply it. Built-in choices and prepared photo thumbnails sync through the private organization catalog with Mac build 23 and iOS build 27 or later. The original full-size file stays on your device. On upgrade, sync the device with your preferred settings first. Unlock protected notebooks to include their covers.

Swipe horizontally across the formatting bar to reach text styles, colors, tables, links and **More**. The list and checklist buttons sit next to the paperclip. Tap the paperclip to choose a file, take a photo, open the photo library, scan a document or draw. Cancel returns to the previous insertion point. The top row contains Find, Note information and one Note actions menu (…). The lower status row appears for messages and code block controls. An inline save warning clears after the latest edit saves successfully. Other warnings stay visible.

Code blocks highlight syntax offline as you type. Tap inside a block and use the menu beside **Leave code** to choose a language, switch back to **Auto**, or turn off colors with **Plain text**. Markdown fences keep their language. **Remove code block** converts the contents to body text and keeps indentation. Quotes and collapsible sections offer **Remove quote** and **Ungroup section**.

In the visual editor, Return creates another task. Deleting a label keeps the checkbox and its checked state. Backspace at the start of the task converts it to ordinary text.

## Markdown and collapsible sections

Choose **Import Markdown** from the note list menu to open one or more UTF-8 `.md` or `.markdown` files. Each becomes a new note titled from its filename. Imports from a notebook go there. Other lists use the private Inbox. The file limit is 16 MiB each and 64 MiB per selection. **Capture → Import files** still adds files as attachments.

Choose **Note actions → Export → Markdown only** to share one note. Use **Export notes… → Markdown only** from a list for a ZIP with one file per note. Markdown notes export their stored source. Rich-text notes are converted, so some styling and merged cells may change. Attachment references remain linked to the Joplin library. Use HTML for downloaded attachments.

Insert a collapsible section with **More → Collapsible section** in the formatting toolbar. Enter a title and press Return to type in the content field. Tap the chevron to collapse or expand the section. Placeholder text is excluded from saves and exports.

## Portable export and restore

Choose **Markdown with files and folders (ZIP)** from the note export menu or turn on **Markdown with files and folders** in **Export notes**. A notebook with no active search offers **Include nested notebooks**. This makes a ZIP of private notes, source, tags, notebook paths, memberships, original files, note dates and Joplin task data. Older packages without the optional dates and task fields remain readable. Missing bytes must download successfully. Locked or shared items and conflicts require separate review.

For password protection, turn on **Encrypt backup** before export. Choose a unique password of at least 12 characters and save it separately. The app encrypts the contents of each file, including the manifest. The ZIP still exposes folder names, filenames and file sizes. iPhone supports encrypted files up to 64 MiB each. The app checks every package before sharing and tests a restore in an isolated library on the first export and the next export after a week.

In Files, extract the ZIP. Choose **Import portable folder**, enter the password if encrypted, and select the folder containing LotsOfNotes.json. A Mac portable folder works directly. **Verify backup** restores included files into a temporary offline library, reopens it and checks note and attachment contents. It leaves the live library unchanged. Review any warnings about missing files or disconnected links. A checksum match cannot recover excluded files or authenticate the source. New packages preserve pins, Quick Access, covers, manual note order and per-notebook sorts. Import preserves existing long notebook and tag names. Check the counts and choose **Import into a new notebook**. Verified copies get new IDs and sync through your connected account. Outside links are disconnected. Restore only trusted packages. For edited Markdown use the ordinary file importer. A ZIP is limited to less than 4 GiB per entry and overall, and 65,535 files. For either platform, use smaller packages if note source exceeds 256 MiB total, an individual text file exceeds 64 MiB or the manifest exceeds 16 MiB.

## Recovery, search and capture

Touch and hold a Home Screen widget and choose **Edit Widget**. Each copy has its own **Text size**. On **Single note**, turn off **Show title** for more space. A title-only note still shows its title, and a repeated first line appears only once. On **Recent notes**, choose **Number of notes** from one to four. Choosing one or two gives long titles room to wrap in the medium widget.

On the Home Screen, tap the checkbox beside a task in **Single Note** to complete or reopen it. Tap the text to open the full note. The app checks the note revision and widget access before each save. If the note changed, wait for the widget to refresh before tapping again. Only editable checklist rows have buttons. The app saves changes through its usual note and sync queue.

For a checklist, turn on **Edit Widget → Hide completed tasks** to leave more space for open tasks. This filters checked rows in that widget’s preview only. Another widget can show the same note with all tasks visible.

To display different notes, open **Settings → Widgets → Notes available to widgets** and select the notes you want to allow. Search by title or notebook, or tap **Allowed** to review existing choices. The widget picker shows edit dates for matching titles. Touch and hold each **Single Note** widget, choose **Edit Widget → Note**, and search for a title. Tapping the widget opens its chosen note. **App default** follows **Default note** in Settings, including on existing widgets with no individual selection.

**Single Note** shows heading levels, styled text, highlights, list indentation, quotes and code. Text scales with the widget’s text size and Dynamic Type. Colors adjust for contrast. Links are styled for recognition and open the note. The widget does not load remote resources or display full attachment previews.

The default and each additional allowed note supply up to 720 characters of formatted text to the protected widget snapshot. Removing access, locking, deleting or sharing a chosen note makes it unavailable on the next widget refresh. The widget keeps its selection so it cannot unexpectedly show the default instead. Recent Notes shares one list filter and only displays titles.

Single Note and Recent Notes keep their last successful timeline until the app requests an update or iOS requests a fresh preview. Edits, sync changes, widget access changes and unlock recovery trigger updates. If a protected preview cannot be read, the widget retries twice before showing **Waiting for notes**. It then requests an automatic retry after one minute. iOS controls the actual timing. Opening the app also requests a refresh. **Notes are hidden** indicates an explicit privacy lock.

Tap an empty Recent notes or Single note widget to open widget setup. App lock hides note content in both widgets. The Share extension keeps the private destination separate from the item summary and warnings. To protect notebook names, a custom destination is identified by its setting. Confirm the actual notebook in **Settings → Capture**.

- Open **Sync and recovery** to review changes, source drafts and local conflict copies. **Keep both** creates separate notes. Eligible private conflicts can also be combined in a third note. A local draft moves to recoverable Trash only after confirmation of the unchanged merged note and files. If versions change first, compare them again.
- Local access protection and Joplin locks have different remedies. Authenticate locally for a device lock. For a Joplin lock, unlock or decrypt in Joplin and sync. If deletion is blocked, **Move eligible notes** leaves protected items where they are.
- Set a private capture destination for each space and a widget destination in Settings. Check the capture inbox for failures and retry. Use the list search filters for attachments, open tasks, conflicts, pending uploads, pinned notes (`is:pinned`) or Quick Access (`is:starred`). You can also search by attachment filename.
- Save a search as a smart notebook to keep its scope and query together. Long-press a smart notebook to edit its rules or name. A name must be unique within its space.
- When a note or notebook moves away from a protected parent, the device retains its lock. Authenticate to remove it intentionally.
- **Keep offline** tracks missing files and retries downloads. **Wi-Fi only for attachments** applies to uploads and downloads. Leave the app open on Wi-Fi until downloads finish if you need the files offline.

## Sync health and safe startup

Open **Sync and recovery** for progress, automatic retries, the last complete sync and the last 30 local attempts. Estimates cover the current page when the server has more pages. The history keeps counts and fixed labels, without note contents, account names or server errors. **Compare entire library with server** restarts the server scan while preserving pending edits. It reads changes and sends queued edits through normal sync. If a scan stops, completed pages and outstanding comparisons are retained. A page with a deferred deletion may be replayed.

A large removal or an apparently empty server pauses sync before deletion. Check the account, another device and your backups before choosing **Review removal**. Approval applies once to the reviewed versions. An intervening edit can require another review. Eligible independent title and body edits merge automatically. Overlapping edits still need review.

**Check local database** checks SQLite integrity and the IDs in the local upload queue. Database snapshots precede major imports, migrations, updates and confirmed large removals. **Add snapshot versions to note history** restores older text to the history of eligible existing private notes without rolling back credentials or sync state. A local snapshot does not replace a portable backup. Keep a separate backup of notes and attachments before deleting anything.

**Check and repair cached attachments** checks readable local files against their recorded size and digest. Older files get a digest when first checked. The app retries damaged files through Joplin and keeps unsent files safe. Intentionally offloaded files download on demand. After two interrupted launches, **Safe mode** pauses startup, background sync and cleanup. Keep the app installed to preserve local edits. App Store and TestFlight control which signed versions can be installed.

## Write and sync

The editor’s Find button searches the current note. Use the up and down arrows to step through matches. Close Find with ×. Changing the query clears a stale **No match** message.

If a restored library does not match the saved Joplin account, the app pauses sync. Sign in again with the original account in Sync Settings. The app verifies uploads before clearing them from the queue when the server only supplies a date or a weak revision check.

Open **Settings → Joplin Server** in the library sidebar. Enter the server’s HTTPS base address and the email and password for your Joplin account. For optional session renewal, turn on **Remember on this device** when signing in. Existing users can choose **Sign in again** to enable it. The server password is kept only in the device Keychain. A failed session check permits one automatic sign-in and a fresh sync with the original account. A valid session with denied access does not trigger a login. Turn off automatic sign-in in the same settings to remove the saved password.

Notes save locally as you type. While the app is open, it schedules sync after edits and checks every five minutes. Low Power Mode spaces idle checks fifteen minutes apart. Returning within a minute of a completed check skips a repeat request unless changes are waiting or an error needs a retry. Pull to refresh at any time.

When you leave the app, it asks iOS for time to finish the current sync or send queued edits. It also requests a later network-connected background check. iOS decides when it runs. If a transfer is interrupted, completed pages and pending edits stay on the device. Reopen the app to resume. After a restart, encrypted libraries may require you to unlock the keys first.

Paused edits remain visible in **Sync and recovery**. They do not trigger an immediate background upload on their own. If the connection drops or a gateway times out, the app can retry an interrupted read once. If the server sends an incomplete list of changes, sync stops before sending edits. Retry after the server recovers. Your queued edits stay on the device.

Sync brings in attachment metadata. Opening a note downloads all its attached files, including filename-only links. Turn off **Settings → Attachments → Download when opening a note** to fetch files by tapping them. Synced copies become eligible for background cleanup after the selected retention period (seven days by default) without use. iOS chooses when to run background refresh. The app also checks while open. Opening the note again can download an offloaded file. Pending uploads and files in an open note stay on the device.

Open **…** on a document to choose its display style. **File row** places a small thumbnail beside the name without page controls. **Preview** offers size choices in **…**. Thumbnail hides page controls. Choose **Preview** again to leave Thumbnail and restore the arrows at Medium size. Small, Medium and Large show the arrows for multipage documents. **Compact Link** fits the name on one line. **Full Filename** wraps the entire name. Drag from the dotted handle, or choose **Move attachment** to place the item at the cursor, at either end of the note, after a heading or inside a section. Long names shorten in the middle to keep the extension visible. The menu shows the full filename. Changing styles in a read-only note lasts only for the current view. Photos retain their image controls.

Select a downloaded photo in a writable note and choose **… → Crop & Rotate**. Drag a corner to crop or drag inside the frame to reposition it. Rotate in quarter turns. **Save** applies the framing to this placement only. Reopen the editor to adjust it, or choose **Revert to original** from the photo menu. **Save edited copy** exports the visible area and **Save original** exports the unchanged attachment.

The note stores the framing alongside its original photo reference. The full attachment stays available to everyone with access to the note. Older clients and Markdown exports may show the entire picture. For sensitive photos, use an edited copy in a separate note before sharing. Previously flattened edits cannot recover pixels missing from the attached file.

Use **… → Save to Files…** on an attachment to save a copy of the original. Tap a photo first to reveal its menu. If needed, the app downloads the original before displaying the Files picker. Choose **On My iPhone** or **On My iPad** for a device-local copy. This works even when the file has no inline preview.

The attachment size menu appears only after the file renders successfully. A file without a working preview appears as a filename link. Download and retry actions remain available when needed.

Tap an image to show its dotted drag handle. Drag the handle to the blue insertion mark. Hold it over a collapsed section title to open the section, then release on the title to append it or inside the body to place it. Other files have a handle beside the filename. Undo restores the original position.

XPS and OXPS attachments up to 64 MiB can be paged through inline. The editor reads the archive index and the parts needed for each page in small chunks. Rendering is local and supports text, simple vector paths and embedded JPEG or PNG images. The renderer resolves packaged shape dictionaries and decodes layered images one at a time. If a page fails, the previous preview remains visible. Tap the same arrow to retry.

Tap below the last image, PDF, or filename to continue a note. With a hardware keyboard, Down Arrow from the final attachment moves to the typing line. The line is excluded from the saved note until used.

For notebook sharing, open a notebook’s actions and choose **Share notebook**. The owner can invite or remove members. Accounts that support share permissions can choose edit or view access. Recipients find invitations under **Settings → Notebook invitations**.

Personal accounts already using Joplin’s native encryption support master-password unlock for notes and attachments. Older encryption methods and encrypted notebook invitations require the official Joplin client. When another client edits a note concurrently, the app checks versions before uploading and preserves detected conflicts. The app uses a strong ETag or Last-Modified value when available. Otherwise it compares the item immediately before writing and checks the result before clearing the pending edit. This leaves a short window for simultaneous edits on servers without conditional writes. If a change remains pending, use **Settings → Sync and recovery → Retry sync**.

If one item cannot sync, the rest continue. **Settings → Sync and recovery** lists the item and the reason under **Needs attention**. This includes damaged items on the server, which the app checks again at each sync.

For a rejected note upload, choose **Clear error and resync** under **Needs attention** or **Waiting to upload**. This rebuilds the pending edit with the same note ID and checks the server for competing changes. If the server still refuses the update and the last synced version is unchanged, choose **Sync edits as a new note** to upload a separate recovered copy in the same notebook. Existing links point to the original. Check that the recovered copy syncs before making further edits. You can pause retries for that edit. Editing the note again or choosing **Resume and sync** retries the upload on sync. If the note has an unchanged server baseline, **Keep local draft and restore server version** preserves your edits in **Conflicts and failed edits** and restores the original from the server. Review the draft before choosing to keep both copies. For rejected uploads, the entry includes the HTTP status, local time and an explanation when the server gives a recognized reason. Unknown response text is kept out of the UI because it can contain private data. Use the timestamp to locate the matching server log entry. Shared notes carry their sharing ID inside the serialized item. Only binary attachment uploads send a sharing ID in the URL.

While your account uses encryption, shared notebooks are view-only in this app. Edit them in Joplin. The app never uploads unencrypted changes from an encrypted account. The encryption key stays in memory until you close the app or choose **Lock encryption keys**, so App Lock does not interrupt sync. Locking one note or notebook hides it without locking the rest of the app.

To leave an account, open **Settings → Joplin Server**. **Sign out** keeps your notes on the device, and only the same account can reconnect to them. To use a different account, choose **Remove notes and sign out**. This deletes the notes, history and waiting changes on the device and leaves your server unchanged.

## Verification and coverage

The Xcode scheme includes isolated interface tests under UITests. Tests use a disposable local library. Host checks under Tests exercise the offline store, sync, encryption, share sheet and library navigation. The feature checklist records available features and remaining differences from UpNote. [Feature checklist](FEATURES.md)
