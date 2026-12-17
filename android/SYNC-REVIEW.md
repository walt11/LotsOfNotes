# Android 1.1 build 10 sync review

## Scope

Reviewed the Android sync engine, note and attachment saves, local SQLite transactions, delta cursors, upload verification, retry scheduling, account renewal, encryption, sharing permissions, organization settings, widget edits and recovery screens. Compared the item format and organization settings with the Apple clients. Changes are confined to Android. The tests use synthetic records, a simulated Joplin server and the disposable Android 15 emulator.

## Findings and fixes

| Review | Reproduction | Change and check |
| --- | --- | --- |
| Initial | An unchanged server note with a new timestamp competed with local typing. | Compare the actual fields against the last acknowledged revision. Ignore clock-only differences while preserving changed metadata. |
| Initial | A successful upload lost its response while the user kept typing. The previous edit became a competing version. | Save the attempted note in the local SQLite record before the write. Recognize its return after restart, retaining the later edit for upload. |
| Initial | A server deletion arrived while the editor was open. Its retry became an ordinary missing read. | Persist deferred deletion IDs with the page cursor and retry them after the editor closes. Coalesce repeated events for the same ID within each page. |
| Recovery | Choosing a version required navigating multiple menus. Merging produced another note. | Put a review shortcut above All Notes. Preserve the original ID and provide four direct choices. Archive the local conflict in the same transaction as the decision. |
| Second | A temporary HTTP 404 could manufacture a deletion conflict. An invalid or missing response could resemble a deletion. | Require explicit deletion evidence when processing sync changes. Preserve pending edits and report invalid responses. |
| Second | A change between reading and writing could go undetected on a server without a strong ETag. | Compare a second read before updating or deleting. Reconcile version rejections against a fresh read. Verify the server content after writing. |
| Second | Uploading a file could overwrite a newer local metadata edit. A notebook rename could conflict with a clock refresh. | Recheck the live file row after transferring bytes and retain newer metadata. Rebase safe renames against server metadata. |
| Third | Restoring an archived conflict could block later remote deletions. | Clear local Trash state on restore. Verify a subsequent remote removal. |
| Third | An independent title change and body edit created a conflict. | Compare title, body with format, and metadata separately. Test 256 combinations covering upload checks, delta reads and reloaded data. |
| Packaging | An intermediate edit replaced the stylesheet. Functional clicks still passed. | Restore the original styles and add packaging and WebView checks for the stylesheet, touch target, position and comparison layout. |

## Resolution rules

The common ancestor and attempted revision stay in local storage. They are excluded from Joplin serialization. For a genuine conflict, the server version keeps the original ID and the local version stays in a separate local record. Every resolution checks that the versions are still current. A failed local transaction leaves both available. An upload failure keeps the selected change in the queue.

Keep local applies the local text and records previous server text in history. Keep server archives the conflict copy. Attempt to merge previews independent Markdown lines or simple rich-text paragraphs. If the edits overlap or lack a reliable common ancestor, the preview includes both versions in labeled sections. Delete both requires confirmation and uses Trash. Keep both remains available as a separate private copy. The app checks access before applying shared changes and refreshes write permission before upload.

## Limits

Existing queued edits from older builds may lack a common ancestor. Android keeps ambiguous versions for review. The app cannot guarantee an atomic write on a server that ignores conditional requests. A second read reduces the race window, and the app verifies the result. No live account, personal library, owner phone or production server was tested. Existing copies and conflicts were left intact.

## Final verification

The final run passed all 49 model tests, including the 256-case matrix, 13 Android 15 emulator scenarios, and the stock Joplin encryption interoperability test. Device checks exercised all four decisions, canceling deletion, the direct shortcut, preview layout, conflict recovery, offline edits, SQLite restart and scheduled work. Touch checks opened the shortcut and merge preview. The final review found no further failures in the exercised paths.

The non-debuggable APK passed signature, alignment, asset and stylesheet checks. The emulator installation matched the build checksum and passed cold launch, job registration and opening a note by link. The build and test logs are in `.build/android/verification.log`. The synthetic screenshots are `Shortcut.png`, `Review.png` and `Merge.png` in the same directory.
