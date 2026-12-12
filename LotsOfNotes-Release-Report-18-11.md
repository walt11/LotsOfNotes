# Lots of Notes 1.1 • Implementation and verification

**December 11, 2026 · Mac 1.1.0 (18) · iPhone and iPad 1.1 (11)**

The builds address all 41 findings in the review of Mac 17 and iOS 10. The register below distinguishes the observed results from the behavior that still needs a device or a live service. These are development builds. The tests used disposable data. They did not migrate personal notes, empty Trash, send invitations, or contact the owner's Joplin Server.

## What to try first

1. **Review sync status.** Select the status beside Sync to see pending changes, compare conflicts and review file names. Choose **Keep both** to retain separate versions. On matching private notes, an optional merge creates another note. The Mac leaves the conflict in place for review. Mobile moves the local copy to recoverable Trash only after the unchanged result and its files have been acknowledged. A new edit cancels automatic cleanup.
2. **Recover an UpNote hierarchy.** On Mac select **File → Import from UpNote** and choose the same top-level HTML or dated Markdown export. Choose **Recover notebook structure** if paths are missing. The Mac needs the matching local UpNote library. Review current and proposed paths, excluded items and missing files. Verified placement repairs keep edited content and manual moves. Link restoration is opt-in for unchanged conversions. Placement undo leaves restored links in place.
3. **Move a collection offline.** Export **Portable Markdown** from a private note or notebook. Keep the complete folder, or extract the mobile ZIP. Choose the folder containing LotsOfNotes.json for restoration. The app validates file hashes and creates a new private tree with fresh IDs. The new copies will sync on connected accounts. Keep these unencrypted files private. A hash detects changed bytes. It cannot establish who prepared the package. Use trusted packages only.
4. **Check a blocked notebook.** The message identifies local protection, Joplin locks or conflicts. Authenticate locally or unlock in Joplin and sync as appropriate. Move eligible notes out separately. Protected or revoked content stays protected.

## Implementation register

The IDs match the review. “Host” denotes actual Swift or WebKit code running on macOS. “Protocol” uses synthetic Joplin responses and disposable storage. “Packaged” refers to the signed Mac test app with a separate profile and identity.

| ID | Change | Verification and limits |
| --- | --- | --- |
| A01 | Compare the synchronized baseline and content before treating equal timestamps as a replay. Preserve a competing edit as a conflict. | Protocol and SQLite restart checks covered strong, weak and absent validators. The original same-clock probe retained both versions. |
| A02 | Protect original Markdown and unsupported rich content before editing. Preserve supported media, formulas and notebook links. | Host WebKit and Joplin history tests included failed checkpoints. Mac conversion of existing Markdown requires available history. |
| A03 | Journal mobile Markdown edits and reject stale saves from another window. | Host tests reopened the store, compared, restored, discarded and saved drafts. Physical suspension remains to test. |
| A04 | Recover private offline work after remote deletion of its notebook chain. | Both parent deletion orders and restart tested. The old note left the upload queue and a visible recovery copy appeared. Revoked shares stay isolated. |
| A05 | Queue newly attached resources when keeping a recovered note. | The receiver obtained matching bytes in an independent store. |
| A06 | Reapply independent notebook edits without clearing remote Trash or unrelated metadata. | The rename probe retained the remote deletion timestamp and metadata. Competing edits to one field retain the server value and create a local explanation. |
| A07 | Persist unsharing progress. Recheck the whole tree before finishing. | A simulated 503 after the root update and a lost final response recovered after restart. The child left the share and the queue cleared. |
| A08 | Remap actual image and media references when ownership changes. | Host checks covered HTML and Markdown. The new image referenced an accessible copy, with no reference to the original private file. |
| A09 | Recheck a Mac notebook tree after confirmation and before moving it to Trash. | An intervening note caused the operation to stop. Both notes and the notebook remained active. |
| A10 | Save only the intended notebook change during rename. | A concurrent move survived with the new title in the Joplin model. |
| A11 | Use fresh IDs for replacements and verify remote binary bytes before confirming metadata. | Protocol checks covered a metadata 412, ambiguous responses and different existing bytes. New uploads cost a verification download. Old replacement jobs may need a fresh attachment. |
| A12 | Explain hidden Joplin locks and offer safe alternatives to deletion. | The original hidden-child test reported the lock and next action. Tests kept protected children in place during eligible moves. |
| A13 | Inspect descendants, protection and membership before a Mac invitation. Recheck the reviewed selection. | Model tests rejected protected trees and changed membership. No live invitation was sent. |
| A14 | Apply the attachment network preference to uploads, downloads and verification. | Simulated network changes and request flags passed. Verify on cellular and Wi-Fi hardware. |
| A15 | Track missing pinned files, including secondary notebook memberships. Show progress and retry after changes. | Host coverage for membership, offline state and retry. Real reconnection and background scheduling remain to test. |
| B01 | Repair verified placements after a completed flat UpNote import. Keep receipts and manual changes. | Replay placed two existing notes with zero new notes. Additional fixtures covered ambiguous matches, edited text, extra memberships, empty notebooks, undo and restart. |
| B02 | Resolve verified UpNote callback links against destination IDs. Show unverified links. | A recovered link targeted the correct second note. Duplicate titles, unresolved targets, backlinks and unchanged-body checks passed. |
| B03 | Use parsed task locations and guard against stale changes. | The code example remained untouched and only the real task changed. Native tasks and rich checklists also passed. |
| B04 | Reserve usable writing width, collapse panes as needed and add a reset command. | At 720 px the stressed layout kept 360 px for writing. The packaged app also reopened the wide layout. |
| C01 | Distinguish notebook and note links from required file transfers. | A normal internal link no longer blocked the share preflight. |
| C02 | Reclaim unreferenced staged files after purge while protecting active drafts. | The orphan probe found neither the abandoned file nor a stale staging record. |
| C03 | Route new captures to an explicit accessible private destination by space. | A missing destination no longer selected another space. Widget and moved-target tests passed. |
| C04 | Keep markup and long screenshot descriptions out of list excerpts and file labels. | The screenshot probe returned the caption. Packaged HTML and plain-text export kept short descriptions. |
| C05 | Open enclosing sections before navigating to a heading and respect a new navigation target. | Native WebKit tested nested sections, remount and heading priority. |
| C06 | Recover formulas from stored math markup in Markdown export. | Inline and block math, rich sync and packaged export passed. |
| C07 | Keep safe in-page anchors and ordered-list numbering in mobile HTML. | Native rendering retained a fragment link and a list starting at four. |
| C08 | Keep original downloadable bytes separate from image previews. | The render fixture used the same file as an image and a download. |
| C09 | Save pending editor changes before Sync Now. | The desktop event test recorded the save before sync. Two separate edits also reached a local target automatically. |
| C10 | Isolate item-specific upload failures so unrelated work can proceed. | Missing-file and invalid-name fixtures preserved the affected work and uploaded valid changes. Account-wide failures still block sync. |
| C11 | Separate retired keys from active personal encryption requirements. | Stock Joplin and Swift exchanged encrypted text and files in both directions. Unsupported enabled keys remain blocked. |
| C12 | Handle capture failures independently and retain receipts across retries. | Missing bytes, restart, duplicate delivery, locking and cleanup failures tested. |
| C13 | Recover the mobile editor after a WebKit process ends. Reject late callbacks. | Remount, draft and revision checks passed on host. Forced iOS process termination remains to test. |
| C14 | Route internal links through access checks and retain target navigation. | Host links and catalog tests passed. Verify authenticated transitions on a device. |
| C15 | Preserve the selected note and short-lived caret position across iPad layout changes. | Host selection and remount checks passed. The numeric caret bookmark expires after two minutes. |
| C16 | Show stopping progress until the current UpNote import step finishes. | Dialog and backend cancellation tests passed. |
| C17 | Recognize completed Markdown batch entries on retry. | Reordered input, partial stop and a lost acknowledgement produced no duplicates when the same files and destination were used. |
| C18 | Handle clipboard images and dropped files and guard delayed insertions. | Native WebKit tested PNG, PDF, Undo, cancellation and read-only handling. Verify a physical Finder drag. |
| C19 | Restore focus after list refreshes and constrain keyboard navigation in import dialogs. | Desktop WebKit tested active rows, disclosures, cancellation and keyboard resizing. |
| C20 | Route menu commands according to the active Mac window. | Menu tests passed. Check a second physical writing window with actual keyboard shortcuts. |
| C21 | Identify the search scope and support a broader accessible-space search. | Desktop tests verified filtering and the accessible space selector. |
| C22 | Expose active states, resizing controls, accessible labels and compact or preview list choices. | Host checks covered active items and toolbar controls. VoiceOver and large text need device review. |

## Verification record

- The signed Mac application passed deep signature verification and byte-level comparison of 94 packaged assets. Its designated signing requirement matched the prior build. The test app now has a stable separate identity. A normal upgrade with an existing Keychain item still needs a launch check.
- The signed Release device build passed for the universal mobile app, widget and share extension. Bundle versions, app group entitlements, profile identifiers and dates were checked. Fifteen packaged scripts and styles matched source. The local Swift compiler needed an invocation-only workaround for the Xcode macro plug-in. No device security setting changed.
- All 15 test groups passed, including 32 Node unit tests, eight Swift suites, native WebKit, desktop UI, ZIP extraction, two-profile Joplin sync and diagnostics. Separate stock Joplin cryptography interoperability and portable cross-platform checks passed.
- Packaged Mac testing recorded nine first-launch checks and 23 after relaunch. It exposed two further issues. Last-character checklist deletion now preserves native Undo, including a one-character emoji. Missing-image exports preserve short descriptions without copying long OCR text into the label. Both fixes passed in the final packaged run.
- On the local synthetic 5,000-note benchmark, median save time went from 5.12 to 0.68 ms. Acknowledgement went from 4.40 to 0.29 ms. These are host timings for short text, without network latency.
- The two portable workflows restored packages from each other in fresh test databases, with nested notebooks, duplicate titles, tags, memberships, heading fragments and byte-identical files. Changing the attachment, selecting a symlink or introducing an unsafe path failed validation. The package preserves original bodies and file bytes. It does not carry revision history, locks, account settings or share permissions. A failed Mac database write can leave a partial new tree. Outside link destinations are disconnected.

## Before using a primary library

Keep the original UpNote export and an independent backup. Test two accounts on a disposable Joplin Server through the intended reverse proxy. A server without conditional writes still has a race between the last read and write. Check sharing revocation and interrupted transfers against stock Joplin.

Use an iPhone and an iPad to verify Face ID, VoiceOver, network changes, keyboard and split-screen behavior, memory pressure, background recovery, widget and share extension delivery. Check the Mac's normal upgrade prompt, window shortcuts and Finder drops. The current Mac clip retry list lasts for the unlocked session. This work did not replace the installed apps or change the live library.

