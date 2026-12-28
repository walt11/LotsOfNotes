// Each edited note has its own journal entry in this profile's Chromium storage.
// A saved timestamp alone can't identify a write that completed just before a crash.
// Keep the submitted text until the edited note and the journal agree again.
(() => {
  'use strict';

  function failure(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  function contentMatches(left, right) {
    // Pre-rich-editor journals contained only Markdown. Always compare body and type
    // together so a partially replayed save can't reinterpret HTML as plain Markdown.
    return left && right && left.title === right.title && left.body === right.body &&
      (left.markupLanguage ?? 1) === (right.markupLanguage ?? 1);
  }

  function draftOf(record) {
    const { id, title, body, expectedUpdatedAt, markupLanguage = 1 } = record;
    return { id, title, body, expectedUpdatedAt, markupLanguage, origin:record.origin };
  }

  function create(api, { onStatus = () => {}, onError = () => {}, onSaved = () => {} } = {}) {
    const prefix = 'lots.draft.v1.' + encodeURIComponent(window.lotsDraftNamespace || 'primary') + '.';
    const storage = window.localStorage;
    const records = new Map();
    const timers = new Map();
    const reported = new Set();
    const active = new Map();
    let queue = Promise.resolve();

    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(prefix)) continue;
      try {
        const data = JSON.parse(storage.getItem(key));
        if (typeof data?.id !== 'string' || key !== prefix + data.id ||
            !Number.isFinite(data.expectedUpdatedAt) || typeof data.title !== 'string' || typeof data.body !== 'string') {
          throw new Error('Unrecognized journal entry');
        }
        data.markupLanguage ??= 1;
        if (![1, 2].includes(data.markupLanguage)) throw new Error('Unrecognized draft format');
        if (data.sentCurrent) {
          data.sent = { title: data.title, body: data.body, markupLanguage: data.markupLanguage };
          delete data.sentCurrent;
        }
        records.set(data.id, data);
      } catch {
        onError(key.slice(prefix.length),failure('DRAFT_STORAGE','One unreadable draft was kept for recovery.'));
      }
    }

    function persist(record) {
      const data = contentMatches(record, record.sent) ? { ...record, sent: undefined, sentCurrent: true } : record;
      const json = JSON.stringify(data);
      storage.setItem(prefix + record.id, json);
      if (storage.getItem(prefix + record.id)!==json) throw failure('DRAFT_STORAGE','Draft write could not be verified.');
    }

    function stopTimer(id) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    }

    function forget(id) {
      storage.removeItem(prefix + id);
      records.delete(id);
      reported.delete(id);
      stopTimer(id);
    }

    function block(record, err) {
      const error = failure(err.code || 'SAVE_FAILED', err.message || 'Could not save the note.');
      stopTimer(record.id);
      record.blocked = { code: error.code, message: error.message };
      try { persist(record); } catch { /* Keep the most recent in-memory text available for recovery. */ }
      reported.add(record.id);
      onStatus(record.id, 'Save paused');
      onError(record.id, error);
      return error;
    }

    function schedule(id) {
      stopTimer(id);
      timers.set(id, setTimeout(() => { flush(id).catch(() => {}); }, 480));
    }

    function edit(note, expectedUpdatedAt, original) {
      const { id, title, body, markupLanguage = 1 } = note;
      if (![1, 2].includes(markupLanguage)) throw new TypeError('Unknown draft format.');
      let record = records.get(id);
      if (typeof id !== 'string' || !id || typeof title !== 'string' || typeof body !== 'string') {
        throw new TypeError('Drafts require a note ID, title, and body.');
      }
      if (!record) {
        if (!Number.isFinite(expectedUpdatedAt)) throw new TypeError('Drafts require a saved note timestamp.');
        record = { id, title, body, expectedUpdatedAt, markupLanguage, origin:note.origin };
        if (original?.id===id && api.draftDigest) record.expectedDigest=api.draftDigest(original);
        records.set(id, record);
      } else {
        record.title = title;
        record.body = body;
        record.markupLanguage = markupLanguage;
      }
      try { persist(record); }
      catch { throw block(record, failure('DRAFT_STORAGE', 'The draft could not be written to disk. Keep this window open or copy the text.')); }
      if (!record.blocked) {
        onStatus(id, 'Saving…');
        schedule(id);
      }
    }

    async function save(id) {
      let record;
      while ((record = records.get(id))) {
        if (record.blocked) throw failure(record.blocked.code, record.blocked.message);
        const sent = { title: record.title, body: record.body, markupLanguage: record.markupLanguage };
        try {
          record.sent = sent;
          persist(record);
          const expectedShare = record.origin?.shared === false ? '' : record.origin?.shareId;
          const update = typeof expectedShare === 'string' ? {...sent,expectedShare} : sent;
          if (record.expectedDigest) {
            update.expectedDigest=record.expectedDigest;
            update.expectedBook=record.origin?.book;
          }
          const updatedAt = await api.saveNote(id, update, record.expectedUpdatedAt);
          if (!Number.isFinite(updatedAt)) throw new Error('The editor did not receive a saved timestamp.');
          if (contentMatches(record, sent)) {
            forget(id);
          } else {
            record.expectedUpdatedAt = updatedAt;
            if (record.expectedDigest) record.expectedDigest=api.draftDigest(sent);
            delete record.sent;
            persist(record);
          }
          onSaved(id, updatedAt, sent);
          onStatus(id, records.has(id) ? 'Saving…' : 'Saved');
        } catch (err) {
          throw block(record, err);
        }
      }
    }

    function flush(id) {
      stopTimer(id);
      if (active.has(id)) return active.get(id);
      if (!records.has(id)) return Promise.resolve();
      const task = queue.then(() => save(id)).finally(() => {
        active.delete(id);
        // Edits occurring in completion callbacks can enqueue a fresh draft.
        if (records.has(id) && !records.get(id).blocked) schedule(id);
      });
      active.set(id, task);
      queue = task.catch(() => {});
      return task;
    }

    function retry(id) {
      const record = records.get(id);
      if (record?.blocked?.code === 'NOTE_CHANGED') {
        return Promise.reject(failure(record.blocked.code, record.blocked.message));
      }
      if (record) delete record.blocked;
      reported.delete(id);
      return flush(id);
    }

    function discard(id, expected) {
      if (active.has(id)) throw failure('SAVE_IN_PROGRESS', 'Wait for the current save to finish.');
      const latest = records.get(id);
      if (expected && latest && (!contentMatches(latest,expected) ||
          latest.expectedUpdatedAt !== expected.expectedUpdatedAt)) {
        throw failure('DRAFT_CHANGED','The copy was created. Your newer edits are still in the original draft.');
      }
      forget(id);
    }

    function reconcileOnRefresh(rawNotes) {
      const notes = new Map(rawNotes.map(note => [note.id, note]));
      for (const record of records.values()) {
        const { id } = record;
        if (active.has(id)) continue;
        const note = notes.get(id);
        if (!note || note.trashed || note.readOnly) {
          if (record.blocked?.code !== 'NOTE_UNAVAILABLE' || !reported.has(id)) {
            block(record, failure('NOTE_UNAVAILABLE', 'The original note is unavailable for editing. Your draft is kept here.'));
          }
          continue;
        }
        // Snapshots requested before a newer save sometimes finish after it.
        if (note.updatedAt < record.expectedUpdatedAt) continue;
        if (record.blocked?.code === 'NOTE_UNAVAILABLE' && note.updatedAt === record.expectedUpdatedAt) {
          delete record.blocked;
          reported.delete(id);
          persist(record);
        }
        if (contentMatches(note, record)) {
          forget(id);
          onSaved(id, note.updatedAt, note);
          onStatus(id, 'Saved');
        } else if (contentMatches(note, record.sent)) {
          // The previous run committed an intermediate edit and then terminated.
          record.expectedUpdatedAt = note.updatedAt;
          if (record.expectedDigest) record.expectedDigest=api.draftDigest(note);
          delete record.sent;
          delete record.blocked;
          persist(record);
          schedule(id);
        } else if (note.updatedAt > record.expectedUpdatedAt && record.expectedDigest &&
            record.expectedDigest === api.draftDigest(note) && record.origin?.book === note.notebookId &&
            (record.origin?.shared === false ? '' : record.origin?.shareId) === (note.shareId || '') &&
            record.markupLanguage === note.markupLanguage && !record.blocked) {
          record.expectedUpdatedAt = note.updatedAt;
          persist(record);
          schedule(id);
        } else if (note.updatedAt !== record.expectedUpdatedAt || (record.expectedDigest &&
              (record.expectedDigest!==api.draftDigest(note) || (record.origin?.book && record.origin.book!==note.notebookId)))) {
          if (record.blocked?.code !== 'NOTE_CHANGED' || !reported.has(id)) {
            block(record, failure('NOTE_CHANGED', 'This note changed elsewhere. Your draft is kept here.'));
          }
        } else if (record.blocked && !reported.has(id)) {
          block(record, record.blocked);
        } else if (!record.blocked && !timers.has(id)) {
          schedule(id);
        }
      }
    }

    return Object.freeze({
      edit, flush, retry, discard, reconcileOnRefresh,
      pending: id => records.has(id),
      canRetry: id => {
        const reason = records.get(id)?.blocked?.code;
        return !!reason && !active.has(id) && !['NOTE_CHANGED','NOTE_UNAVAILABLE'].includes(reason);
      },
      failure: id => records.get(id)?.blocked?.message || '',
      all: () => Array.from(records.values(), draftOf),
      overlay: note => {
        const record = note && !note.readOnly && !note.trashed && !note.privacyLocked && records.get(note.id);
        return record ? { ...note, title: record.title, body: record.body, markupLanguage: record.markupLanguage } : note;
      },
    });
  }

  window.LotsDrafts = Object.freeze({ create });
})();
