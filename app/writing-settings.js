// These preferences affect the Mac workspace. Editing a preference never rewrites a note.
(() => {
  'use strict';
  const fonts = {
    system: '-apple-system,BlinkMacSystemFont,sans-serif',
    serif: 'Georgia,serif',
    rounded: 'ui-rounded,"Hiragino Maru Gothic ProN",-apple-system,sans-serif',
    mono: 'ui-monospace,Menlo,monospace'
  };
  const defaults = Object.freeze({lineLength:17, font:'Arial', size:14, leading:1, paragraph:0.5,
    appearance:'light', skin:'classic', tree:'classic', theme:'blue', showTutorials:false});
  const number = (value, min, max, fallback) =>
    Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  function normalize(stored = {}) {
    stored = stored || {};
    return {
      lineLength:Math.round(number(stored.lineLength, 0, 17, defaults.lineLength)),
      autoWidth:typeof stored.autoWidth === 'boolean' ? stored.autoWidth : !Number.isFinite(stored.lineLength),
      showTutorials:stored.showTutorials === true,
      horizontalScroll:stored.horizontalScroll === true,
      font:(Object.hasOwn(fonts, stored.font) || window.LotsFonts?.valid(stored.font)) ? stored.font : defaults.font,
      size:Math.round(number(stored.size, 12, 26, defaults.size)),
      leading:number(stored.leading, 1, 2, defaults.leading),
      paragraph:number(stored.paragraph, 0, 1.2, defaults.paragraph),
      tree:['minimal','premium','explorer','native','color'].includes(stored.tree) ? stored.tree : defaults.tree,
      skin:['journal','studio','terminal','editorial','blueprint'].includes(stored.skin) ? stored.skin : defaults.skin,
      appearance:['system','light','dark'].includes(stored.appearance) ? stored.appearance : defaults.appearance,
      theme:['blue','sage','plum','graphite'].includes(stored.theme) ? stored.theme : defaults.theme
    };
  }
  // Preserve a saved width (including Full). A profile with no width yet gets a
  // responsive layout and a capped text column when entering Focus.
  function applyAppearance(root, stored) {
    const values = normalize(stored);
    root.dataset.appearance = values.appearance;
    root.dataset.theme = values.theme;
    root.dataset.skin = values.skin;
    root.dataset.tree = values.tree;
    root.dataset.night = String(values.appearance === 'dark' ||
      (values.appearance === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches));
    root.dataset.typeface = values.font;
    root.dataset.measure = values.autoWidth ? 'automatic' : 'custom';
    const style = root.style;
    style.setProperty('--writing-max', values.autoWidth || values.lineLength === 17 ? 'none' : (480 + 40 * values.lineLength) + 'px');
    style.setProperty('--writing-margin', values.autoWidth ? 'clamp(16px,3vw,32px)' : '12px');
    style.setProperty('--writing-font', Object.hasOwn(fonts,values.font) ? fonts[values.font] : window.LotsFonts.css(values.font));
    style.setProperty('--writing-size', values.size + 'px');
    style.setProperty('--writing-leading', String(values.leading));
    style.setProperty('--writing-paragraph', values.paragraph + 'em');
    if (root === document.body) return;
    // The lock screen deliberately sits outside the protected workspace.
    const active = getComputedStyle(root);
    for (const name of ['ink','dim','paper','accent','action-ink'])
      document.documentElement.style.setProperty('--lots-lock-' + name, active.getPropertyValue('--' + name));
  }
  function mount(root, {get, save, onAction, hasDraft, onAccountChange, updates, showBackupStatus}) {
    let openPanel, category = 'writing';
    const apply = () => applyAppearance(root, get());
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',apply);
    function open(start) {
      if (openPanel) { openPanel.querySelector('[data-close]').focus(); return; }
      if (root.querySelector('[aria-modal="true"]')) return;
      const previous = document.activeElement;
      const overlay = document.createElement('div');
      overlay.className = 'ln-settings-overlay';
      overlay.innerHTML = `<section class="ln-settings-panel" role="dialog" aria-modal="true" aria-labelledby="ln-settings-title">
        <header><h2 id="ln-settings-title">Settings</h2>
        <button class="ln-button" type="button" data-undo-reset hidden>Undo reset</button><button type="button" data-close aria-label="Close settings">Done</button></header>
        <div class="ln-settings-inside"><nav aria-label="Settings categories">
          <button type="button" data-page="writing">Writing</button>
          <button type="button" data-page="appearance">Appearance</button>
          <button type="button" data-page="sync">Sync</button>
          <button type="button" data-page="sharing">Sharing</button>
          <button type="button" data-page="privacy">Privacy</button>
          <button type="button" data-page="import">Import</button>
          <button type="button" data-page="backups">Backups</button>
          <button type="button" data-page="recovery">Recovery</button>
          <button type="button" data-page="updates">Software Updates</button>
        </nav>
        <div class="ln-settings-content">
        <div data-section="writing" class="ln-settings-fields">
        <h3>Writing</h3>
        <div class="ln-type-preview"><strong>Lake survey plan</strong><p>Follow the western shore to the inlet.</p></div>
        <label for="ln-writing-font">Font</label><select id="ln-writing-font" data-pref="font"><option value="system">System</option><option value="serif">Serif</option><option value="rounded">Rounded</option><option value="mono">Monospaced</option></select>
        <label for="ln-writing-size">Text size</label><div><output for="ln-writing-size"></output><input type="range" id="ln-writing-size" data-pref="size" min="12" max="26"></div>
        <label for="ln-line-spacing">Line spacing</label><div><output for="ln-line-spacing"></output><input type="range" id="ln-line-spacing" data-pref="leading" min="1" max="2" step=".05"></div>
        <label for="ln-paragraph-spacing">Paragraph spacing</label><div><output for="ln-paragraph-spacing"></output><input type="range" id="ln-paragraph-spacing" data-pref="paragraph" min="0" max="1.2" step=".05"></div>
        <label for="ln-line-length">Line length</label><div><output for="ln-line-length"></output><input type="range" id="ln-line-length" data-pref="lineLength" min="0" max="17" step="1"></div>
        <label class="ln-auto-width"><input type="checkbox" data-pref="autoWidth">Use a comfortable line length in Focus mode</label>
        <p class="ln-reset-info">Reset font, text size, spacing and line length.</p>
        <button type="button" data-reset>Restore writing defaults</button>
        </div>
        <div data-section="appearance" class="ln-settings-fields" hidden>
        <h3>Appearance</h3>
        <label for="ln-skin">Theme</label><select id="ln-skin" data-pref="skin">
          <option value="classic">Classic</option><option value="journal">Journal</option>
          <option value="studio">Studio</option><option value="terminal">Terminal</option>
          <option value="editorial">Editorial</option><option value="blueprint">Blueprint</option>
        </select>
        <div class="ln-skin-sample" aria-hidden="true"><strong>Field notes</strong><span>Observations from the trail</span></div>
        <label for="ln-tree">Notebook tree</label><select id="ln-tree" data-pref="tree">
          <option value="classic">Classic</option><option value="minimal">Minimalist</option>
          <option value="premium">Premium Library</option><option value="explorer">Structured Explorer</option>
          <option value="native">Native Apple</option><option value="color">Color-coded</option>
        </select>
        <div class="ln-tree-preview" aria-label="Notebook style preview">
          <strong>▾ Trips</strong><span>↳ Hiking</span>
        </div>
        <label for="ln-appearance">Window</label><select id="ln-appearance" data-pref="appearance"><option value="system">Follow system</option><option value="light">Light</option><option value="dark">Dark</option></select>
        <label for="ln-theme">Accent</label><select id="ln-theme" data-pref="theme"><option value="blue">Blue</option><option value="sage">Sage</option><option value="plum">Plum</option><option value="graphite">Graphite</option></select>
        <label for="ln-tutorial">Joplin tutorial notes</label><select id="ln-tutorial" data-pref="showTutorials"><option value="false">Hide</option><option value="true">Show</option></select>
        <label for="ln-shift">Shift + scroll</label><select id="ln-shift" data-pref="horizontalScroll">
          <option value="false">Zoom note</option><option value="true">Scroll horizontally</option>
        </select>
        <p class="ln-reset-info">Reset theme, tree, window and accent. Tutorial and scrolling preferences stay the same.</p>
        <button type="button" data-reset-appearance>Restore appearance defaults</button>
        </div>
        <div data-section="account" class="la-sheet" hidden></div>
        <div data-section="privacy" hidden><h3>Privacy</h3>
        <p>Protect notes, notebooks or this app on this Mac with Touch ID or your login password. Manage Joplin encryption in Sync.</p>
        <button class="ln-button" type="button" data-open="privacy-settings">Manage access locks…</button>
        <details class="ln-policy"><summary>Privacy Policy</summary>
          <article aria-label="Privacy Policy"></article>
          <button type="button" class="ln-button" data-open="public-policy">View public privacy policy ↗</button>
          <button type="button" class="ln-button" data-open="privacy-contact">Contact through GitHub ↗</button>
        </details></div>
        <div data-section="import" hidden><h3>Import</h3><p>Select the original UpNote export to review notebook placement and missing files before importing.</p>
        <button class="ln-button" type="button" data-open="import-upnote">Import from UpNote…</button>
        <h4>Markdown</h4><p>Choose individual notes or restore a folder exported by LotsOfNotes.</p>
        <button class="ln-button" type="button" data-open="import-md">Markdown files…</button>
        <button class="ln-button" type="button" data-open="import-portable">Markdown with files and folders…</button></div>
        <div data-section="backups" hidden>
          <h3>Automatic backups</h3>
          <p>Back up private and shared notebooks across all spaces, including read-only shares. Restoring creates private copies. Locked, deleted, encrypted and conflicting notes are excluded.</p>
          <p data-backup-status role="status" style="white-space:pre-line;overflow-wrap:anywhere">Off</p>
          <button class="ln-button emphasis" type="button" data-open="library-backups">Set up backups…</button>
          <button class="ln-button" type="button" data-open="backup-now" hidden>Back up now</button>
          <p>Enable password protection in backup settings. Choose a private local folder outside cloud storage. Keep LotsOfNotes open and unlocked. Missed backups run when you return.</p>
          <button class="ln-button" data-open="stop-backup" type="button" hidden>Stop after current file</button>
          <h3>Library health</h3>
          <button class="ln-button" data-open="library-health" type="button">Check library and attachments…</button>
          <button class="ln-button" data-open="clean-cache" type="button">Clean eligible downloads</button>
          <p>Before imports and notebook removal, local recovery points save eligible active note text without attachments. They use your library backup password when configured.</p>
          <button class="ln-button" data-open="local-recovery" type="button">Restore a recovery point…</button>
          <h3>Restore a backup</h3>
          <p>Choose a dated folder to import a separate copy. Existing notes stay in place.</p>
          <button class="ln-button" type="button" data-open="verify-backup">Verify backup…</button>
          <button class="ln-button" type="button" data-open="import-portable">Restore from folder…</button>
        </div>
        <div data-section="updates" hidden>
          <h3>Software Updates</h3>
          <p data-version></p>
          <p role="status" data-update-status>Loading update settings…</p>
          <button type="button" class="ln-button emphasis" data-check disabled>Check for Updates</button>
          <p data-last-check></p>
          <label class="ln-auto-width"><input type="checkbox" data-update="automatic" disabled> Check daily for stable releases</label>
          <label class="ln-auto-width"><input type="checkbox" data-update="download" disabled> Download automatically</label>
          <p>Choose when to install an update in the Mac update window. Automatic downloads can install when you quit. GitHub receives update requests without your notes or credentials.</p>
        </div>
        <div data-section="recovery" hidden><h3>Saved drafts</h3><p data-saved-drafts></p>
        <button class="ln-button" type="button" data-open="recover">Recover a draft…</button>
        <h4>Other recovery options</h4><p>Import a separate copy of an earlier snapshot or check the server connection for missing changes.</p>
        <button type="button" class="ln-button" data-route="backups">Restore from Backups</button>
        <button type="button" class="ln-button" data-route="sync">Check Sync</button></div>
        </div></div></section>`;
      const policy = document.getElementById('lots-privacy-policy')?.content.textContent.trim();
      const article = overlay.querySelector('.ln-policy article');
      for (const block of (policy || '').split('\n\n')) {
        const [title, ...lines] = block.split('\n');
        if (title && title !== 'Privacy Policy') {
          const heading = document.createElement('h4');
          heading.textContent = title;
          article.append(heading);
        }
        const paragraph = document.createElement('p');
        paragraph.textContent = policy ? lines.join('\n') : 'Open the public version below to read the policy.';
        article.append(paragraph);
      }
      const fontPicker = overlay.querySelector('#ln-writing-font');
      function populateFonts() {
        const selected = normalize(get()).font;
        const names = window.LotsFonts?.list() || [];
        if (!names.includes(defaults.font)) names.unshift(defaults.font);
        while (fontPicker.options.length > 4) fontPicker.remove(4);
        for (const name of names) fontPicker.append(new Option(name,name));
        if (!Object.hasOwn(fonts,selected) && !names.includes(selected))
          fontPicker.append(new Option(selected + ' (unavailable)',selected));
        fontPicker.value = selected;
      }
      populateFonts();
      window.addEventListener('lots-fonts-ready',populateFonts);
      openPanel = overlay;
      const peers = [...root.children].filter(child => child instanceof HTMLElement && !child.inert);
      peers.forEach(child => { child.inert = true; });
      root.append(overlay);
      const host = overlay.querySelector('[data-section="account"]');
      const content = overlay.querySelector('.ln-settings-content');
      const pages = [...overlay.querySelectorAll('[data-page]')];
      const done = overlay.querySelector('[data-close]');
      const undo = overlay.querySelector('[data-undo-reset]');
      let savedValues, resetTimer;
      function clearUndo() {
        clearTimeout(resetTimer);
        undo.hidden=true;
        savedValues=null;
      }
      function reset(values) {
        const current=normalize(get());
        savedValues=Object.fromEntries(Object.keys(values).map(key=>[key,current[key]]));
        save({...current,...values});
        apply(); paint();
        undo.hidden=false;
        clearTimeout(resetTimer);
        resetTimer=setTimeout(clearUndo,12000);
      }
      let busy = false, accountActive = false;
      function paint() {
        const values = normalize(get());
        for (const input of overlay.querySelectorAll('[data-pref]')) {
          const key = input.dataset.pref, value = values[key];
          if (input.type === 'checkbox') { input.checked = value; continue; }
          input.value = String(value);
          const output = input.previousElementSibling;
          if (input.type !== 'range' || !output) continue;
          const label = key === 'lineLength' ? (value === 17 ? 'Full width' : (480 + value * 40) + ' px') :
            key === 'size' ? value + ' px' : key === 'leading' ? value + '×' : value + ' em';
          output.value = label;
          input.setAttribute('aria-valuetext', label);
        }
      }
      function releaseAccount() {
        if (!accountActive) return;
        accountActive = false;
        host.querySelectorAll('input[type=password]').forEach(input => { input.value = ''; });
        host.replaceChildren();
        onAccountChange?.();
      }
      function close(event) {
        if (!overlay.isConnected || (busy && event?.type !== 'lots-privacy-change')) return;
        clearTimeout(updateTimer);
        clearUndo();
        window.removeEventListener('lots-privacy-change', close);
        releaseAccount();
        window.removeEventListener('lots-fonts-ready',populateFonts);
        overlay.remove(); openPanel = null;
        peers.forEach(child => { child.inert = false; });
        if (previous?.isConnected) previous.focus({preventScroll:true});
      }
      function renderAccount(kind) {
        accountActive = true;
        const body = document.createElement('div'), heading = document.createElement('h3');
        const spinner = document.createElement('p'), message = document.createElement('div');
        body.className = 'la-body';
        spinner.className = 'la-busy';
        spinner.setAttribute('role','status'); spinner.hidden = true;
        message.className = 'la-message';
        heading.textContent = kind === 'sharing' ? 'Notebook invitations' : 'Sync';
        host.replaceChildren(heading,body,spinner,message);
        function tell(text,error=false) {
          message.setAttribute('role', error ? 'alert' : 'status');
          message.classList.toggle('la-error', error);
          message.textContent = text;
        }
        async function run(text,fn,dismissible=false) {
          if (busy || !body.isConnected || body.inert) return;
          busy = !dismissible;
          done.disabled = busy;
          for (const page of pages) page.disabled = busy;
          body.inert = true; spinner.textContent = text; spinner.hidden = false; tell('');
          try { await fn(); }
          catch (e) { tell(e.message || 'Please try again.',true); }
          finally {
            if (body.isConnected) {
              busy = done.disabled = body.inert = false;
              for (const page of pages) page.disabled = false;
              spinner.hidden = true;
            }
          }
        }
        window.LotsAccount.renderSettingsPage(kind, {body, close, tell, run, select})
          .catch(error => tell(error.message,true));
      }
      const check = overlay.querySelector('[data-check]');
      let updateTimer, request = 0;
      async function refreshUpdates(action,value) {
        clearTimeout(updateTimer);
        const id = ++request;
        const status = overlay.querySelector('[data-update-status]');
        try {
          const info = await updates(action,value);
          if (id !== request || !overlay.isConnected || category !== 'updates') return;
          overlay.querySelector('[data-version]').textContent = 'LotsOfNotes ' + info.version + ' (build ' + info.build + ')';
          status.textContent = info.message;
          overlay.querySelector('[data-last-check]').textContent = info.checked ?
            'Last checked ' + new Date(info.checked).toLocaleString() : 'No checks yet';
          for (const box of overlay.querySelectorAll('[data-update]')) {
            box.checked = info[box.dataset.update];
            box.disabled = !info.enabled || (box.dataset.update === 'download' && !info.automatic);
          }
          check.disabled = !info.enabled || info.busy;
          check.textContent = info.sparkle ? (info.waiting ? 'Finish Saving…' : info.available ? 'View Update…' : 'Check for Updates') : info.ready && info.busy ? 'Restarting…' : info.ready ? 'Restart and Update' : info.available && !info.busy ? 'Download Update' : 'Check for Updates';
          check.onclick = () => refreshUpdates(info.ready ? 'restart' : 'check');
          updateTimer = setTimeout(() => refreshUpdates(),info.busy ? 500 : 3000);
        } catch {
          if (id !== request || !overlay.isConnected || category !== 'updates') return;
          status.textContent = 'Unable to load or save update settings.';
          for (const box of overlay.querySelectorAll('[data-update]')) box.disabled = true;
          check.textContent = 'Retry';
          check.disabled = false;
          check.onclick = () => refreshUpdates();
        }
      }
      for (const box of overlay.querySelectorAll('[data-update]'))
        box.onchange = () => refreshUpdates(box.dataset.update,box.checked);
      function select(name) {
        if (busy || !overlay.isConnected) return;
        const isAccount = name === 'sync' || name === 'sharing';
        if (accountActive && category === name) return;
        releaseAccount();
        category = name;
        clearTimeout(updateTimer);
        if (name === 'updates') refreshUpdates();
        for (const page of pages) {
          if (page.dataset.page === name) page.setAttribute('aria-current','page');
          else page.removeAttribute('aria-current');
        }
        for (const section of content.querySelectorAll('[data-section]'))
          section.hidden = section.dataset.section !== (isAccount ? 'account' : name);
        content.scrollTop = 0;
        if (isAccount) renderAccount(name);
        if (name === 'backups') showBackupStatus?.();
        if (name === 'recovery') {
          const available = hasDraft();
          overlay.querySelector('[data-open="recover"]').hidden = !available;
          overlay.querySelector('[data-saved-drafts]').textContent = available
            ? 'Review your saved drafts and restore a separate copy.'
            : 'There are no saved drafts to recover on this Mac.';
        }
      }
      window.addEventListener('lots-privacy-change', close, {once:true});
      overlay.addEventListener('input', event => {
        const input = event.target.closest('[data-pref]');
        if (!input) return;
        const key = input.dataset.pref;
        const next = normalize(get());
        next[key] = input.type === 'range' ? Number(input.value) : input.type === 'checkbox' ? input.checked :
          ['showTutorials','horizontalScroll'].includes(key) ? input.value === 'true' : input.value;
        if (key === 'lineLength') next.autoWidth = false;
        if (key === 'autoWidth' && next.autoWidth) next.lineLength = 17;
        if (savedValues && Object.hasOwn(savedValues,key)) clearUndo();
        save(next); apply(); paint();
      });
      overlay.addEventListener('click', event => {
        event.stopPropagation();
        const button = event.target.closest('button');
        if (event.target === overlay || button === done) close();
        else if (button===undo && savedValues) {
          save({...normalize(get()),...savedValues});
          clearUndo(); apply(); paint(); done.focus();
        } else if (button?.hasAttribute('data-reset-appearance')) {
          const {appearance,theme,skin,tree} = defaults;
          reset({appearance,theme,skin,tree});
        } else if (button?.hasAttribute('data-reset')) {
          const {lineLength,font,size,leading,paragraph}=defaults;
          reset({lineLength,font,size,leading,paragraph,autoWidth:true});
        } else if (button?.dataset.page) select(button.dataset.page);
        else if (button?.dataset.route) { select(button.dataset.route); overlay.querySelector('[aria-current=page]').focus(); }
        else if (button?.dataset.open) onAction(button.dataset.open);
      });
      overlay.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); return; }
        if (event.key !== 'Tab') return;
        const items = [...overlay.querySelectorAll('button,select,input,summary,a[href]')].filter(item =>
            item.getClientRects().length && !item.matches(':disabled') && !item.closest('[inert]'));
        if (!items.length) { event.preventDefault(); return; }
        if (event.shiftKey && items[0] === document.activeElement) { event.preventDefault(); items.at(-1).focus(); }
        else if (!event.shiftKey && items.at(-1) === document.activeElement) { event.preventDefault(); items[0].focus(); }
      });
      paint(); select(start || category); done.focus();
    }
    apply();
    return {open, apply};
  }
  window.LotsWritingSettings = {mount,applyAppearance};
})();

