'use strict';
// This reader is only invoked by the explicit recovery button. No shell, no
// SQL supplied by the export, no writable database connection or temporary dump.
const {execFile} = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs').promises;

const query = `
PRAGMA query_only=ON;
PRAGMA trusted_schema=OFF;
WITH RECURSIVE
  spaces AS (
    SELECT id, name, locked FROM workspaces WHERE deleted=0
  ),
  books AS (
    SELECT b.id, b.title, nullif(b.parent,'') parent, s.name space, s.id sid, b.locked, s.locked space_lock, l.content
    FROM notebooks b JOIN spaces s ON s.id=coalesce(b.space,'defaultWorkspace')
    LEFT JOIN lists l ON l.id='notebooks_'||b.id AND l.deleted=0
    WHERE b.deleted=0 AND b.inactive=0
  ),
  visible(id, sid) AS (
    SELECT id,sid FROM books WHERE space_lock=0 AND locked=0 AND parent IS NULL
    UNION SELECT b.id,b.sid FROM books b JOIN visible v ON v.id=b.parent AND v.sid=b.sid WHERE b.locked=0
  ),
  members AS (
    SELECT DISTINCT b.id book, j.value note FROM books b, json_each(b.content) j WHERE j.type='text'
  ),
  invalid AS (
    SELECT 1 FROM books b WHERE b.content IS NULL OR json_type(b.content)!='array'
      OR EXISTS (SELECT 1 FROM json_each(b.content) j WHERE j.type!='text' OR length(j.value)=0)
  ),
  active AS (
    SELECT n.id, s.name space, n.title, n.createdAt, n.updatedAt, n.html
    FROM notes n JOIN spaces s ON s.id=coalesce(n.space,'defaultWorkspace')
    WHERE n.deleted=0 AND n.trashed=0 AND s.locked=0 AND NOT EXISTS (SELECT 1 FROM invalid)
      AND NOT EXISTS (
        SELECT 1 FROM members m LEFT JOIN visible v ON v.id=m.book AND v.sid=s.id
        WHERE m.note=n.id AND v.id IS NULL
      )
  )
SELECT json_object(
  'invalid', (SELECT count(*) FROM invalid),
  'books', (SELECT json_group_array(json_object('id',b.id,'space',b.space,'parent',b.parent,'title',b.title))
            FROM books b JOIN visible v ON v.id=b.id),
  'notes', (SELECT json_group_array(json_object('id',a.id,'space',a.space,'title',a.title,
            'created',a.createdAt,'updated',a.updatedAt,'html',a.html,
            'books',(SELECT json_group_array(m.book) FROM members m WHERE m.note=a.id)))
            FROM active a));`;

module.exports = async function readUpNoteIndex(home = os.homedir()) {
  const relative = 'Library/Application Support/UpNote/upnote.sqlite3';
  const locations = [path.join(home, 'Library/Containers/com.getupnote.desktop/Data', relative),
                     path.join(home, relative)];
  let db;
  for (const file of locations) {
    try {
      if ((await fs.lstat(file)).isFile()) { db = file; break; }
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Allow access to UpNote’s data on this Mac and try again.');
    }
  }
  if (!db) throw new Error('No local UpNote library found. Open UpNote on this Mac and sync it first.');
  const output = await new Promise((resolve, reject) => {
    execFile('/usr/bin/sqlite3', ['-init','/dev/null','-batch','-readonly','-noheader',db,query],
             {encoding:'utf8', timeout:30000, maxBuffer:96*1024*1024}, (error, text) => {
               if (error) reject(new Error('Could not read this UpNote library. Finish syncing UpNote and try again.'));
               else resolve(text);
             });
  });
  let index;
  try { index = JSON.parse(output); } catch { throw new Error('Unrecognized UpNote library format.'); }
  if (index.invalid || !Array.isArray(index.notes) || !Array.isArray(index.books))
    throw new Error('The local notebook index is incomplete. Finish syncing UpNote and try again.');
  return index;
};
