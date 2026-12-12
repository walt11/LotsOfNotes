// Notebook tools for the writing window. All labels and user data enter the DOM as text.
(() => {
  'use strict';

  function element(tag, className, text) {
    const item = document.createElement(tag);
    if (className)
      item.className = className;
    if (text !== undefined)
      item.textContent = text;
    return item;
  }

  function button(className, text) {
    const item = element('button', className, text);
    item.type = 'button';
    return item;
  }

  function sheet(title, searchLabel, placeholder, initialResult) {
    const root = document.querySelector('#lots-app');
    if (!root || root.querySelector('.ln-dialog-wrap'))
      return null;
    const previous = document.activeElement;
    const overlay = element('div', 'ln-dialog-wrap lnt-overlay');
    const panel = element('section', 'lnt-sheet');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', title);
    const heading = element('h2', '', title);
    const subheading = element('div', 'lnt-sub');
    const header = element('div', 'lnt-head');
    const done = button('lnt-done', title === 'Tags' ? 'Done' : 'Cancel');
    header.append(heading, done);
    const filter = element('input', 'lnt-search');
    filter.type = 'search';
    filter.setAttribute('aria-label', searchLabel);
    filter.placeholder = placeholder;
    filter.autocomplete = 'off';
    const list = element('div', 'lnt-list');
    const notice = element('div', 'lnt-notice');
    notice.setAttribute('role', 'status');
    panel.append(header, subheading, filter, list, notice);
    overlay.append(panel);
    root.append(overlay);

    let resolve, result = initialResult, busy = false, dismissed = false;
    const finished = new Promise(complete => {
      resolve = complete;
    });
    function dismiss(privacyChanged) {
      if (dismissed || (busy && !privacyChanged))
        return;
      dismissed = true;
      window.removeEventListener('lots-privacy-change', onPrivacyChange);
      overlay.remove();
      if (!privacyChanged)
        previous?.focus?.({preventScroll: true});
      resolve(privacyChanged ? initialResult : result);
    }
    const close = () => dismiss(false);
    const onPrivacyChange = () => dismiss(true);
    window.addEventListener('lots-privacy-change', onPrivacyChange, {once: true});
    async function run(work) {
      if (busy || !overlay.isConnected)
        return;
      busy = true;
      panel.setAttribute('aria-busy', 'true');
      done.disabled = true;
      filter.readOnly = true;
      list.inert = true;
      notice.textContent = '';
      try {
        await work();
      } catch (error) {
        notice.textContent = error?.message || 'Could not complete this action.';
      } finally {
        busy = false;
        list.inert = false;
        filter.readOnly = false;
        done.disabled = false;
        panel.removeAttribute('aria-busy');
      }
    }
    done.onclick = close;
    overlay.addEventListener('click', event => {
      event.stopPropagation();
      if (event.target === overlay)
        close();
    });
    overlay.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      const rows = [...list.querySelectorAll('button.lnt-row:not(:disabled)')];
      if (['ArrowDown', 'ArrowUp'].includes(event.key) && rows.length) {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const index = rows.indexOf(document.activeElement);
        rows[index < 0 ? (delta < 0 ? rows.length - 1 : 0) : (index + delta + rows.length) % rows.length].focus();
      } else if (event.key === 'Enter' && event.target === filter) {
        event.preventDefault();
        rows[0]?.click();
      } else if (event.key === 'Tab') {
        const controls = [...panel.querySelectorAll('input:not(:disabled), button:not(:disabled)')].filter(
            node => !node.closest('[inert]') && node.offsetParent !== null);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && event.target === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && event.target === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    });
    filter.focus();
    return {
      filter,
      list,
      subheading,
      notice,
      finished,
      close,
      run,
      active: () => !dismissed && overlay.isConnected,
      result(value) {
        if (!dismissed)
          result = value;
      }
    };
  }

  const normalized = text => String(text || '').trim().normalize('NFC').toLocaleLowerCase();

  async function editTags(noteId, options = {}) {
    const ui = sheet('Tags', 'Find or create a tag', 'Find or create a tag…', false);
    if (!ui)
      return false;
    const api = window.notesAPI;
    let data, limit = 60;
    function render() {
      ui.list.replaceChildren();
      const query = normalized(ui.filter.value);
      const tags = data.tags.filter(tag => normalized(tag.title).includes(query))
                       .sort((a, b) => Number(b.applied) - Number(a.applied) || a.title.localeCompare(b.title));
      if (data.writable && query && !tags.some(tag => normalized(tag.title) === query)) {
        const name = ui.filter.value.trim();
        const add = button('lnt-row lnt-create', 'Create “' + name + '”');
        add.dataset.tagCreate = '';
        add.onclick = () => update({title: name}, true);
        ui.list.append(add);
      }
      for (const tag of tags.slice(0, limit)) {
        const entry = element('div', 'lnt-entry');
        const row = button('lnt-row', '');
        row.dataset.tagId = tag.id;
        row.setAttribute('aria-label', tag.title);
        row.setAttribute('aria-pressed', String(tag.applied));
        const check = element('span', tag.applied ? 'lnt-check on' : 'lnt-check', tag.applied ? '✓' : '');
        check.setAttribute('aria-hidden', 'true');
        row.append(check, element('span', 'lnt-label', tag.title));
        row.disabled = !data.writable;
        row.onclick = () => update(tag, !tag.applied);
        entry.append(row);
        if (options.onTag) {
          const view = button('lnt-go', '↗');
          view.title = 'View notes tagged ' + tag.title;
          view.setAttribute('aria-label', view.title);
          view.onclick = () => {
            ui.close();
            options.onTag(tag.title);
          };
          entry.append(view);
        }
        ui.list.append(entry);
      }
      if (tags.length > limit) {
        const more = button('lnt-more', 'Show more tags');
        more.onclick = () => {
          limit += 60;
          render();
        };
        ui.list.append(more);
      }
      if (!ui.list.childElementCount) {
        ui.list.append(
            element('p', 'lnt-empty', data.writable ? 'Type a name to add your first tag.' : 'No matching tags.'));
      }
    }
    async function update(tag, apply) {
      await ui.run(async () => {
        const changed = await api.changeTag(noteId, tag, apply);
        if (!ui.active())
          return;
        ui.result(true);
        // Re-read relationships after each write to pick up edits from sync.
        data = await api.noteTags(noteId);
        if (!ui.active())
          return;
        ui.filter.value = '';
        limit = 60;
        render();
        ui.notice.textContent = (apply ? 'Added ' : 'Removed ') + changed.title + '.';
      });
      if (ui.active())
        ui.filter.focus();
    }
    await ui.run(async () => {
      data = await api.noteTags(noteId);
      if (!ui.active())
        return;
      ui.subheading.textContent = data.title;
      if (!data.writable)
        ui.filter.placeholder = 'Find a tag…';
      ui.filter.oninput = () => {
        limit = 60;
        render();
      };
      render();
    });
    return ui.finished;
  }

  async function pickNote({excludeId = ''} = {}) {
    const ui = sheet('Link to note', 'Find a note', 'Search notes or notebooks…', null);
    if (!ui)
      return null;
    const api = window.notesAPI;
    let choices = [], limit = 45;
    const fullDate = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'});
    function render() {
      const query = normalized(ui.filter.value);
      const filtered = choices.filter(
          note => normalized(note.title).includes(query) || normalized(note.notebook).includes(query));
      ui.list.replaceChildren();
      for (const note of filtered.slice(0, limit)) {
        const row = button('lnt-row lnt-note-choice', '');
        row.dataset.linkId = note.id;
        const description = note.notebook || 'Notebook';
        row.append(element('strong', 'lnt-label', note.title), element('small', 'lnt-label', description));
        row.title = description + (note.updatedAt ? ' · ' + fullDate.format(new Date(note.updatedAt)) : '');
        row.onclick = async () => {
          let verified = null;
          await ui.run(async () => {
            verified = await api.linkTarget(note.id, excludeId);
          });
          if (verified && ui.active()) {
            ui.result(verified);
            ui.close();
          }
        };
        ui.list.append(row);
      }
      if (filtered.length > limit) {
        const more = button('lnt-more', 'Show more notes');
        more.onclick = () => {
          limit += 45;
          render();
        };
        ui.list.append(more);
      }
      if (!filtered.length)
        ui.list.append(
            element('p', 'lnt-empty', query ? 'No matching notes.' : 'No other notes in your library.'));
    }
    await ui.run(async () => {
      choices = await api.linkChoices(excludeId);
      if (!ui.active())
        return;
      ui.filter.oninput = () => {
        limit = 45;
        render();
      };
      render();
    });
    return ui.finished;
  }

  window.LotsNoteTools = Object.freeze({editTags, pickNote});
})();
