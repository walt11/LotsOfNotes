# Lots of Notes for iPhone and iPad

Lots of Notes saves notes on the device and can synchronize them with a Joplin Server. Tap a writable note to start editing. A visual edit to an imported Markdown note saves rich text under its existing Joplin ID. Recently opened attachments stay available offline.

A new note opens with the keyboard ready for a title. In To-do it starts a checklist. Leaving an untouched draft discards it. Adding a tag, adding a second notebook or copying the note’s app link keeps it even if you leave it blank. A note without a title uses its first line in lists, title sorting and note pickers.

**Undo and Redo** are the curved arrows beside the paperclip. They work on the title and body, including checkbox toggles and attachments. With a hardware keyboard use ⌘Z and ⇧⌘Z. Each reversal saves like any other edit. The Markdown source sheet keeps separate controls for the draft.

Opening a note starts a new history. The rich editor retains up to 100 steps, fewer for large notes. Editing after Undo clears Redo. Use version history for earlier saved content.

When you tap near the bottom of a note, the editor scrolls the insertion point above the keyboard and formatting toolbar. You can still scroll away to read another part of the note.

## Run in Xcode

1. Extract the complete project. Keep the `app` and `ios` directories beside each other because both clients use the same editing engine.
2. Open `ios/LotsOfNotes.xcodeproj` in Xcode. Select the **LotsOfNotes** scheme and an iPhone or iPad simulator, then choose **Product → Run**. The deployment target is iOS 17.
3. For a physical device, select your Apple development team under **Signing & Capabilities** on the app, **NotesShare** and **NotesWidget** targets. Device signing requires an App Group provisioned for all three. The included group is `group.net.lotsofnotes.shared`. If your team uses a different identifier, update the entitlement and the group constants in SharedCaptureInbox.swift and WidgetNotes.swift. Choose the phone as the run destination and run the app.

This source kit includes the app and both extensions. Build with your team to install on a physical device or distribute through TestFlight. The project includes its generated scheme and embeds its JavaScript dependencies. XcodeGen is only needed after changing project.yml.

## Pull to sync and copy links

Pull down from the top of the Library, a note list, or the notebook grid to run a Joplin sync. With no server connected, this opens Settings. The refresh spinner waits for the current sync to finish. A short message confirms the result or shows pending changes and conflicts.

Long-press a note or notebook and tap **Copy App Link**. You can also use **Note actions** in the editor or **List options → Notebook actions** inside a notebook. Paste the link into another note or an app that accepts custom URLs. Tapping it opens Lots of Notes in the correct space. The link keeps working after a rename and contains only the item type and ID. The receiving device must already have access to the item. Sync that device first if the item is new. Locked content still requires authentication.

## Lists and checklists

From **List options → Sort notes**, choose a field and direction in a notebook or tag. Each notebook remembers its own choice. Tags remember their sort separately in each space. Use **Use default sort** to follow the library setting again. If the notebook has a synced arrangement, **Use manual order** restores it. Sorting by date or title on one device leaves that arrangement intact.

Note lists show the title and date together, with up to one line of preview underneath. The current notebook name is omitted from its own note list. Choose **List options → Select notes** to move, tag or trash several notes together. Tap **Undo** to bring back the most recent group. If a note appears in several notebooks, the app asks before moving it to Trash everywhere. For a single note in a secondary notebook, choose **Remove from This Notebook** to keep the note elsewhere. You can restore a trashed note in any of its spaces. Only the primary notebook’s space includes it in **Empty Trash**.

For a single line at standard text sizes, choose **List options → Use compact list**. **Show note previews** restores previews. Tap **Notebooks** for a grid of covers. Tap the chevron beside a notebook to open or close its branch. Use **+** for a top-level notebook or long-press a parent and choose **New subnotebook**.

Tap the magnifying glass beside **Notebooks** to find a notebook by name. Matches appear with their parents. Closing the filter restores the branches you had open. Opening a note from a search reveals its notebook in the Library while preserving the search.

In a narrow iPad sidebar, choose **Filter notebooks** from the **…** menu instead.

Tap **…** beside **Notebooks** to expand or collapse all branches, toggle note counts or change the sort order. Close any notebook filter and choose **Arrange…**, which turns on manual order. Drag the handles within a group, then tap **Done**. Subnotebooks stay with their parent. Manual order syncs with the library. Each device remembers your choice of alphabetical or manual order for each space.

Long-press a notebook and tap **Change cover**. Tap a folder, notebook or landscape to use it. Folders and notebooks share [16 matching colors](../assets/CoverColors.png) alongside their original designs. To use your own image, tap **Choose a photo**. The preview keeps transparency and offers **Remove white background** when it detects white around the subject. Tap **Use photo** to apply it. Covers are local to this device.

The formatting bar starts with text style, Bold, Italic, bullets, checklist and the paperclip. Swipe across it for numbering, underline, colors, tables, links and **More**. The fixed button at the right hides the keyboard. A shadow at either edge indicates more tools in that direction. Tap the paperclip to choose a file, take a photo, open the photo library, scan a document or draw. Cancel returns to the previous insertion point. The top row contains Find, Note information and one Note actions menu (…). The lower status row appears for messages and code block controls. An inline save warning clears after the latest edit saves successfully. Other warnings stay visible.

Code blocks highlight syntax offline as you type. Tap inside a block and use the menu beside **Leave code** to choose a language, switch back to **Auto**, or turn off colors with **Plain text**. Markdown fences keep their language.

In the visual editor, Return creates another task. Backspace on an empty task or deleting the last text in a simple task leaves a regular typing line. Deleting part of a label keeps the checkbox and its checked state.

## Markdown and collapsible sections

Choose **List options → Import, export and merge → Import Markdown** to open one or more UTF-8 `.md` or `.markdown` files. Each becomes a new note titled from its filename. Imports from a notebook go there. Other lists use the private Inbox. The file limit is 16 MiB each and 64 MiB per selection. **List options → New from… → Import files** still adds files as attachments.

Choose **Note actions → Export → Markdown only** to share one note. Use **Export notes… → Markdown only** from a list for a ZIP with one file per note. Markdown notes export their stored source. Rich-text notes are converted, so some styling and merged cells may change. Attachment references remain linked to the Joplin library. Use HTML for downloaded attachments.

Insert a collapsible section with **More → Collapsible section** in the formatting toolbar. Enter a title and press Return to type in the content field. Tap the chevron to collapse or expand the section. Placeholder text is excluded from saves and exports.

## Portable export and restore

Choose **Markdown with files and folders (ZIP)** from the note export menu or turn on **Markdown with files and folders** in **Export notes**. A notebook with no active search offers **Include nested notebooks**. This makes an unencrypted ZIP of private notes, source, tags, notebook paths, memberships, original files, note dates and Joplin task data. Older packages without the optional dates and task fields remain readable. Missing bytes must download successfully. Locked or shared items and conflicts require separate review.

In Files, extract the ZIP. Choose **Import portable folder** and select the folder containing LotsOfNotes.json. A Mac portable folder works directly. Check the counts and choose **Import into a new notebook**. Verified copies get new IDs and sync through your connected account. Outside links are disconnected. Restore only trusted packages. For edited Markdown use the ordinary file importer. A ZIP is limited to less than 4 GiB per entry and overall, and 65,535 files. For either platform, use smaller packages if note source exceeds 256 MiB total, an individual text file exceeds 64 MiB or the manifest exceeds 16 MiB.

## Recovery, search and capture

Tap an empty Recent notes or Single note widget to open widget setup. App lock hides note content in both widgets. The Share extension keeps the private destination separate from the item summary and warnings. To protect notebook names, a custom destination is identified by its setting. Confirm the actual notebook in **Settings → Capture**.

- Open **Sync and recovery** to review changes, source drafts and local conflict copies. **Keep both** creates separate notes. Eligible private conflicts can also be combined in a third note. A local draft moves to recoverable Trash only after confirmation of the unchanged merged note and files. If versions change first, compare them again.
- Local access protection and Joplin locks have different remedies. Authenticate locally for a device lock. For a Joplin lock, unlock or decrypt in Joplin and sync. If deletion is blocked, **Move eligible notes** leaves protected items where they are.
- Set a private capture destination for each space and a widget destination in Settings. Check the capture inbox for failures and retry. Use the list search filters for attachments, open tasks, conflicts, pending uploads, pinned notes (`is:pinned`) or Quick Access (`is:starred`). You can also search by attachment filename.
- Give a saved search a name to keep its scope and query together. Long-press a saved search to rename it. A name must be unique within its space.
- When a note or notebook moves away from a protected parent, the device retains its lock. Authenticate to remove it intentionally.
- **Keep offline** tracks missing files and retries downloads. **Wi-Fi only for attachments** applies to uploads and downloads. Leave the app open on Wi-Fi until downloads finish if you need the files offline.

## Write and sync

The editor’s Find button searches the current note. Use the up and down arrows to step through matches. Close Find with ×. Changing the query clears a stale **No match** message.

If a restored library does not match the saved Joplin account, the app pauses sync. Sign in again with the original account in Sync Settings. The app verifies uploads before clearing them from the queue when the server only supplies a date or a weak revision check.

Open **Settings → Joplin Server** in the library sidebar. Enter the server’s HTTPS base address and the email and password for your Joplin account. Joplin Server ends each session after 12 hours, so the app keeps the password in this device's Keychain and signs in again by itself. Signing out removes it. Notes save locally as you type. The app reopens where you left it, including the open note and how far down you were. While the app is open, it syncs as soon as you leave a note you changed, or 15 seconds after your last edit, checks when returning to the foreground, sends waiting edits when the connection returns, and checks every five minutes. When you leave the app, it uses the short time iOS allows to upload waiting edits. Anything left uploads the next time you open it. Sync brings in attachment metadata. Opening a note downloads all its attached files, including filename-only links. Turn off **Settings → Attachments → Download when opening a note** to fetch files by tapping them. Synced copies become eligible for background cleanup after the selected retention period (seven days by default) without use. iOS chooses when to run background refresh. The app also checks while open. Opening the note again can download an offloaded file. Pending uploads and files in an open note stay on the device.

The attachment display menu appears only after the file renders successfully. A file without a working preview appears as a filename link. Download and retry actions remain available when needed.

Tap below the last image, PDF, or filename to continue a note. With a hardware keyboard, Down Arrow from the final attachment moves to the typing line. The line is excluded from the saved note until used.

For notebook sharing, open a notebook’s actions and choose **Share notebook**. The owner can invite or remove members. Accounts that support share permissions can choose edit or view access. Recipients find invitations under **Settings → Notebook invitations**.

Personal accounts already using Joplin’s native encryption support master-password unlock for notes and attachments. Older encryption methods and encrypted notebook invitations require the official Joplin client. When another client edits a note concurrently, the app checks versions before uploading and preserves detected conflicts. The app uses a strong ETag or Last-Modified value when available. Otherwise it compares the item immediately before writing and checks the result before clearing the pending edit. This leaves a short window for simultaneous edits on servers without conditional writes. If a change remains pending, use **Settings → Sync and recovery → Retry sync**.

If one item cannot sync, the rest continue. **Settings → Sync and recovery** lists the item and the reason under **Needs attention**. This includes damaged items on the server, which the app checks again at each sync.

While your account uses encryption, shared notebooks are view-only in this app. Edit them in Joplin. The app never uploads unencrypted changes from an encrypted account. The encryption key stays in memory until you close the app or choose **Lock encryption keys**, so App Lock does not interrupt sync. Locking one note or notebook hides it without locking the rest of the app.

To leave an account, open **Settings → Joplin Server**. **Sign out** keeps your notes on the device, and only the same account can reconnect to them. To use a different account, choose **Remove notes and sign out**. This deletes the notes, history and waiting changes on the device and leaves your server unchanged.

## Verification and coverage

The Xcode scheme includes isolated interface tests under UITests. Tests use a disposable local library. Host checks under Tests exercise the offline store, sync, encryption, share sheet and library navigation. The feature checklist records available features and remaining differences from UpNote. [Feature checklist](FEATURES.md)
