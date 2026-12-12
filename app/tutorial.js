/* English desktop examples from Joplin 3.7.24. tests/tutorial.cjs reads the exact
 * en_GB installer assets from that release and verifies every fingerprint. */
(() => {
  'use strict';
  const fingerprints = new Map([
    ['1. Welcome to Joplin!', [3274, 2, '106019bb6a81b94db7fa37a53375a818de72df95b4114983df4a9675145a8a05']],
    ['2. Importing and exporting notes', [1474, 0, '7f57fd4365e677917ffeeabff8cf60dc5b38fc6be132005eaaa040ab95ff9304']],
    ['3. Synchronising your notes', [2483, 0, 'cf3955231edb9602cf4ccaa6a196ed94910bff2664bf3280a791b2e302e831b1']],
    ['4. Tips', [3653, 1, '54a2e34be6eddb360a71ef34f45a2db975923bf6931997eb70d3563a2cd0391c']],
    ['5. Joplin Privacy Policy', [3465, 0, '767daecbb1990936cb2c0fc2ee5a8c3f3f9b22a2295ed61a89cce456d3bd498b']],
  ]);
  let crypto;
  try { crypto = require('node:crypto'); } catch { /* An unavailable hash leaves all notes visible. */ }

  function isStock(note, folder) {
    if (!crypto || !note || folder?.title !== 'Welcome!' || !folder.id || note.notebookId !== folder.id ||
        folder.parentId || folder.shared || note.markupLanguage !== 1 || note.trashed || note.readOnly ||
        note.privacyLocked || note.tags?.length || typeof note.body !== 'string') return false;
    const expected = fingerprints.get(note.title);
    if (!expected) return false;
    const ids = new Set();
    let resourceCount = 0;
    // The installer replaces only "(./AssetName.png)" with a profile-specific
    // resource ID. All punctuation, formatting and other links remain significant.
    const body = note.body.replace(/\r\n/g, '\n').replace(/\(:\/([0-9a-f]{32})\)/gi, (_, id) => {
      ids.add(id.toLowerCase());
      resourceCount++;
      return '(:/RESOURCE)';
    });
    if (body.length !== expected[0] || ids.size !== expected[1] || resourceCount !== expected[1]) return false;
    return crypto.createHash('sha256').update(body, 'utf8').digest('hex') === expected[2];
  }

  if (typeof window === 'undefined') module.exports = { isStock };
  else window.LotsTutorial = Object.freeze({ isStock });
})();
