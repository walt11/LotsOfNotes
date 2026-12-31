/* Publish one note using Joplin's authenticated ShareService and synchronizer. */
(() => {
  'use strict';

  function backend({ Note, Folder, Setting, share, syncInfo, store, reg, isReadOnly, accessible }) {
    function encryption() {
      const encrypted = Boolean(syncInfo.getEncryptionEnabled());
      return { encrypted, blocked: encrypted && !Setting.value('encryption.allowUnencryptedUploads') };
    }
    async function local(id) {
      if (!/^[a-f0-9]{32}$/i.test(id)) throw new Error('This note is unavailable.');
      const note = await Note.load(id);
      if (!note || note.encryption_applied || note.is_locked || note.is_conflict || note.deleted_time ||
          isReadOnly(Note, note) || ![1, 2].includes(note.markup_language))
        throw new Error('This note is unavailable for publishing.');
      const folders = await Folder.all({ fields:['id','parent_id','share_id','encryption_applied','deleted_time'], includeDeleted:false });
      const byId = new Map(folders.map(folder => [folder.id, folder]));
      if (!accessible(note, folders)) throw new Error('Unlock this note to manage its public link.');
      const seen = new Set(), shareIds = new Set(note.share_id ? [note.share_id] : []);
      let parent = note.parent_id;
      while (parent) {
        const folder = byId.get(parent);
        if (seen.has(parent) || !folder || folder.encryption_applied || folder.deleted_time || isReadOnly(Folder, folder))
          throw new Error('This notebook is unavailable for publishing.');
        seen.add(parent);
        if (folder.share_id) shareIds.add(folder.share_id);
        parent = folder.parent_id;
      }
      if (!seen.size) throw new Error('This note is unavailable for publishing.');
      return { note, shareIds };
    }

    async function authorized(id) {
      const {note, shareIds} = await local(id);
      if (!share.enabled) throw new Error('Connect to Joplin Server in Sync settings to publish a note.');
      if (shareIds.size) {
        // A notebook editor can edit notes without controlling their public access.
        const shares = await share.refreshShares();
        for (const shareId of shareIds) {
          const owner = shares.find(s => s.id === shareId)?.user?.id;
          if (!owner || owner !== share.userId) throw new Error('Only the owner of a shared notebook can publish its notes.');
        }
        const fresh = await local(id);
        if (fresh.note.parent_id !== note.parent_id || fresh.shareIds.size !== shareIds.size ||
            [...fresh.shareIds].some(shareId => !shareIds.has(shareId)))
          throw new Error('This note moved. Reopen publishing to review its access.');
        return fresh.note;
      }
      return note;
    }

    async function state(id) {
      const note = await authorized(id);
      let records;
      try { records = await share.loadSharesByItem(id); }
      catch (error) {
        // An unsynchronized note may not exist under the server's item endpoint.
        // Its authenticated full list still tells us whether a link exists.
        if (Number(error?.code) !== 404) throw error;
        records = await share.refreshShares();
      }
      const entries = records.filter(item => item.note_id === id);
      const latest = await authorized(id);
      const links = entries.map(entry => {
        const owner = entry.user?.id || entry.user_id;
        if (owner && owner !== share.userId) throw new Error('This link belongs to another account.');
        if (!share.userId || !/^[a-z0-9_-]{1,72}$/i.test(entry.id)) throw new Error('The server returned an invalid public link.');
        const address = new URL(share.shareUrl(share.userId, entry));
        if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password)
          throw new Error('The server returned an invalid public address.');
        return { url:address.href, recursive:Boolean(Number(entry.recursive)) };
      });
      return { id:note.id, title:latest.title || 'Untitled note', revision:latest.updated_time,
        folder:latest.parent_id, links, ...encryption() };
    }

    async function sync() {
      let s;
      // A scheduled pass can start first, and may have missed this note's text.
      for (let tries = 0; tries < 5; tries++) {
        await reg.waitForSyncFinishedThenSync();
        s = store.getState();
        if (!s.syncStarted || s.mustAuthenticate || s.syncReport?.errors?.length) break;
      }
      if (s.mustAuthenticate) throw new Error('Sign in to Joplin Server again.');
      if (s.syncReport?.errors?.length) throw new Error('Synchronization reported an error. Check Sync settings and try again.');
    }
    function checkConsent(current, expected) {
      if (!expected || current.id !== expected.id || current.updated_time !== expected.revision || current.parent_id !== expected.folder)
        throw new Error('This note changed. Check its current contents before publishing.');
    }
    let writing = false;
    async function write(id, operation, expected, cancelled = () => false) {
      if (writing) throw new Error('A public link is already being updated.');
      writing = true;
      let sent = false;
      try {
        const current = await state(id);
        if (operation === 'create') {
          if (current.links.length) return current;
          if (current.blocked) throw new Error('Your encryption settings block publishing unencrypted notes.');
          checkConsent(await authorized(id), expected);
          // Synchronization also makes a newly created note available on the server.
          await sync();
          const fresh = await state(id);
          if (fresh.links.length) return fresh;
          const note = await authorized(id);
          checkConsent(note, expected);
          if (encryption().blocked) throw new Error('Your encryption settings block publishing unencrypted notes.');
          if (cancelled()) throw new Error('Publishing cancelled.');
          sent = true;
          await share.shareNote(id, false);
          await sync();
        } else if (operation === 'revoke') {
          if (!current.links.length) return current;
          const oldLinks = expected?.links || [];
          if (current.links.length !== oldLinks.length || current.links.some(link => !oldLinks.some(old => old.url === link.url)))
            throw new Error('Public links changed. Review the current links before revoking them.');
          await authorized(id);
          if (cancelled()) throw new Error('Unpublishing cancelled.');
          sent = true;
          await share.unshareNote(id);
          reg.scheduleSync(1000);
        } else throw new Error('Unknown public link action.');
        await share.refreshShares();
        const result = await state(id);
        if ((operation === 'create') !== Boolean(result.links.length)) throw new Error('The public link status could not be verified.');
        return result;
      } catch (error) {
        if (sent) throw new Error('The server may have updated the public link. Check its status before trying again.');
        throw error;
      } finally { writing = false; }
    }
    return { state, publish:(id, expected, cancelled) => write(id, 'create', expected, cancelled),
      unpublish:(id, expected, cancelled) => write(id, 'revoke', expected, cancelled) };
  }

  if (typeof window === 'undefined') { module.exports = { backend }; return; }
  let service, active;
  function connect() {
    const core = window.lotsRuntime, account = window.lotsAccountRuntime;
    if (service || !core || !account) return;
    const { Note, Folder, Setting, store, itemIsReadOnly, source } = core;
    service = backend({ Note, Folder, Setting, store, share:account.share, reg:account.reg, syncInfo:account.syncInfo,
      isReadOnly:(model, item) => itemIsReadOnly(model.modelType(), source, item, Setting.value('sync.userId'), store.getState().shareService),
      accessible:(note, folders) => window.LotsPrivacy?.canAccessNote(note.id, note.parent_id, folders) !== false });
  }
  window.addEventListener('lots-runtime-ready', connect, { once:true });
  connect();

  async function open(id) {
    await window.notesAPI.ready;
    if (!service) throw new Error('The publishing service is unavailable.');
    if (active) return active.done;
    const host = document.getElementById('lots-app'), previous = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'la-overlay lp-overlay';
    overlay.innerHTML = '<section class="la-sheet lp-sheet" role="dialog" aria-modal="true" aria-label="Publish note">' +
      '<header class="la-head"><h2>Publish note</h2><button type="button" class="la-close lp-close" aria-label="Close publish note">×</button></header>' +
      '<h3 class="lp-title"></h3><p class="la-copy lp-detail"></p><div class="lp-links"></div>' +
      '<div class="lp-actions"></div><div class="la-message" role="status"></div></section>';
    host.append(overlay);
    const q = selector => overlay.querySelector(selector), detail = q('.lp-detail'), status = q('[role="status"]');
    const links = q('.lp-links'), actions = q('.lp-actions'), closeButton = q('.lp-close');
    let info, busy = false, closed = false, resolve;
    const done = new Promise(finish => { resolve = finish; });
    function close(force = false) {
      if (closed || (busy && !force)) return;
      closed = true;
      overlay.remove();
      active = null;
      if (!force && previous?.isConnected) previous.focus({ preventScroll:true });
      resolve();
    }
    active = { done, close };
    closeButton.onclick = () => close();
    closeButton.focus();
    function button(parent, label, cls, run) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.className = cls;
      b.onclick = run; parent.append(b);
      return b;
    }
    function render() {
      q('.lp-title').textContent = info.title;
      actions.replaceChildren(); links.replaceChildren();
      if (info.links.length) {
        detail.textContent = 'Anyone with a public link can read this note and view its attachments.';
        for (const link of info.links) {
          const wrap = document.createElement('label'), input = document.createElement('input');
          wrap.className = 'la-field';
          wrap.append(document.createTextNode(link.recursive ? 'Public link including linked notes' : 'Public link'));
          input.readOnly = true; input.value = link.url; wrap.append(input); links.append(wrap);
          button(links, 'Copy link', 'la-primary lp-copy', () => run('Checking link…', async () => {
            const latest = await service.state(id);
            if (closed) return;
            if (!latest.links.some(current => current.url === link.url)) throw new Error('This link has been revoked.');
            require('electron').clipboard.writeText(link.url);
            status.textContent = 'Link copied.';
          }));
        }
        button(actions, 'Unpublish…', 'la-link la-danger lp-unpublish', () => {
          detail.textContent = 'Revoke all public links for this note? Anyone using these links will lose access.';
          links.replaceChildren(); actions.replaceChildren();
          const cancel = button(actions, 'Cancel', 'la-secondary', render);
          button(actions, 'Revoke public links', 'la-primary lp-confirm', () => run('Revoking public links…', async () => {
            info = await service.unpublish(id, info, () => closed);
            await window.notesAPI.organization?.preference('published.'+id,undefined);
            if (!closed) { render(); status.textContent = 'Public links revoked.'; }
          }));
          cancel.focus();
        });
      } else {
        detail.textContent = info.blocked ? 'End-to-end encryption is configured to block unencrypted uploads. This note cannot be published with that setting.' :
          'Anyone with the link will be able to read this note and its attachments. Future synced edits will appear at the same link.' +
          (info.encrypted ? ' Joplin will upload the published content without end-to-end encryption.' : '');
        if (!info.blocked) button(actions, 'Publish this note', 'la-primary lp-publish', () => run('Publishing this note…', async () => {
          info = await service.publish(id, info, () => closed);
          await window.notesAPI.organization?.preference('published.'+id,'1');
          if (!closed) { render(); status.textContent = 'Public link ready.'; }
        }));
      }
    }
    function safeMessage(error) {
      // Upstream HTTP diagnostics may include response bodies. Only the concise
      // application messages created here should be displayed in the sheet.
      if (error?.code === 401 || error?.code === 403) return 'Joplin Server denied access. Check the account and its publishing permission.';
      if (error?.message && /^(This |The server |Connect to |Unlock |Only the owner|A public link|Your encryption|Synchronization reported|Sign in to |Public links changed|Publishing cancelled|Unpublishing cancelled)/.test(error.message))
        return error.message;
      return 'Could not check public link status. Check the server connection and try again.';
    }
    async function load() {
      info = await service.state(id);
      if (!closed) { render(); status.textContent = ''; }
    }
    async function run(progress, task) {
      if (closed || busy) return;
      busy = true;
      status.classList.remove('la-error');
      status.textContent = progress;
      for (const control of overlay.querySelectorAll('button')) control.disabled = true;
      try { await task(); }
      catch (error) {
        if (!closed) {
          links.replaceChildren(); actions.replaceChildren(); detail.textContent = '';
          status.classList.add('la-error'); status.textContent = safeMessage(error);
          button(actions, 'Check status', 'la-secondary lp-refresh', () => run('Checking public links…', load));
        }
      } finally {
        busy = false;
        if (!closed) for (const control of overlay.querySelectorAll('button')) control.disabled = false;
      }
    }
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key !== 'Tab') return;
      const targets = [...overlay.querySelectorAll('button,input')].filter(el => !el.disabled && el.getClientRects().length);
      if (!targets.length) { event.preventDefault(); return; }
      if (!event.shiftKey && document.activeElement === targets.at(-1)) { event.preventDefault(); targets[0].focus(); }
      else if (event.shiftKey && document.activeElement === targets[0]) { event.preventDefault(); targets.at(-1).focus(); }
    });
    void run('Checking public links…', load);
    return done;
  }
  window.addEventListener('lots-privacy-change', () => active?.close(true));
  window.LotsPublish = Object.freeze({ open });
})();
