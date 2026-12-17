# Android and iOS comparison

The reference is the checked-in Lots of Notes iOS client, its README, UI tests, and the iPhone screenshots in UI-Screenshots. Android 1.1 build 2 uses Android SDK 35 with a local development signature. This file separates observable test results from implementation coverage.

## Checks

| Area | Android behavior | Evidence |
| --- | --- | --- |
| Editor | Same PhoneWriter, shared editor, table and attachment code, syntax highlighting, formulas, Markdown and XPS assets | APK comparison against repository files. Android UI checks exercise text, checklists, tags, search, Find and XPS. Asset identity alone does not verify native event handling. |
| Library | Nested notebooks, subnotebooks, spaces, tags, covers, six tree choices, six theme choices, brightness, Quick Access and manual ordering | Emulator checks for folding, selecting variants, restoring settings, ordering, hiding and saved search scopes. Reviewed phone layout against reference screenshots. |
| Editing and recovery | SQLite saves, version checkpoints, Markdown drafts, conflict copies, merged notes, Trash and Undo | Model checks for stale drafts, changed files and pending writes. Emulator checks for mixed Markdown and rich text, tag preservation and Trash undo. |
| Persistence | Foreground migration from build 1 and a single active SQLite writer | Upgraded a synthetic IndexedDB note. Repeated app-kill and cold JobScheduler runs retained the same library identifier and 2.7 million character body. |
| Widgets | Independent note selection, default, recent filters, typography, title and task visibility, direct checklist interaction | Added an actual widget to the API 35 launcher. Killed the app, checked a task, opened the note through its text, and checked the saved revision. Searched the launcher picker by title. Device tests also simulate stale taps. |
| Capture and export | Share inbox, camera, photos, multipage scan with perspective correction, drawing, Markdown, portable ZIP, PDF printing, HTML and text | Generated a two-page PDF from synthetic input. Verified cropping, rendering, inbox recovery across restart, ZIP import with fresh IDs, and invalid package rejection. Imported a generated folder through the system picker. Inspected a Markdown-only ZIP and opened the photo menu by touch without raising the keyboard. |
| Synchronization | Foreground sync, background scheduling, optional saved sign-in, native Joplin encryption, offline files and cache checks | Model tests use disposable peers for rejection, conflicts, read-only access, download-only behavior and cleanup. Stock Joplin crypto harness exercises rotated keys, text and binary resources. |
| Sharing | Invitations, member management, roles, publishing, private file copies and resumable stop sharing | Simulated a changed server revision and a lost response after share removal. No real permissions or public links were changed. |

## Remaining differences and verification limits

- Android uses system typography, navigation, dialogs, permissions, printing, credential prompts, WebView and RemoteViews. Pixel-for-pixel iPhone and iPad identity has not been established. Keyboard, stylus and accessibility behavior differ by input method and device.
- Android share targets, launcher shortcuts and app links cover common capture actions. Apple-specific Siri, Shortcuts, Safari extension, PencilKit and WidgetKit behaviors are not available as Apple integrations on Android.
- The scanner uses local edge estimation and manual handles. It accepts up to 12 input images. The drawing surface supports pen pressure, color, width, erasing and undo. Test actual camera capture, stylus pressure and edge detection on physical hardware.
- Restore accepts a ZIP or extracted folder via the Android picker. Android has a 512 MiB attachment import budget and a separate note source limit. Removing the entire local library goes through Android storage settings, which also clears app preferences.
- Tests did not use a personal profile, live credentials, external document uploads or production servers. Real session renewal, two-client write races, invitations, role changes, public links and live encrypted sync need disposable accounts and a controlled server. Both clients defer encrypted share invitations to Joplin.
- The emulator used Android 15 arm64. Older supported versions, vendor power policies, reboot scheduling, real device credentials, accessibility services and large production-sized libraries remain unverified. This is a development package.

## Build 2 verification record

The final run passed 17 model tests, the stock Joplin encryption interoperability check and 11 emulator scenarios. The last scenario opened an existing note, expanded the window to the three-column tablet layout and returned to phone dimensions with the same note selected. The non-debuggable APK was then installed over the synthetic profile. Its signature, alignment, cold launch, scheduled job registration, app link and both window sizes were checked again.

Local verification outputs are in `.build/android/` alongside the APK. They include `verification.log`, `LotsOfNotes.apk.sha256`, `Verified-note.png` and `Verified-tablet.png`. The screenshots contain generated data.

## Build 3 sync verification

Android 1.1 build 3 passed 21 model tests, 12 Android 15 emulator scenarios and the stock Joplin encryption interoperability check. Tests used generated records and a simulated server. The measured peak was six concurrent reads. The tests verified ordered page commits, retry after interrupted reads, rollback on failed storage, and local edits arriving during a pull. The emulator opened a note from the first page and typed while the next page was deliberately delayed. A conflicting remote change was deferred and the editor retained its text. Live-server throughput was not measured.

The local non-debuggable APK passed signature, alignment, install and launch checks on the emulator. The verification log and checksum alongside the APK now refer to build 3.

## Build 4 upload verification

Android 1.1 build 4 passed 23 model tests, 13 Android 15 emulator scenarios and the Joplin encryption interoperability check. Synthetic clients confirmed that edits made after a download reach another client once uploads are enabled. Paused changes, unconfirmed writes and edits during upload keep the queue pending. Emulator checks covered cancellation, enabling uploads without signing in again, automatic retry after closing settings and switching back to download only.

The signed APK passed alignment, signature, in-place emulator installation and cold launch checks. The log and checksum now refer to build 4. No live account was tested.

## Build 7 sync and recovery verification

Android 1.1 build 7 passed 26 model tests, the stock Joplin encryption interoperability check and 13 Android 15 emulator scenarios. Generated records exercised reordered fields, CRLF, extra server metadata, lost upload replies, repeated edits, and concurrent changes with identical timestamps. The emulator exercised recovery on the original note ID and checked that history and a local Trash copy survived. It also verified the initial download banner and pushpin while browsing a simulated two-batch sync.

The signed APK passed alignment, signature, emulator installation, checksum and launch checks. Tests did not access a live server or the owner's notes. Older records with only a raw baseline still require an exact match for that baseline until a new decoded digest is available. Conflicts are never silently discarded.

## Build 8 deletion and Quick Access verification

Android 1.1 build 8 passed 29 model tests, the stock Joplin encryption interoperability check and 13 emulator scenarios. Tests used synthetic data. Both choices after Keep both were tested across six server states, including a changed timestamp, simultaneous moves to Trash and remote removal. A different body still requires review. Tests verified the retained note on a second simulated client, recovery of a deletion conflict, and text-only Quick Access notes. The signed APK passed installation, launch, alignment, signature and checksum checks on the disposable emulator.

## Build 9 organization recovery

Build 9 passed 32 model tests, 13 Android emulator scenarios and the Joplin encryption interoperability check. Emulator touch events on the error text and waiting row both opened Repair and sync. Simulated server tests covered concurrent settings changes, deletions, reordered JSON, ownership and permission checks, and a missing record. Signature, alignment, installation, launch and checksum checks passed. No live server was used.

## Build 10 sync and conflict review

See [Android sync review](SYNC-REVIEW.md) for the review findings and verification results. The signed local APK and verification log now refer to build 10.

## Build 11 note lists and conflict review

Pinned notes stay at the top of a continuous notebook list. A pushpin appears beside the title even when the note is in Quick Access. Quick Access alone adds no badge. Conflict cards pair each version with its action and highlight the first differing line. Merge still requires preview and confirmation.

Android 1.1 build 11 passed 49 model tests, Joplin encryption interoperability and 13 emulator scenarios using disposable data. The signed APK launched on the emulator with debugging disabled.
