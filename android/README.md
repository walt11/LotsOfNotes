# LotsOfNotes for Android

This is a development build for Android 10 and later with a current Android System WebView. It has a separate application ID, `net.lotsofnotes.android`. Build 16 uses version name 1.1. No Play Console release or production signing identity is configured.

Your personal top-level **Inbox** stays first in the notebook list. Hiding it in the sidebar organizer still works. Other notebooks keep their saved order.

To format part of a note, select text and tap **Aa** on the formatting bar. Swipe the bar sideways if needed. Choose a font, a size from 8 to 96 px, or both, then tap **Apply**. With no selection, the choice applies when you start typing. **Settings → Writing** controls the default reading and writing style on this device.

Backspace stops at the start of a collapsible section’s body. Return before the first title character inserts a line above the section. Return moves any title suffix into the body. Repeated Return stays inside. To continue outside, tap below the section.

Type `[[` and part of a note title to insert a link. Exact titles appear first. Create a linked note from a private notebook to keep the new note private. Find includes collapsed sections and temporarily opens them to show matches. Replace All includes matches in collapsed sections.

Use **More → Tools and preferences → Editor preferences** to change typing shortcuts, checklist behavior, the initial body style, photo and PDF defaults, and text spacing. **More → Tools and preferences → Arrange toolbar** changes the order of the tools. Type `/h2`, `/2x2` or `/date` in the body for quick formatting and insertion. See the [editor behavior guide](../UPNOTE-EDITOR.md).

Place the cursor inside a section, quote or code block to show its **…** menu. Copy or cut the block as a unit, remove the grouping while keeping its contents, or change the background of a quote or section. To resume an earlier numbered list, put the cursor in the later list and choose **More → Continue from the list above**. Select several table cells and press Backspace to clear their contents without removing rows or columns.

Choose **Markup…** from a photo’s menu to draw on that copy in the note. **Remove markup** restores the underlying photo with any crop or rotation still applied. The original attachment stays unchanged. Use **More → Formatting and editing → Find and replace** for a selection of matches or all matches in the current note. See the [editor comparison](../UPNOTE-EDITOR.md) for keyboard behavior and testing limits.

Type `-`, `+` or `*` followed by Space at the start of a line for a bullet list.

## Automatic sync

With background sync enabled, Android schedules periodic checks when a network is available and the battery is above its low threshold. Quick app switches skip a repeat check within one minute of success. New edits, failed checks and manual refresh can still sync immediately. Widget edits can queue locally while offline.

If you leave the app while sync is running, it can make one follow-up pass for newer edits. The app can retry a temporary gateway failure once when downloading changes. If the server returns an invalid page, the last saved checkpoint and queued edits stay on the device.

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

## Edit photos on Mac, iOS and Android

Select a downloaded photo in a writable note and choose **… → Crop & Rotate**. Drag a corner to crop or drag inside the frame to reposition it. Rotate in quarter turns. **Save** applies the framing to this placement only. Reopen the editor to adjust it, or choose **Revert to original** from the photo menu. **Save edited copy** exports the visible area and **Save original** exports the unchanged attachment.

The note stores the framing alongside its original photo reference. The full attachment stays available to everyone with access to the note. Older clients and Markdown exports may show the entire picture. For sensitive photos, use an edited copy in a separate note before sharing. Previously flattened edits cannot recover pixels missing from the attached file.

## Build and test

The SDK-only project uses JDK 17, Android SDK Platform 35, Build Tools 35.0.0, Python 3 and zip. The build reads `ANDROID_HOME` or uses `~/Library/Android/sdk`. It detects Homebrew's JDK 17 on Apple Silicon or accepts `JAVA_HOME`. Run these from the repository root, one build at a time.

```sh
android/build.sh
node --test android/tests/model.cjs android/tests/backup-cipher.cjs
node ios/Tests/E2EEInterop.cjs android/tests/interop.cjs
```

The last command uses Node 24+ and the repository's pinned Joplin Desktop. The harness labels its peer Swift even when the Android adapter runs. Both directions use disposable keys, Unicode text and generated files.

The signed APK is in `.build/android/LotsOfNotes.apk`. The build verifies APK signatures, alignment and bundled assets. The development key stays in `~/.android/lots-development.jks`. It uses the standard Android debug password and is unsuitable for production. Use a separate managed signing key before any distribution. Keep the original development key to update a local installation in place. Uninstalling removes private app storage.

For device tests, use an offline disposable AVD named `LotsNotesAPI35` with a current WebView. The test installs a debug variant over the same package and leaves synthetic data on the emulator. Never point this at an owner's profile. Set `ANDROID_SERIAL` to the AVD's emulator serial and include SDK platform-tools on PATH.

```sh
TEST_BUILD=1 android/build.sh
node android/tests/device.mjs
LOTS_MEDIA_ONLY=1 node android/tests/device.mjs
```

The test variant exposes WebView debugging. The regular APK does not. The smoke test exercises the actual editor, SQLite storage across process restart, navigation, filtering, widget snapshot and revision handling, native ZIP restore and touch paging with a generated XPS. The scripted widget action uses a simulated tap. The launcher itself needs a separate interaction check. The final restart test forces the periodic job on this emulator and requires background sync to be enabled in the disposable profile.

## Architecture and data

- The build uses the checked-in iOS NoteEditor.html, PhoneWriter.js and PhoneWriter.css with the shared editor, attachments, syntax highlighting, XPS, Markdown, formulas, portable format, covers and licenses. No remote scripts are loaded. The Android shell supplies the navigation, preferences and the iOS editor's message contract.
- MainActivity serves allowlisted assets on a fixed WebView origin. Browser network loads, file access, content URL access and cleartext traffic are disabled. The native bridge handles local files, device unlock, share intents, printing, camera capture, clipboard and user-directed HTTPS sync.
- Android SQLite stores the library, local history, capture queue, drafts, preferences and pending changes. Each save commits in a transaction. Large records use 512 KiB parts. Startup reads successive groups of complete records. The editor keeps a working copy in memory. The first foreground launch imports an existing build 1 IndexedDB library into an empty database and retains the legacy store. A database that was already lost or reset cannot be reconstructed by the importer.
- App-private files hold original attachments. Local protection uses device storage security and display locks. Android Keystore protects the saved session and optional remembered password. Personal Joplin encryption keys live in memory until manually locked, signed out or the process ends. The master password stays local. Signing out keeps the library bound to its original account. Clearing Android app storage removes all local data, including unsynced changes.
- Uploads start disabled. Under Sync and recovery or Settings → Joplin Server, choose Enable uploads and sync and confirm the destination. This saves the setting without signing in again and retries queued changes. Download checks are tracked separately from full sync. Download-only mode can receive remote changes. Enabling uploads includes local notes, organization and files. Use an initialized, disposable Joplin sync-v3 account for testing. Never run integration tests against an owner's library.
- On first connection, Android builds a local index and stores the note bodies, notebooks, tags and attachment metadata. It reads up to six server items concurrently and applies each page in server order. Each SQLite transaction includes the page, retry list and next sync cursor. The library updates after each committed page. A failed page resumes from the last saved cursor. Subsequent syncs normally request only changes. During initial sync the banner shows the current batch and local note and notebook counts. Tap the banner for details. Joplin does not provide a library-wide total. Browsing and editing remain available. If a remote change arrives for a note being edited, close the note to let sync compare both versions.
- Sync compares decoded item content and sorted fields alongside the raw server hash. Reordered properties and CRLF line endings do not by themselves indicate a concurrent edit. While edits are pending, Android saves a local copy of the last acknowledged version and records an attempted upload before sending it. A retry can recognize a previous upload even if its reply never reached the device. See [the sync review](SYNC-REVIEW.md).
- The active app schedules sync after edits, on resume and every five minutes. Android JobScheduler provides periodic work and a short job for widget changes. Android determines when jobs run. A cold process needs a new key unlock before encrypted sync can run. A single WebView owns writes. Opening the activity supersedes a cold worker.
- Downloads and storage shows upcoming checks. Cleanup checks metadata against the last synced digest and verifies that the server still serves the binary before removing an expired download. It skips pending, protected, shared and offline items. Select Keep offline on a notebook or note to retain files. Failed downloads retry on subsequent syncs.

## Portable backup and restore

Use **Export notes** with **Markdown with files and folders** for a restorable ZIP. Store it privately because it is unencrypted. Choose **Import portable ZIP** or **Import portable folder** and select **Verify backup** to check the contents without importing. Only import trusted packages. Review warnings about omitted files before creating a new private copy. The copy can sync with your account.

New packages include notebook covers, pins, Quick Access, manual note order and per-notebook sorts. The ZIP picker accepts up to 512 MiB compressed. Attachments can total 2 GiB expanded with a 512 MiB limit per file. Use smaller selections if an individual text file or manifest exceeds 16 MiB, source text exceeds 24 million UTF-16 units, or the archive would contain over 65,535 entries.

## Workflows

- Long-press a notebook or note to organize it. Organize sidebar controls visibility and sibling order. Smart notebooks preserve the scope of existing saved searches. Use the sidebar to add one, or long-press to edit its rules. Select notes to merge a private selection, move it, tag it or export it. Undo is available briefly after moving to Trash.
- Note actions include Find, version history and source editing for Markdown. Unapplied drafts are local. Reopen them from Sync and recovery. If the source changed, keep both versions.
- Tap the paperclip to add files, photos, a drawing or a scan. Scanning accepts up to 12 images. Check the detected page edges, drag corners, rotate, choose grayscale and reorder before inserting the PDF. Scanning and XPS rendering are local. The attachment menu saves the original. Portable ZIP exports are unencrypted. Restore checks the manifest and hashes and creates new IDs. Import either the ZIP or the extracted folder containing LotsOfNotes.json. Export notes can include nested notebooks. For a Markdown-only ZIP, turn off Markdown with files and folders.
- Android share requests wait in Capture inbox until accepted or discarded. Long-press the app icon for common capture shortcuts. The app accepts LotsOfNotes links for notes, notebooks, capture routes, tags and saved searches. Creation links with supplied text require review.
- In Settings → Widgets, allow individual private notes, set a default and filter Recent notes. Long-press a launcher widget to change the note, title, size and completed-task visibility. Tap a checkbox to toggle a task or tap the text to open the note. The task change is checked against the note revision before saving. App lock hides previews.
- Sync and recovery offers pause, retry, recovery as a new note and local drafts. Restoring the original requires an unchanged, private server baseline. Resolving a version conflict preserves the original note ID. Keep both is available separately for creating a new note.
- Sharing starts from a fully synced private top-level notebook. Stopping sharing copies files into the private branch, syncs the branch and verifies the remote revisions before removing access. If interrupted, use Retry Stop sharing. As on iOS, encrypted share invitations need the official Joplin client.

## Validation scope

See [Android parity checks](PARITY.md) for test coverage and outstanding differences.

## Resolving a note conflict

Tap **Review conflict** above All Notes, or open **Sync and recovery** and select a note. Each card shows one version, its modification time when available and the effect of keeping it. Long previews start near the first text difference. Tap **Show full text** to read the rest.

| Choice | Result |
| --- | --- |
| Keep local | Applies the local version to the original note. When replacing server text, Android saves the previous text in note history. |
| Keep server | Keeps the downloaded server version and moves the local conflict copy to Trash. |
| Attempt to merge | Shows a preview and editable title. Separate paragraphs or lines can combine automatically. Overlapping edits appear in labeled sections. Tap Save merge to apply it to the original. |
| Delete both | Requires confirmation. Moves both versions to Trash. The original syncs to server Trash when uploads are enabled. |

The local conflict copy stays recoverable in Trash until it is emptied. **Keep both** is an extra option for a separate private copy. Some actions are unavailable when one version has already been deleted, the note is open, or permissions or protection prevent writing. Close the editor and retry sync to refresh the versions. A server rejection, missing item or permission issue is separate from a note conflict.

## Organization settings recovery

Android merges settings from matching private records by their individual timestamps, including removed settings. In Sync and recovery, tap the organization error or the waiting row to open Repair and sync. Repair rechecks the server before updating the local record. A missing, previously synced record can be recreated under a fresh ID. Incompatible records are left untouched.


## Recovery and diagnostics

Open **Sync and recovery → Library health and recovery copies**. The database check runs SQLite quick_check. Sync keeps a local history of up to 30 timestamps, durations, foreground/background flags and outcomes. It records no note bodies or server credentials in that history. Estimates cover the current batch only. Automatic retries use bounded exponential backoff and server retry hints. Repeated interrupted launches or a detected downgrade offer an offline start. Android controls installation and rollback.

- The edit journal saves a separate draft before committing editor changes. Startup moves interrupted edits into local note history for review.
- The app keeps three database copies in the same private SQLite file. It takes copies before portable imports, qualifying destructive changes and build upgrades. Restore a private note as a new copy. Attachment bytes are separate. These copies cannot recover device loss or total database failure.
- Server removals are held across pages and interrupted syncs. Review is required at 50 items or at least five affecting 20% of items or notes. A changed removal set requires fresh approval. Sync compares the saved server URL and user binding before fetching changes.
- Library comparison checks clean private records against their server revisions. A mismatch is queued for rechecking when the server still has the item. Verify and repair downloads compares local SHA-256 receipts. It refreshes damaged downloads only with matching server content, and preserves uncertain files. Checks use bandwidth.
- Portable export rehearses restoration with temporary records and reads the finished archive back through the verifier. Optional password protection encrypts each file with authenticated encryption. Paths remain visible and Android supports up to 16 MiB per encrypted entry. Keep a copy of the password separately.
