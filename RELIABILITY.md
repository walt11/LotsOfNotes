# Reliability work

Use disposable libraries, synthetic notes and local test servers. Preserve drafts and protected data. A passing build alone does not verify a recovery path.

The active clients are the Joplin-based Mac app, native iOS app and Android app. Use **Sync and recovery** on each platform. The Mac library check and restore controls are under **Settings → Backups**. See the [desktop](README.md), [iOS](ios/README.md) and [Android](android/README.md) guides for the user controls.

| Improvement | Mac | iOS | Android |
| --- | --- | --- | --- |
| 1. Mass deletion protection | Review incoming pages and pending local removals | Review affected items and account before applying large removals | Hold removals across pages until the set is approved |
| 2. Crash recovery for edits | Verify draft storage and detect changed originals | Durable draft recovery, local history and pending edits | Write a separate journal before committing an edit |
| 3. Integrity monitoring | SQLite quick check and orphan count | SQLite and pending upload checks | Check SQLite at startup and on demand |
| 4. Low storage | Reserve space for file transfers and recovery | Preflight imports, snapshots and files | Check free storage before large writes |
| 5. Retry scheduling | Bounded automatic retries for temporary errors | Backoff, poll limits and server hints | Backoff and retry hints in background work |
| 6. Restore drills | Rebuild a disposable SQLite index after reading package contents | Rehearse a portable import in isolation | Rehearse records and read the generated archive back |
| 7. Conflict merging | Combine independent lines or simple paragraphs using the saved base | Merge compatible disjoint edits | Merge independent changes and preserve ambiguous versions |
| 8. Sync health | Show counters and approximate batch time | Show page progress and recent outcomes | Show batch counts, estimates and activity |
| 9. Server identity | Check endpoint, user and missing initialization metadata | Check target and potential resets | Check server URL and user binding |
| 10. File integrity | Compare cache fingerprints and new download hashes | Audit and repair eligible cached downloads | Check hashes and verify replacement bytes |
| 11. Resumable sync | Preserve completed page progress | Checkpoint scans and reconcile missing items | Resume committed pages with pending removals |
| 12. Consistency checks | Compare accessible note fields against server copies | Request a full library check | Recheck clean private records |
| 13. Recovery points | Portable text snapshots before imports and notebook removal | Local database snapshot with recovery into history | Three recent in-database copies with private note recovery |
| 14. Safe mode | Pause before Joplin starts after repeated failures | Pause automatic operations and offer recovery | Offer offline startup |
| 15. Private diagnostics | Keep a short local event history with counters | Local counts and fixed activity labels | Local outcomes without note text or credentials |
| 16. Cache cleanup | Limit eviction to eligible, unchanged downloads with verified remote copies | Preserve active, staged and pending files | Preserve originals and unsynced files |
| 17. Backup encryption | Optional password and Keychain protection for scheduled backup secrets | Optional password for portable export and import | Optional password for portable export and import |
| 18. Update recovery | Offer a link to the last working release after failed startup | Track failed launches and preserve upgrade snapshots | Detect downgrades and save a copy on upgrade |
| 19. Stalled work | Signal stalled sync and backups, allow cooperative stop | Detect stalled requests and preserve pending work | Bound stalled work and resume through scheduling |
| 20. Failure tests | Synthetic SQLite profiles, interrupted transfers, failed launch and Joplin hooks | Protocol fixtures, model failure cases and simulator tests | Model fault injection, Java cipher tests and emulator database checks |

## Limits and testing

These checks reduce risk. They cannot guarantee an error-free library. A local recovery point is not a full backup. Keep independent verified backups with attachments. Review deletions and unexpected account changes before proceeding. A known URL and account alone cannot prove that an administrator did not replace the data behind them. Mac incoming deletion checks operate per page and encrypted metadata can hide trash changes. Merge support requires enough information to establish independent changes. Other conflicts still need review. A stalled operation can take time to reach a safe stopping point.

Use disposable test profiles only. Run the test commands in the project instructions sequentially. Run Android model and cipher checks with `node --test android/tests/model.cjs android/tests/backup-cipher.cjs` and the interoperability harness with `node ios/Tests/E2EEInterop.cjs android/tests/interop.cjs`. After building the APK, `bash android/tests/recovery.sh` runs without installation on an explicitly selected LotsNotesAPI35 emulator with Android SDK tools on PATH. The startup and upgrade checks use synthetic state. No automatic binary downgrade is performed.

## Encrypted portable packages

Each file, including LotsOfNotes.json, starts with the eight ASCII bytes LONENC01, a shared random 16-byte package salt and a unique random 12-byte nonce. Derive a 32-byte AES key once per package with PBKDF2-HMAC-SHA256, 600000 iterations and the exact password encoded in UTF-8. Append the AES-256-GCM ciphertext and 16-byte tag. Authenticate the manifest-relative UTF-8 path using forward slashes without a leading slash as additional data. Require matching headers and salts. Never use unauthenticated plaintext for a restore. Test with tests/portable-encryption.json.

This protects contents. Paths, sizes, counts and timestamps may still be visible. Keep the entire package and the password separately. Old unencrypted packages remain readable.

## Local verification, December 27, 2026

- The complete host regression script passed, including the pinned Joplin backend with disposable profiles, the two-page deletion review, interrupted sync, backup tampering, retries and WebKit editor checks.
- The packaged Mac app passed local signing and asset verification, the interface smoke suite including backup scheduling and library health, and a signed loopback Sparkle update and relaunch.
- iPhone 17 simulator results across the full run and focused rerun were 37 editor tests and 16 interface tests passed. XPS paging, checklist reopen and the docked-keyboard test passed on rerun. The physical keyboard shortcut test skipped because the simulator did not have a hardware keyboard.
- The Android build passed APK checks, 68 model and cipher tests, the Joplin encryption interoperability harness and native database and photo tests on a disposable emulator. The tests loaded classes from the APK without installing it.
- These runs did not exercise live accounts, physical devices, an actual production upgrade or a full device-to-device restore matrix. The common cipher vector establishes compatibility for the encrypted entry format. Encrypted imports are subject to platform limits, including 16 MiB per file on Android and 64 MiB on iOS.
