# Upstream components

The build uses the user's installed Apple Silicon edition of Joplin Desktop 3.7.24. Joplin is copyright Laurent Cozic and contributors. Its repository defaults to AGPL-3.0-or-later, with component-specific licenses and separate terms for logos and icons. The local assembly retains the upstream libraries and packaged notices. The source kit contains the custom interface, integration changes, tests, and build instructions. It requires a separately obtained copy of Joplin Desktop.

- [Joplin source and component license notice](https://github.com/laurent22/joplin/blob/dev/LICENSE)
- [Joplin Desktop 3.7.24 source](https://github.com/laurent22/joplin/tree/v3.7.24)
- [GNU Affero General Public License, version 3](https://www.gnu.org/licenses/agpl-3.0.html)

The Mac and iOS editors use [highlight.js 11.11.1](https://github.com/highlightjs/cdn-release/tree/11.11.1/build) for offline syntax highlighting. Both apps include the library and its [BSD 3-Clause license](app/vendor/highlight-LICENSE.txt).

The LotsOfNotes logo and notebook covers were created for this project. The compact Mac toolbar symbols are provided by AppKit and rendered for use in this macOS client. UpNote is a design reference. Its code, icon, and artwork are not part of the build.

## Updating the desktop runtime

1. Start with a separate copy of the project and an unmodified Apple Silicon Joplin release. Keep the last verified build and an offline backup of the closed profile. Confirm the upstream signature and release provenance before adopting a new version.
2. Review the runtime changes, including database migrations, resource handling, encryption and sync defaults. Inspect each patch in `scripts/build_mac.py` and the three renderer hooks against the new source. Update the pinned version and expected ASAR header digest only after that review. Keep the checks that reject an unexpected header or ambiguous patch.
3. Build the candidate with `python3 scripts/build_mac.py --joplin /path/to/Joplin.app`. Use the existing development identity. Preserve the previous working version until the candidate passes testing.
4. Run the two-profile Joplin tests, portable round trips and packaged fresh and upgrade scenarios against disposable data. Validate encrypted attachment and note exchanges in both directions. Before migrating personal notes, exercise a disposable server behind the intended proxy with a second client editing the same note.
5. Run `python3 scripts/verify_bundle.py --manifest release.json`. For a paired release, include `--ios-app` followed by the path to the signed iPhone app. The verifier checks the signatures and compares packaged interface files with source. The manifest records versions and SHA-256 hashes, without signing identities or account details.

## Local Mac XPS renderer

The Mac app runs a separate LotsXPSPreview filter for XPS and OXPS. It takes document bytes on standard input and emits a page count and a single PNG. It has no document path, network service or general-purpose document opener.

The first build downloads the pinned MuPDF 1.28.7 source archive from Artifex, verifies its SHA-256 and builds static libraries under ~/Library/Caches/LotsOfNotes. Subsequent builds reuse that cache. The app includes the filter source, build script, upstream source reference and AGPL license in Contents/Resources/XPS. Keep these with the signed helper.

## Local AMR playback

The three editors use OpenCORE AMR 0.1.6 from [@audio/decode-amr 1.3.1](https://www.npmjs.com/package/@audio/decode-amr/v/1.3.1). The upstream npm tarball has SHA-256 `281c3ed0162f48cdace2b763acc741af51f458b2c458deb3a71f3933dd8645a3`. The Apache 2.0 notice is packaged in `app/vendor/amr-LICENSE.txt`.

The bundled decoder is static JavaScript to work with the editor’s existing content security policy. The WebAssembly payload from `src/amr.wasm.js` was translated using Binaryen 132.0.0 with `wasm2js -O3 --enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int`. A local factory exposes only the heap, allocator and two codec interfaces. Terser 5.51.4 minifies the result with compression disabled. Framing, bounds checks, cancellation and PCM conversion live in `app/media.js`. Run `node tests/amr.cjs` to compare both formats against PCM hashes from the original decoder.

## Mac update framework

The Mac build uses the [Sparkle 2.11.1 binary release](https://github.com/sparkle-project/Sparkle/releases/tag/2.11.1). `scripts/build_sparkle.py` checks the pinned SHA-256 before extraction, includes the upstream license in Resources and signs the nested executables and framework. The Node-API adapter uses the headers from the local Node installation. Set `NODE_INCLUDE_DIR` if those headers are elsewhere. When upgrading Sparkle, verify the digest and framework layout, rerun both updater smoke tests, and verify both the signed appcast and the compatibility marker before publication.

## Local size and integrity checks

The Mac builder repacks reachable ASAR entries. Equal SHA-256 digests and lengths can share an immutable byte range while retaining their original paths. Source maps are stored privately in `.build/mac-symbols` under the pinned Joplin version and header digest. Keep these with matching build diagnostics. The verifier reads the packed ranges, checks file hashes, and rejects gaps and trailing bytes. The worker digest and exact WebAssembly payloads gate removal of raw duplicate OCR assets. Run `node tests/mac_ocr.js` after building to initialize every bundled engine offline.

iOS Release builds optimize for size and strip local symbols. Preserve the matching app and extension dSYMs for symbolication. The editor and notebook cover identifiers remain stable across platforms. Use lossless WebP for built-in artwork and check decoded RGBA before changing designs.

Run `python3 scripts/check_sizes.py --mac dist/LotsOfNotes.app --ios PATH_TO_DEVICE_APP --android .build/android/LotsOfNotes.apk` after signature and resource verification. Omit platforms you did not build. The limits are local regression alerts. Review any increase against the same distribution stage before adjusting them.
