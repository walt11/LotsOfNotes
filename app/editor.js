// A visual editor for Joplin HTML notes. Templates parse imported markup in a
// separate inert document. Only newly constructed, allowlisted elements enter
// the privileged application window. The stored document never contains a
// machine-specific preview URL or a contenteditable control.
(() => {
  'use strict';

  const ID = /^[a-f0-9]{32}$/i;
  const attachmentModes = new Set(['text', 'thumbnail', 'small', 'medium', 'large']);
  const attachmentStyles = new Set(['row','compact','full','preview','audio-button']);
  function copyAttachmentMode(source, target, reference) {
    if (!/^:\/[0-9a-f]{32}$/i.test(reference)) return;
    if ((target.localName === 'img' || target.dataset.lonImage) && window.LotsAttachments?.framing(source.dataset.lonFraming))
      target.dataset.lonFraming = source.dataset.lonFraming;
    const style = source.dataset?.lonAttachmentStyle;
    if (attachmentStyles.has(style)) target.dataset.lonAttachmentStyle = style;
    const mode = source.dataset?.lonAttachmentMode;
    if (attachmentModes.has(mode))
      target.dataset.lonAttachmentMode = mode;
  }
  const TAGS = new Set(('p div br span strong em u s sub sup h1 h2 h3 h4 h5 h6 ' +
                        'ul ol li blockquote pre code mark hr table thead tbody tfoot tr th td ' +
                        'caption colgroup col dl dt dd details summary a img')
                           .split(' '));
  const DROP = new Set(('script style iframe frame frameset object embed link meta base ' +
                        'noscript svg math template form button select textarea video audio canvas')
                           .split(' '));
  const RETAG = {
    b: 'strong',
    i: 'em',
    del: 's',
    strike: 's',
    font: 'span',
    article: 'div',
    section: 'div',
    figure: 'div',
    figcaption: 'p',
    header: 'div',
    footer: 'div',
    main: 'div',
    body: 'div'
  };
  const SKIP_CLASS = /(?:^|\s)(?:joplin-source|joplin-editable-source|hljs-copy-button)(?:\s|$)/;
  const plain = (tag, cls, value) => {
    const el = document.createElement(tag);
    if (cls)
      el.className = cls;
    if (value !== undefined)
      el.textContent = value;
    return el;
  };

  const libraryLink = /^lotsofnotes:\/\/(?:note|notebook)\/[0-9a-f]{32}$/i;
  function safeTarget(value, image = false) {
    value = String(value || '').trim();
    if (!image && /^lotsofnotes:\/\/local\/[a-f0-9]{32}$/.test(value)) return value;
    if (!image && libraryLink.test(value)) return value.toLowerCase();
    const heading = !image && /^:\/([0-9a-f]{32})#([\w.-]{1,130})$/i.exec(value);
    if (heading) return ':/' + heading[1].toLowerCase() + '#' + heading[2];
    if (/^:\/[0-9a-f]{32}$/i.test(value))
      return value.toLowerCase();
    if (!image && /^#[\w.-]+$/.test(value))
      return value;
    if (!/^(?:https?:\/\/|mailto:)/i.test(value) || /[\u0000-\u0020\u007f]/.test(value))
      return '';
    try {
      const url = new URL(value);
      return image && url.protocol === 'mailto:' ? '' : url.href;
    } catch {
      return '';
    }
  }

  function color(value) {
    const text = (value || '').trim();
    const shape = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d+.,% /-]+\)|[a-z]{1,22})$/i;
    return shape.test(text) && CSS.supports('color', text) ? text : '';
  }

  function copyStyles(source, out) {
    const s = source.style;
    if (!s)
      return;
    const foreground = color(s.color || (source.localName === 'font' ? source.getAttribute('color') : ''));
    const background = color(s.backgroundColor);
    if (foreground)
      out.style.color = foreground;
    if (background)
      out.style.backgroundColor = background;
    if (/^(?:bold|[1-9]00)$/i.test(s.fontWeight))
      out.style.fontWeight = s.fontWeight;
    if (s.fontStyle === 'italic')
      out.style.fontStyle = s.fontStyle;
    const decoration = (s.textDecorationLine || s.textDecoration || '')
                           .split(/\s+/)
                           .filter(v => ['underline', 'line-through'].includes(v));
    if (decoration.length)
      out.style.textDecoration = decoration.join(' ');
    if (/^(left|right|center|justify|start|end)$/.test(s.textAlign))
      out.style.textAlign = s.textAlign;
    if (/^(\d{1,2}(\.\d{1,2})?(px|pt)|[0-3](\.\d{1,2})?em)$/.test(s.fontSize))
      out.style.fontSize = s.fontSize;
    if (['pre', 'pre-wrap', 'pre-line'].includes(s.whiteSpace))
      out.style.whiteSpace = s.whiteSpace;
    if (s.fontFamily && /^[a-z0-9,"' _-]{1,120}$/i.test(s.fontFamily))
      out.style.fontFamily = s.fontFamily;

  }

  // A final attachment is a non-editable island. Its blank typing line is a
  // view affordance and should disappear from stored HTML until it is used.
  function emptyWritingTail(node) {
    return node.matches?.('p[data-lon-writing-tail]') && !node.textContent &&
        !node.querySelector(':not(br)') && node.querySelectorAll('br').length <= 1;
  }

  function checklistBox(row) {
    const box = Array.from(row.querySelectorAll('input[type=checkbox]')).find(input => input.closest('li') === row);
    if (!box) return null;
    const prefix = document.createRange();
    prefix.setStart(row, 0);
    prefix.setEndBefore(box);
    if (prefix.toString().trim() || prefix.cloneContents().querySelector('br,ul,ol,table,hr,[data-lon-image],[data-lon-href],[data-lon-formula]'))
      return null;
    return box;
  }
  function newChecklistBox() {
    const box = plain('input', 'lon-check lon-task-marker');
    box.type = 'checkbox';
    box.setAttribute('contenteditable', 'false');
    box.setAttribute('aria-label', 'Checklist item');
    return box;
  }

  function prepareTaskRow(row, box) {
    row.classList.add('lon-task-row');
    row.classList.toggle('checked', box.checked);
    box.classList.add('lon-task-marker');
    // A synced task or a native split can contain just the control. Give the
    // browser an ordinary empty writing line, with no invisible text to save.
    if (!row.textContent.trim() && !row.querySelector('br,ul,ol,table,hr,[data-lon-image],[data-lon-href],[data-lon-formula]'))
      box.after(plain('br'));
  }

  function importedTaskState(item) {
    const list = item.parentElement;
    const flag = item.getAttribute('data-checked') ?? list?.getAttribute('data-checked');
    if (flag === 'true' || flag === 'false') return flag === 'true';
    const kind = item.getAttribute('data-list');
    if (kind === 'checked' || kind === 'unchecked') return kind === 'checked';
    if (list?.classList.contains('joplin-checklist') || list?.getAttribute('data-is-checklist') === '1' ||
        item.classList.contains('task-list-item') || item.getAttribute('data-type') === 'taskItem')
      return item.classList.contains('checked');
    return null;
  }

  // HTML notes may store each task as a paragraph beginning with a checkbox. Turn
  // adjacent task paragraphs into list rows so native list editing works on them too.
  function normalizeTaskParagraphs(fragment) {
    for (const box of fragment.querySelectorAll('input[type=checkbox]')) {
      const block = box.closest('p,div');
      if (!block || box.closest('li') || block.querySelectorAll('input').length !== 1 ||
          block.querySelector('p,div,ul,ol,table,pre,blockquote')) continue;
      const prefix = document.createRange();
      prefix.setStart(block, 0);
      prefix.setEndBefore(box);
      if (prefix.toString().trim() || prefix.cloneContents().querySelector('br,[data-lon-image],[data-lon-href]')) continue;
      let list = block.previousSibling;
      while (list?.nodeType === Node.TEXT_NODE && !list.textContent.trim()) list = list.previousSibling;
      if (!list?.matches?.('ul.joplin-checklist')) {
        list = plain('ul', 'joplin-checklist');
        block.before(list);
      }
      const row = plain('li', 'lon-task-row');
      while (block.firstChild) row.append(block.firstChild);
      prepareTaskRow(row, box);
      list.append(row);
      block.remove();
    }
  }

  // Navigation and editing a disclosure are different operations. A heading
  // jump should reveal its parents without writing that state to the note.
  const revealed = new WeakSet();
  function revealHeading(node) {
    if (!node) return false;
    const parents = [];
    for (let p = node.parentElement; p; p = p.parentElement)
      if (p.tagName === 'DETAILS' && !p.open) parents.push(p);
    for (const group of parents.reverse()) {
      revealed.add(group);
      group.open = true;
    }
    requestAnimationFrame(() => {
      if (!node.isConnected) return;
      node.scrollIntoView({block:'center'});
      if (!node.hasAttribute('tabindex')) {
        node.tabIndex = -1;
        node.addEventListener('blur', () => node.removeAttribute('tabindex'), {once:true});
      }
      node.focus({preventScroll:true});
    });
    return true;
  }

  function cleanTree(source, purpose, omissions) {
    const forDisplay = purpose === 'view';
    const owner = forDisplay ? document : document.implementation.createHTMLDocument('');
    const newFragment = () => owner.createDocumentFragment();

    function clean(node) {
      if (node.nodeType === Node.TEXT_NODE)
        return owner.createTextNode(node.nodeValue);
      if (node.nodeType !== Node.ELEMENT_NODE)
        return newFragment();
      if (node.hasAttribute('data-lon-attachment-ui') ||
          (!forDisplay && emptyWritingTail(node) && !node.nextElementSibling)) return newFragment();
      const tag = node.localName.toLowerCase();
      const classes = node.getAttribute('class') || '';
      const formula = window.LotsFormula?.fromNode(node);
      if (formula)
        return window.LotsFormula.node(owner, formula, purpose, new Set());
      if (SKIP_CLASS.test(classes)) {
        // Supported formulas have already been rebuilt from the parent above.
        // Other Joplin plugins (for example diagrams) can keep their only
        // editable source here, separate from a disposable rendered preview.
        if (node.textContent.trim() && !node.classList.contains('hljs-copy-button'))
          omissions?.add('plugin source');
        return newFragment();
      }
      if (node.hasAttribute('data-lon-unsupported')) omissions?.add('embedded content or links');
      // Never activate imported markup. Carry usable media targets
      // as ordinary resource or remote links, including alternate sources.
      if (tag === 'audio' || tag === 'video') {
        const links = newFragment(), seen = new Set();
        for (const item of [node, ...node.querySelectorAll(':scope > source')]) {
          const target = safeTarget(item.getAttribute('src'), true);
          if (!target || seen.has(target)) continue;
          seen.add(target);
          const link = owner.createElement('a');
          link.setAttribute(forDisplay ? 'data-lon-href' : 'href', target);
          link.textContent = item.getAttribute('title') || node.getAttribute('title') || (tag === 'audio' ? 'Audio' : 'Video');
          if (forDisplay) {
            link.setAttribute('role','link');
            link.tabIndex = 0;
            link.title = target;
          }
          if (links.childNodes.length) links.append(owner.createTextNode(' '));
          links.append(link);
        }
        if (!seen.size) {
          omissions?.add(tag);
          links.append(owner.createTextNode('[Unavailable media]'));
        }
        return links;
      }
      if (DROP.has(tag)) {
        if (['iframe','object','embed','svg','canvas','math'].includes(tag)) omissions?.add('embedded content');
        return newFragment();
      }

      const storedImage = node.getAttribute('data-lon-image');
      if (tag === 'img' || ((tag === 'span' || tag === 'a') && storedImage)) {
        const resource = node.getAttribute('data-resource-id');
        const src = safeTarget(
            storedImage || (ID.test(resource || '') ? ':/' + resource : node.getAttribute('src')), true);
        const alt = node.getAttribute('data-lon-alt') ?? node.getAttribute('alt') ?? '';
        if (!src) {
          omissions?.add('images');
          return owner.createTextNode(alt || 'Image');
        }
        // In particular, do not assign a remote src while looking at a note.
        if (!forDisplay) {
          // Even serialization never constructs a live image with a remote src.
          const inertImg = owner.createElement('img');
          inertImg.setAttribute('src', src);
          inertImg.setAttribute('alt', alt);
          copyAttachmentMode(node, inertImg, src);
          if (node.hasAttribute('title'))
            inertImg.setAttribute('title', node.getAttribute('title'));
          for (const key of ['width', 'height']) {
            const value = node.getAttribute('data-lon-' + key) || node.getAttribute(key);
            if (/^\d{1,4}$/.test(value || ''))
              inertImg.setAttribute(key, value);
          }
          return inertImg;
        }
        // Keep local images compact while the resource title loads.
        const chip = plain('span', 'lon-media', src.startsWith(':/') ? 'Image' : (alt || 'Image'));
        chip.setAttribute('data-lon-image', src);
        chip.setAttribute('data-lon-alt', alt);
        copyAttachmentMode(node, chip, src);
        if (node.hasAttribute('title'))
          chip.title = node.getAttribute('title');
        chip.setAttribute('contenteditable', 'false');
        chip.setAttribute('role', 'button');
        chip.setAttribute('tabindex', '0');
        for (const key of ['width', 'height']) {
          const value = node.getAttribute('data-lon-' + key) || node.getAttribute(key);
          if (/^\d{1,4}$/.test(value || ''))
            chip.setAttribute('data-lon-' + key, value);
        }
        return chip;
      }

      if (tag === 'input') {
        if ((node.getAttribute('type') || '').toLowerCase() !== 'checkbox') {

          return newFragment();
        }
        const input = owner.createElement('input');
        input.type = 'checkbox';
        const checked = node.checked || node.hasAttribute('checked');
        input.toggleAttribute('checked', checked);
        if (forDisplay) {
          input.className = 'lon-check';
          input.setAttribute('aria-label', 'Checklist item');
          input.setAttribute('contenteditable', 'false');
        }
        return input;
      }

      const name = RETAG[tag] || tag;
      const out = TAGS.has(name) ? owner.createElement(name) : newFragment();
      if (out.nodeType === Node.ELEMENT_NODE) {
        copyStyles(node, out);
        // Preserve only the literal hyphen marker, never arbitrary list CSS.
        if (name === 'ul' && node.style?.listStyleType === '"- "')
          out.style.listStyleType = '"- "';
        if (name==='hr' && node.hasAttribute('data-page-break')) out.setAttribute('data-page-break','true');
        if (['ltr', 'rtl', 'auto'].includes(node.getAttribute('dir')))
          out.dir = node.getAttribute('dir');
        if (/^[a-z0-9-]{1,30}$/i.test(node.getAttribute('lang') || ''))
          out.lang = node.getAttribute('lang');
        if (node.hasAttribute('title') && (name !== 'a' || forDisplay))
          out.setAttribute('title', node.getAttribute('title'));
        if (tag === 'a') {
          const href = safeTarget(node.getAttribute('data-lon-href') || node.getAttribute('href'));
          if (!href && node.getAttribute('href')) omissions?.add('links');
          if (href) {
            copyAttachmentMode(node, out, href);
            if (forDisplay) {
              out.setAttribute('data-lon-href', href);
              out.setAttribute('role', 'link');
              out.setAttribute('tabindex', '0');
              if (node.hasAttribute('title'))
                out.dataset.lonTitle = node.getAttribute('title');
              out.title = node.getAttribute('title') || href;
            } else {
              out.setAttribute('href', href);
              if (node.hasAttribute('data-lon-title'))
                out.title = node.dataset.lonTitle;
            }
          }
        }
        const anchor = node.getAttribute('id');
        if (anchor && /^[\w.-]{1,130}$/.test(anchor)) {
          // Use a private anchor namespace in the writing surface.
          if (forDisplay)
            out.setAttribute('data-lon-anchor', anchor);
          else
            out.id = anchor;
        } else if (!forDisplay && /^[\w.-]{1,130}$/.test(node.getAttribute('data-lon-anchor') || '')) {
          out.id = node.getAttribute('data-lon-anchor');
        }
        if (name === 'ul' && node.classList.contains('joplin-checklist'))
          out.className = 'joplin-checklist';
        if (name === 'li' && node.classList.contains('checked'))
          out.className = 'checked';
        if (name === 'ol' && /^-?\d{1,6}$/.test(node.getAttribute('start') || ''))
          out.setAttribute('start', node.getAttribute('start'));
        if (name === 'col' && /^\d{1,4}$/.test(node.getAttribute('width') || '')) {
          const width = Number(node.getAttribute('width'));
          if (width >= 54 && width <= 2048) out.setAttribute('width', String(width));
        }
        if (['td', 'th'].includes(name))
          for (const key of ['rowspan', 'colspan']) {
            const n = Number(node.getAttribute(key));
            if (Number.isInteger(n) && ((n > 1 && n <= 999) || (key === 'rowspan' && node.getAttribute(key) === '0')))
              out.setAttribute(key, String(n));
          }
        if (name === 'code' || name === 'pre') {
          const hint = classes.split(/\s+/).find(c => /^language-[\w+#-]{1,30}$/i.test(c));
          if (hint) out.className = hint;
        }
        if (name === 'details' && node.hasAttribute('open') && !revealed.has(node))
          out.setAttribute('open', '');
      }
      for (const child of node.childNodes)
        out.append(clean(child));
      if (forDisplay && name === 'table') window.LotsTableEditor?.applyWidths(out);
      if (forDisplay && name === 'li') {
        let box = checklistBox(out);
        if (!box) {
          const state = importedTaskState(node);
          if (state !== null) {
            box = newChecklistBox();
            box.checked = state;
            box.toggleAttribute('checked', state);
            out.prepend(box);
          }
        }
        if (box) prepareTaskRow(out, box);
      }
      return out;
    }
    const result = newFragment();
    for (const node of source.childNodes)
      result.append(clean(node));
    if (forDisplay) normalizeTaskParagraphs(result);
    return result;
  }

  function inertHTML(value) {
    const template = document.createElement('template');
    template.innerHTML = String(value || '');
    return template.content;
  }
  function storedHTML(root) {
    const clean = cleanTree(root, 'store');
    const template = clean.ownerDocument.createElement('template');
    template.content.append(clean);
    return template.innerHTML;
  }

  // Paint only the live editor. In particular, keep the authored CSS color
  // and the browser's foreColor command in agreement when clearing a color.
  function rgb(value) {
    const parts = /^rgba?\(([\d.,\s]+)\)$/.exec(value);
    return parts && parts[1].split(',').map(Number);
  }
  function luminance(channels) {
    const linear = channels.slice(0,3).map(n => n <= 10 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4);
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  }
  function readableInk(ink, fill, normal) {
    const background = luminance(fill);
    const readable = rgb => {
      const foreground = luminance(rgb);
      return Math.max(foreground, background) + .05 >= 4.5 * (Math.min(foreground, background) + .05);
    };
    if (readable(ink)) return '';
    if (normal && readable([36,48,63])) return '#24303f';
    const end = background > .179 ? 0 : 255;
    // Only shift a custom color as far towards black or white as needed.
    for (let step = 1; step <= 20; ++step) {
      const color = ink.slice(0,3).map(n => Math.round(n + (end - n) * step / 20));
      if (readable(color)) return 'rgb(' + color.join(', ') + ')';
    }
    return end ? 'white' : 'black';
  }
  function paintReadableText(visual) {
    const nodes = visual.querySelectorAll('mark,[style*="color"],font[color],[data-lon-contrast],[style*="--lon-fill"]');
    if (!nodes.length) return;
    const paper = getComputedStyle(visual.closest('.lon-editor')).backgroundColor;
    const normal = getComputedStyle(visual).color;
    // Read first, then set CSS variables together to avoid relayout per span.
    const paints = [];
    for (const node of nodes) {
      if (node.closest('[data-lon-attachment-ui],[data-lon-formula]')) continue;
      const ink = getComputedStyle(node).color;
      let fill = null;
      for (let parent=node; parent && parent!==visual; parent=parent.parentElement) {
        const candidate = rgb(getComputedStyle(parent).backgroundColor);
        if (candidate && candidate[3] !== 0) { fill = candidate; break; }
      }
      const base = rgb(paper);
      if (base && fill && fill[3] < 1)
        fill = base.slice(0,3).map((n,i) => n + (fill[i]-n)*fill[3]);
      const original = rgb(ink);
      const value = original && (fill || base) && original[3] !== 0
        ? readableInk(original, fill || base, normal === ink) : '';
      paints.push([node,value]);
    }
    for (const [node,value] of paints) {
      // -webkit-text-fill-color inherits. Reset it at a nested authored
      // color boundary even when that inner color needs no adjustment.
      const explicit = node.matches('mark,font[color]') || node.style.color || node.style.backgroundColor;
      if (node.hasAttribute('data-lon-contrast') !== Boolean(explicit))
        node.toggleAttribute('data-lon-contrast', !!explicit);
      if (node.style.getPropertyValue('--lon-fill') !== value)
        node.style.setProperty('--lon-fill', value);
    }
  }

  function tool(action, label, glyph, cls = '') {
    const b = plain('button', 'lon-tool ' + cls, glyph);
    b.type = 'button';
    b.dataset.writerAction = action;
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  }
  function mount(host, callbacks = {}) {
    const capabilities = callbacks.capabilities || {};
    const compact = !!callbacks.compactToolbar;
    const root = plain('section', compact ? 'lon-editor lon-touch' : 'lon-editor lon-desktop');
    const scroll = plain('div', 'lon-page-scroll');
    const page = plain('article', 'lon-page');
    const title = plain('textarea', 'lon-title');
    title.rows = 1;
    title.enterKeyHint = 'next';
    const readBadge = plain('span','lon-readonly');
    readBadge.hidden = true;
    const heading = plain('div','lon-heading');
    heading.append(title,readBadge);
    function sizeTitle() {
      if (CSS.supports('field-sizing','content') || !title.clientWidth) return;
      title.style.height = 'auto';
      title.style.height = title.scrollHeight + 'px';
    }
    title.placeholder = 'Untitled note';
    title.setAttribute('aria-label', 'Note title');
    const notice = plain('div', 'lon-notice');
    notice.hidden = true;
    const visual = plain('div', 'lon-rich');
    visual.setAttribute('role', 'textbox');
    visual.setAttribute('aria-label', 'Note contents');
    visual.setAttribute('aria-multiline', 'true');
    visual.setAttribute('spellcheck', 'true');
    const editBar = plain('div', 'lon-format-bar');
    const tools = plain('div', 'lon-tools');
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', 'Text formatting');
    const style = plain('select', 'lon-style');
    style.setAttribute('aria-label', 'Paragraph style');
    for (const [name, value] of [
             ['Body', 'p'], ...Array.from({length: 6}, (_, i) => ['Heading ' + (i + 1), 'h' + (i + 1)]),
             ['Quote', 'blockquote'], ['Code block', 'pre']]) {
      const option = plain('option', '', name);
      option.value = value;
      style.append(option);
    }
    const draw = (button, path) => {
      // Bundled strokes render in a file-backed WKWebView and Electron alike.
      const ns = 'http://www.w3.org/2000/svg', icon = document.createElementNS(ns, 'svg');
      for (const [key, value] of Object.entries({width:20,height:20,viewBox:'0 0 24 24',
         fill:'none',stroke:'currentColor','stroke-width':1.85,'stroke-linecap':'round',
         'stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) icon.setAttribute(key,value);
      const outline = document.createElementNS(ns,'path');
      outline.setAttribute('d', path);
      icon.append(outline); button.append(icon);
    };
    const paths = {
      highlight:'M5 14 16 3l5 5-11 11-5-5ZM8 11l5 5M6 15l-4 5h5l2-2',
      bullets:'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
      numbers:'M10 6h11M10 12h11M10 18h11M3 5l2-1v5M2.5 15c0-3 4-3 4-.8 0 1.6-3 3.1-4 4.8h4',
      checklist:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM7 12l3.5 3.5L17 9',
      attach:'M20.8 10.8 12 19.6a5.5 5.5 0 0 1-7.78-7.78l8.7-8.7a3.75 3.75 0 0 1 5.3 5.3l-8.7 8.7a2 2 0 0 1-2.83-2.83l7.9-7.9',
      table:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 10h18M3 15h18M10 4v16',
      link:'M10 13a5 5 0 0 0 7.5.5L21 10a5 5 0 1 0-7-7l-2 2m2 6a5 5 0 0 0-7.5-.5L3 14a5 5 0 1 0 7 7l2-2',
      undo:'M9 14 3.5 8.5 9 3M4 8.5h10a6 6 0 1 1 0 12h-3',
      more:'M3 12h1M11.5 12h1M20 12h1'
    };
    const allowed = action => capabilities[action === 'internal-link' ? 'internalLink' : action] !== false;
    function addTool(action, label, group, glyph = '') {
      if (!allowed(action)) return;
      const b = tool(action, label, glyph, 'lon-' + action + ' lon-' + group);
      if (action === 'undo' || action === 'redo') {
        b.classList.add('lon-history');
        b.setAttribute('aria-keyshortcuts', action === 'undo' ? 'Meta+Z Control+Z' : 'Meta+Shift+Z Control+Shift+Z Control+Y');
        b.title = label + (action === 'undo' ? ' (⌘Z)' : ' (⇧⌘Z)');
      }
      if (!glyph) draw(b,paths[action === 'redo' ? 'undo' : action]);
      if (action === 'attach' && compact) b.setAttribute('aria-haspopup','dialog');
      if (['more','highlight','ink'].includes(action)) b.setAttribute('aria-haspopup','menu');
      tools.append(b);
      return b;
    }
    function divider() {
      const sep = plain('span','lon-divider');
      sep.setAttribute('aria-hidden','true');
      tools.append(sep);
    }
    const styleField = plain('label','lon-style-field');
    styleField.append(style);
    tools.append(styleField);
    function reflectStyle() {
      const value = style.value;
      styleField.dataset.label = ({p:'Body',blockquote:'Quote',pre:'Code'})[value] || value.toUpperCase();
    }
    reflectStyle();
    divider();
    addTool('bullets','Bulleted list','primary');
    addTool('numbers','Numbered list','primary');
    addTool('checklist','Checklist','primary');
    addTool('attach',compact ? 'Insert file, photo, scan or drawing' : 'Attach file','primary');
    const undoButton = addTool('undo','Undo','primary');
    const redoButton = addTool('redo','Redo','primary');
    divider();
    addTool('font','Font and size','secondary','Aa')?.setAttribute('aria-haspopup','dialog');
    addTool('bold','Bold (⌘B)','secondary','B');
    addTool('italic','Italic (⌘I)','secondary','I');
    addTool('underline','Underline (⌘U)','secondary','U');
    const highlightButton = addTool('highlight','Highlight color','secondary');
    const inkButton = addTool('ink','Text color','secondary','A');
    addTool('table','Insert table','secondary');
    addTool('link','Insert link (⌘K)','secondary');
    const more = addTool('more','More formatting','secondary');
    function colorsAtSelection() {
      let el = getSelection()?.anchorNode;
      if (el?.nodeType === 3) el = el.parentElement;
      if (!el || !visual.contains(el)) el = visual;
      const ink = getComputedStyle(el).color;
      inkButton.style.setProperty('--lon-sample', ink === getComputedStyle(visual).color ? 'currentColor' :
          getComputedStyle(el).webkitTextFillColor || ink);
      let background;
      for (; el && el !== visual; el = el.parentElement) {
        const value = getComputedStyle(el).backgroundColor;
        if (!['transparent','rgba(0, 0, 0, 0)'].includes(value)) { background=value; break; }
      }
      highlightButton.style.setProperty('--lon-sample',background || '#e5b648');
      highlightButton.setAttribute('aria-pressed',String(!!background));
      inkButton.setAttribute('aria-pressed',String(ink !== getComputedStyle(visual).color));
    }
    const footer = plain('div', 'lon-foot'), status = plain('span', 'lon-status'),
          count = plain('span', 'lon-words');
    const syntax = window.LotsCodeSyntax?.mount(visual);
    const codeLanguage = plain('select', 'lon-code-language');
    codeLanguage.setAttribute('aria-label', 'Code language');
    codeLanguage.title = 'Code language';
    codeLanguage.hidden = true;
    if (syntax) {
      const options = [['', 'Auto'], ['plaintext', 'Plain text'], ...window.LotsCodeSyntax.languages
          .filter(([id]) => id !== 'plaintext')];
      for (const [id, label] of options) codeLanguage.append(new Option(label, id));
    }
    function showDetectedLanguage(pre) {
      const id = syntax?.detected(pre);
      const name = id && window.LotsCodeSyntax.languages.find(([key])=>key===id)?.[1];
      const label = name && !window.LotsCodeSyntax.language(pre) ? 'Auto · '+name : 'Auto';
      if (codeLanguage.options[0].textContent !== label) codeLanguage.options[0].textContent = label;
    }
    codeLanguage.onpointerdown = () => {
      remember();
      const pre = codeBlockAt(savedRange?.startContainer);
      if (pre && syntax) showDetectedLanguage(pre);
    };
    codeLanguage.onchange = () => {
      const pre = codeBlockAt(savedRange?.startContainer);
      if (!editable || !pre || codeBlockAt(savedRange.endContainer) !== pre) return;
      const id = codeLanguage.value;
      restoreSelection();
      markBody();
      // Preserve the Markdown renderer's CODE wrapper, if present. A block
      // created by formatBlock is a bare PRE and should stay that way.
      const code = pre.querySelector('code');
      for (const node of [pre, code]) {
        if (!node) continue;
        for (const cls of [...node.classList]) if (/^language-/i.test(cls)) node.classList.remove(cls);
        if (!node.className) node.removeAttribute('class');
      }
      if (id) (code || pre).classList.add('language-' + id);
      updateBody();
      reflect();
    };
    const leaveCode = tool('leave-code', 'Leave code', 'Leave code', 'lon-leave-code');
    const leaveCodeKey = plain('span', 'lon-code-key', '⌘Return');
    leaveCodeKey.setAttribute('aria-hidden', 'true');
    leaveCode.append(leaveCodeKey);
    leaveCode.hidden = true;
    leaveCode.setAttribute('aria-keyshortcuts', 'Meta+Enter');
    leaveCode.title = 'Leave code (⌘Return). Shift+Return keeps a blank line.';
    leaveCode.onpointerdown = event => {
      if (event.button !== 0) return;
      remember();
      event.preventDefault();
    };
    leaveCode.onclick = () => {
      const pre = codeBlockAt(savedRange?.startContainer);
      if (!editable || !pre || codeBlockAt(savedRange.endContainer) !== pre) return;
      visual.focus({preventScroll:true});
      insertCodeBreak(pre, true);
    };
    const ungroup = tool('ungroup', 'Remove block', 'Remove block', 'lon-ungroup');
    ungroup.hidden = true;
    ungroup.onpointerdown = e => {
      if (e.button !== 0) return;
      remember();
      e.preventDefault();
    };
    ungroup.onclick = () => removeGroup();
    status.setAttribute('role', 'status');
    const formatToggle = tool('toolbar', 'Show formatting toolbar (⇧⌘A)', 'Aa', 'lon-aa');
    const notebookSlot = plain('span', 'lon-foot-notebook');
    const info = plain('button', 'lon-note-info');
    info.type = 'button';
    info.dataset.action = 'info';
    info.setAttribute('aria-label', 'Note information');
    info.title = 'Note information';
    notebookSlot.hidden = capabilities.notebook === false;
    info.hidden = capabilities.info === false;
    if (callbacks.compactToolbar) footer.append(codeLanguage, leaveCode, ungroup, status);
    else footer.append(notebookSlot, codeLanguage, leaveCode, ungroup, status, count, formatToggle, info);
    const toolbarKey = 'lots-format-toolbar.' + (window.lotsDraftNamespace || 'primary');
    let toolbarOpen = true;
    try {
      toolbarOpen = callbacks.compactToolbar || localStorage.getItem(toolbarKey) !== 'false';
    } catch {
    }
    function setToolbar(open) {
      toolbarOpen = open;
      tools.hidden = !toolbarOpen || (compact && guarded);
      formatToggle.setAttribute('aria-expanded', String(toolbarOpen));
      formatToggle.title = (toolbarOpen ? 'Hide' : 'Show') + ' formatting toolbar (⇧⌘A)';
      formatToggle.setAttribute('aria-label', formatToggle.title);
    }
    function toggleToolbar() {
      if (callbacks.compactToolbar) return;
      closeDialog();
      setToolbar(!toolbarOpen);
      try {
        localStorage.setItem(toolbarKey, String(toolbarOpen));
      } catch {
      }
    }
    formatToggle.onpointerdown = e => {
      remember();
      e.preventDefault();
    };
    formatToggle.onclick = toggleToolbar;
    editBar.append(tools, footer);
    page.append(heading, notice, visual);
    scroll.append(page);
    root.append(scroll, editBar);
    host.replaceChildren(root);

    let note = null, body = '', language = 2, guarded = false, editable = false, loaded = false, rev = 0;
    let savedRange = null, dialog = null, isComposing = false, hydrationEpoch = 0;
    let renderedBody = '', reviewRequired = false;
    setToolbar(toolbarOpen);
    // A note only observes presentation while it is on screen. Theme changes
    // can come from the app's own setting or the system appearance.
    const appearance = window.matchMedia('(prefers-color-scheme: dark)');
    const recolor = () => { if (note) { paintReadableText(visual); colorsAtSelection(); sizeTitle(); } };
    const themeObserver = new MutationObserver(recolor);
    const titleObserver = new ResizeObserver(sizeTitle);
    function observePresentation() {
      appearance.addEventListener('change',recolor);
      for (let el = host; el; el = el.parentElement)
        themeObserver.observe(el,{attributes:true,attributeFilter:['data-appearance','data-theme','style']});
      titleObserver.observe(heading);
    }
    const tableEditor = window.LotsTableEditor?.mount(root, visual, {
      canEdit: () => editable && !guarded && !isComposing,
      beforeChange: markBody,
      insertHTML: insertRichHTML,
      toolbarButton: tools.querySelector('[data-writer-action="table"]'),
      changed: () => { remember(); updateBody(); reflect(); }
    });
    const attachmentInfo = callbacks.attachmentInfo || window.notesAPI?.attachmentInfo;
    const previewAttachment = callbacks.previewAttachment || window.notesAPI?.previewAttachment;
    const attachments = attachmentInfo && previewAttachment && window.LotsAttachments?.mount(visual, {
      getNote: () => note, canEdit: () => editable && !guarded, attachmentInfo, previewAttachment,
      downloadAttachment: callbacks.downloadAttachment || window.notesAPI?.downloadAttachment,
      setStyle(chip, style, size) {
        if (!editable || guarded || !visual.contains(chip) || (style && !attachmentStyles.has(style))) return;
        markBody();
        if (style) chip.dataset.lonAttachmentStyle = style;
        else delete chip.dataset.lonAttachmentStyle;
        if (attachmentModes.has(size)) chip.dataset.lonAttachmentMode = size;
        updateBody();
      },
      setMode(chip, mode) {
        if (!editable || guarded || !visual.contains(chip)) return;
        if (mode === 'original') delete chip.dataset.lonAttachmentMode;
        else if (attachmentModes.has(mode)) chip.dataset.lonAttachmentMode = mode;
        else return;
        updateBody();
      },
      attachmentCaret: () => savedRange?.cloneRange(),
      moveAttachment(chip, range) {
        if (!editable || guarded || isComposing || !visual.contains(chip) ||
            !visual.contains(range.startContainer) || chip.contains(range.startContainer)) return;
        markBody();
        chip.remove();
        range.insertNode(chip);
        range.setStartAfter(chip);
        range.collapse(true);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        remember();
        updateBody();
        attachments.refresh();
        reflect();
      },
      nativePhoto: callbacks.editPhoto,
      async editPhoto(chip, id, choose) {
        const generation = rev, original = body;
        const active = () => generation === rev && editable && !guarded && !isComposing &&
            visual.contains(chip) && chip.dataset.lonImage?.toLowerCase() === ':/' + id;
        if (!active()) return;
        const before = chip.dataset.lonFraming || '';
        const value = await choose();
        if (value == null || value === before || !active()) return;
        if (body !== original || (value !== '' && !window.LotsAttachments.framing(value)))
          throw Error('Photo changed. Please reopen it.');
        markBody();
        if (value) chip.dataset.lonFraming = value;
        else delete chip.dataset.lonFraming;
        updateBody();
        attachments.refresh();
        reflect();
      },
      removeAttachment(chip) {
        if (!editable || guarded || isComposing || !visual.contains(chip)) return;
        markBody();
        chip.remove();
        updateBody();
        attachments.refresh();
        reflect();
      },
      onBuild: updateWritingTail,
      onOpen: (id, noteId) => callbacks.onOpenResource?.(id, noteId),
      report: error => { if (note) status.textContent = error?.message || String(error); }
    });
    const snapshot = () => note ? {id: note.id, title: title.value, body, markupLanguage: language} : null;
    // Retain the saved strings and numeric caret positions, never live nodes,
    // attachment previews or object URLs. A history belongs to one open revision.
    const past = [], future = [];
    let current = null, sequence = null, before = null;
    function historyState() {
      return {title:title.value, body, language, html:renderedBody};
    }
    function historyButtons() {
      undoButton.disabled = guarded || !loaded || isComposing || !past.length;
      redoButton.disabled = guarded || !loaded || isComposing || !future.length;
    }
    // Keep a collapsed choice out of saved HTML until text actually arrives.
    let nextFont = null;
    function resetHistory() {
      nextFont = null;
      past.length = future.length = 0;
      current = note && !guarded ? historyState() : null;
      sequence = before = null;
      historyButtons();
    }
    function markBody() {
      sequence = null;
      before = {field:visual, cursor:bookmark(visual)};
    }
    function pin(node, offset) {
      const path = [];
      while (node && node !== visual) {
        path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
        node = node.parentNode;
      }
      return {path, offset};
    }
    function bookmark(field) {
      if (field === title) return [title.selectionStart, title.selectionEnd];
      const s = getSelection();
      if (!s?.rangeCount || !visual.contains(s.anchorNode) || !visual.contains(s.focusNode)) return null;
      return [pin(s.anchorNode, s.anchorOffset), pin(s.focusNode, s.focusOffset)];
    }
    function unpin({path, offset}) {
      let node = visual;
      for (const index of path) {
        if (!node.childNodes[index]) return [node, Math.min(index, node.childNodes.length)];
        node = node.childNodes[index];
      }
      const limit = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
      return [node, Math.min(offset, limit)];
    }
    function place(field, position) {
      field.focus({preventScroll:true});
      if (field === title) {
        const end = title.value.length;
        title.setSelectionRange(...(position || [end, end]));
      } else {
        const selection = getSelection();
        if (position) selection.setBaseAndExtent(...unpin(position[0]), ...unpin(position[1]));
        else selection.collapse(visual, visual.childNodes.length);
        remember();
        reflect();
      }
    }
    function pushStep(stack, frame, cursor) {
      stack.push({frame, cursor});
      // Limit both depth and retained text. Always allow a single large edit.
      let budget = 8 * 1024 * 1024;
      for (let i = stack.length - 1; i >= 0; --i) {
        const f = stack[i].frame;
        budget -= f.title.length + f.body.length + (f.html === f.body ? 0 : f.html.length);
        if (stack.length - i > 100 || (budget < 0 && i < stack.length - 1)) {
          stack.splice(0, i + 1);
          break;
        }
      }
    }
    function recordEdit(field, event) {
      if (!current || guarded || isComposing) return;
      const next = historyState(), start = before;
      before = null;
      if (next.title === current.title && next.body === current.body && next.language === current.language) return;
      const type = event?.inputType, now = performance.now();
      // Group adjacent keystrokes, never a paste, selection replacement, or
      // the first keystroke after moving the insertion point.
      const typing = start?.field === field && start.type === type &&
          ['insertText','deleteContentBackward','deleteContentForward'].includes(type) &&
          (type !== 'insertText' || event.data?.length === 1) && start.collapsed;
      const contiguous = typing && sequence?.type === type && sequence.field === field &&
          now - sequence.at < 800 && JSON.stringify(start.cursor) === sequence.end;
      const cursor = bookmark(field);
      if (!contiguous) pushStep(past, current, start?.field === field ? start.cursor : cursor);
      sequence = typing ? {type, field, at:now, end:JSON.stringify(cursor)} : null;
      future.length = 0;
      current = next;
      historyButtons();
      callbacks.onChange?.(snapshot());
    }
    function step(action, nativeField = null) {
      const undo = action === 'undo', source = undo ? past : future;
      if (!note || !current || guarded || !loaded || isComposing) return false;
      const entry = source.at(-1);
      if (!entry && !nativeField) return false;
      const target = entry?.frame || current;
      const field = current.title !== target.title ? title : visual;
      if (field === visual && !editable && !nativeField) return false;
      sequence = before = null;
      if (entry) {
        source.pop();
        pushStep(undo ? future : past, current, bookmark(field));
      }
      closeDialog();
      // A native input without a cancelable beforeinput may already have
      // changed the DOM. Adopt it only if it matches this note's exact step.
      title.value = target.title;
      sizeTitle();
      const rewrite = nativeField === visual ? storedHTML(visual) !== target.html : current.html !== target.html;
      if (rewrite) {
        ++rev;
        ++hydrationEpoch;
        tableEditor?.reset();
        window.LotsMedia?.cancel();
      attachments?.clear();
        savedRange = null;
        visual.replaceChildren(cleanTree(inertHTML(target.html), 'view'));
        updateSectionHints();
        renderedBody = storedHTML(visual);
        updateWritingTail();
        enable(true);
      }
      body = target.body;
      language = target.language;
      current = target;
      historyButtons();
      if (nativeField === visual && !rewrite) {
        updateSectionHints();
        updateWritingTail();
        remember();
      }
      if (entry && (!nativeField || rewrite || nativeField !== field)) place(field, entry.cursor);
      if (rewrite || nativeField === visual) { paintReadableText(visual); wordCount(); }
      if (entry) callbacks.onChange?.(snapshot());
      if (rewrite || nativeField === visual) hydrate();
      return !!entry;
    }
    const historyAction = type => type === 'historyUndo' ? 'undo' : type === 'historyRedo' ? 'redo' : null;
    root.addEventListener('lots-history', event => {
      if (!['undo', 'redo'].includes(event.detail)) return;
      event.preventDefault();
      step(event.detail);
    });
    function historyField(target) {
      if (target === title) return title;
      if (visual.contains(target) && !target.closest('[data-lon-attachment-ui],textarea,select')) return visual;
      return null;
    }
    root.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || isComposing || event.altKey ||
          !(event.metaKey || event.ctrlKey) ||
          !(historyField(event.target) || tools.contains(event.target))) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && !(event.ctrlKey && !event.shiftKey && key === 'y')) return;
      event.preventDefault();
      event.stopPropagation();
      step(event.shiftKey || key === 'y' ? 'redo' : 'undo');
    }, true);
    root.addEventListener('beforeinput', event => {
      const field = historyField(event.target);
      if (!field || event.defaultPrevented || event.isComposing || isComposing) return;
      const action = historyAction(event.inputType);
      if (action) {
        // WebKit's native command owns the paired Redo. Allow it to finish
        // when there is a local step, then verify the result on input.
        const entry = (action === 'undo' ? past : future).at(-1);
        if (event.isTrusted && entry && (current.title !== entry.frame.title) === (field === title)) return;
        if (event.cancelable) {
          event.preventDefault();
          event.stopPropagation();
          step(action);
        }
        return;
      }
      before = {field, cursor:bookmark(field), type:event.inputType,
          collapsed:field === title ? title.selectionStart === title.selectionEnd : getSelection().isCollapsed};
    }, true);
    for (const field of [title, visual]) {
      field.addEventListener('compositionstart', () => {
        before = {field, cursor:bookmark(field)};
        isComposing = true;
        sequence = null;
        historyButtons();
      });
      const finish = () => {
        if (!isComposing) return;
        isComposing = false;
        if (field === title) recordEdit(title);
        else updateBody();
        historyButtons();
      };
      field.addEventListener('compositionend', finish);
      field.addEventListener('blur', () => {
        finish();
        sequence = null;
      });
    }
    function wordCount() {
      if (callbacks.compactToolbar) return;
      const inspector = window.LotsInspector;
      if (!inspector?.wordCount) { count.hidden = true; return; }
      const n = inspector.wordCount(inspector.paragraphsOf(visual));
      count.textContent = n + ' ' + (n === 1 ? 'word' : 'words');
    }
    const editGate = plain('button','lon-edit-gate','Edit');
    editGate.type = 'button';
    editGate.hidden = true;
    heading.append(editGate);
    let reading = false, centered = false;
    function preference(key,value) {
      if (callbacks.preference) callbacks.preference(key,value);
      else try { localStorage.setItem('lon.'+key,String(value)); } catch {}
    }
    function setting(value,key) {
      if (typeof value[key] === 'boolean') return value[key];
      try { return localStorage.getItem('lon.'+key)==='true'; } catch { return false; }
    }
    editGate.onclick = () => {
      if (guarded || !loaded) return;
      reading = false;
      enable(true);
      visual.focus();
    };
    function centerLine() {
      if (!centered || !editable || !savedRange?.collapsed || !visual.contains(savedRange.endContainer)) return;
      const rect = savedRange.getBoundingClientRect();
      if (rect.height) scroll.scrollTop += rect.top + rect.height/2 - scroll.getBoundingClientRect().top - scroll.clientHeight/2;
    }
    const slashCommands = [
      ['table','Table'],['datetime','Date and time'],['attach','Attach file'],['link','Web link'],
      ['internal-link','Link to note'],['formula','Formula'],['code','Code block'],['section','Collapsible section'],
      ['divider','Divider'],['page-break','Page break'],['rtl','Right to left'],['ltr','Left to right'],
      ['heading-link','Copy heading link'],['typewriter','Typewriter mode'],['read-first','Read first']
    ];
    let completionEpoch = 0;
    async function completeInline() {
      const epoch = ++completionEpoch;
      if (dialog?.dataset.kind==='completion') closeDialog();
      if (!editable || isComposing || dialog) return;
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0).cloneRange(), node = range.startContainer;
      if (node.nodeType!==3 || !visual.contains(node) || node.parentElement.closest('a,code,pre,[contenteditable=false]')) return;
      const match = /(?:^|\s)(\/|#|\[\[)([^\n\[\]#\/]{0,65})$/.exec(node.data.slice(0,range.startOffset));
      if (!match) return;
      const [,prefix,text] = match, term = text.trim().toLocaleLowerCase();
      if (prefix==='#' && /\s/.test(text)) return;
      const id = note.id;
      range.setStart(node,range.startOffset-prefix.length-text.length);
      let choices;
      if (prefix==='/') choices = slashCommands.filter(([action])=>allowed(action)).map(([action,title])=>({action,title}));
      else if (callbacks.suggest) choices = await callbacks.suggest(prefix);
      else if (prefix==='#') choices = (await window.notesAPI?.noteTags?.(id))?.tags;
      else choices = await window.notesAPI?.linkChoices?.(id);
      if (epoch!==completionEpoch || !editable || note?.id!==id || dialog || !choices || !visual.contains(node)) return;
      choices = choices.filter(x=>x.title.toLocaleLowerCase().includes(term)).slice(0,8);
      if (term && prefix!=='/' && !choices.some(x=>x.title.toLocaleLowerCase()===term) &&
          (prefix==='#' || callbacks.newLinkedNote)) choices.push({title:text.trim(),create:true});
      if (!choices.length) return;
      const panel = plain('div','lon-format-menu');
      panel.dataset.kind='completion';
      dialog = panel;
      editBar.prepend(panel);
      for (const choice of choices) {
        const label = (choice.create?'Create ':'')+(prefix==='#'?'#':'')+choice.title;
        const button = plain('button','',label+(choice.notebook?' · '+choice.notebook:''));
        button.type='button';
        button.onmousedown = e=>e.preventDefault();
        button.onclick = async () => {
          closeDialog();
          const valid = ()=>note?.id===id && editable && visual.contains(node) && range.toString()===prefix+text;
          if (!valid()) return;
          try {
            if (prefix==='#') {
              if (callbacks.addTag) await callbacks.addTag(choice.title,id);
              else await window.notesAPI.changeTag(id,{title:choice.title},true);
            } else if (prefix==='[[' && choice.create) choice.id=await callbacks.newLinkedNote(choice.title,id);
            if (!valid()) return;
            savedRange=range;
            restoreSelection();
            if (prefix==='#') document.execCommand('insertText',false,'#'+choice.title+' ');
            else if (prefix==='[[' && ID.test(choice.id)) insertLink(':/'+choice.id,choice.title);
            else if (choice.action) {
              document.execCommand('delete',false);
              remember();
              command(choice.action);
            }
          } catch (err) { status.textContent=err.message; }
        };
        panel.append(button);
      }
      const caret=selection.getRangeAt(0).getBoundingClientRect();
      detachDialog=window.LotsPopovers.attach(panel,scroll,{boundary:root,dismiss:closeDialog,
        point:{x:caret.left,y:caret.bottom+4}});
    }
    visual.addEventListener('keydown',event=>{
      if (dialog?.dataset.kind!=='completion' || event.isComposing) return;
      if (event.key==='Escape') { event.preventDefault(); closeDialog(); }
      if (event.key==='Tab') { event.preventDefault(); dialog.firstElementChild.click(); }
    },true);
    function enable(value) {
      editGate.hidden = !reading || guarded || !loaded;
      codeLanguage.hidden = leaveCode.hidden = ungroup.hidden = true;
      editable = Boolean(value && !reading && !guarded && loaded && !reviewRequired);
      visual.contentEditable = editable ? 'true' : 'false';
      visual.setAttribute('aria-readonly', String(!editable));
      title.readOnly = guarded || reading;
      readBadge.hidden = !compact || !guarded || !note;
      setToolbar(toolbarOpen);
      if (guarded) closeDialog();
      style.disabled = !editable;
      for (const button of tools.querySelectorAll('button'))
        button.disabled = !editable;
      for (const box of visual.querySelectorAll('input[type=checkbox]'))
        box.disabled = !editable;
      tableEditor?.refresh();
      historyButtons();
    }
    function lastContent(parent, before = null) {
      let node = before ? before.previousSibling : parent.lastChild;
      while (node && ((node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) || node.nodeType === Node.COMMENT_NODE))
        node = node.previousSibling;
      return node;
    }
    function isFile(node) {
      return node?.nodeType === Node.ELEMENT_NODE &&
        (node.matches('[data-lon-image],[data-lon-resource]') ||
         (node.hasAttribute('data-lon-href') && (node.hasAttribute('data-lon-attachment-mode') || node.hasAttribute('data-lon-attachment-style') ||
          node.querySelector(':scope > [data-lon-attachment-ui]'))));
    }
    function finalFile(tail) {
      let node = lastContent(visual, tail);
      while (node?.nodeType === Node.ELEMENT_NODE) {
        if (isFile(node)) return node;
        // A saved empty paragraph already gives the writer a place to type.
        if (node.matches('br,pre,code,[contenteditable="false"]')) return null;
        let child = lastContent(node);
        if (child?.nodeName === 'BR') child = lastContent(node, child);
        node = child;
      }
      return null;
    }
    const writingTargets = new WeakSet();
    function updateWritingTail() {
      const end = lastContent(visual);
      if (end?.nodeType === Node.ELEMENT_NODE && writingTargets.has(end) && !end.textContent &&
          !end.querySelector(':not(br)')) end.dataset.lonWritingTail = 'empty';
      if (end?.hasAttribute?.('data-lon-writing-tail') && !emptyWritingTail(end)) {
        end.removeAttribute('data-lon-writing-tail'); end.removeAttribute('aria-label'); end.removeAttribute('tabindex');
      }
      const tail = end?.parentNode === visual && emptyWritingTail(end) ? end : null;
      if (!editable) { tail?.remove(); return null; }
      const chip = finalFile(tail);
      if (!chip) {
        tail?.remove();
        return null;
      }
      const target = tail || plain('p');
      writingTargets.add(target);
      target.dataset.lonWritingTail = 'empty';
      target.tabIndex = 0;
      target.setAttribute('aria-label','Continue writing below attachment');
      if (!tail) { target.append(plain('br')); visual.append(target); }
      return {chip, target};
    }
    function focusLineStart(target) {
      visual.focus({preventScroll:true});
      const range = document.createRange();
      range.setStart(target,0); range.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(range);
      remember();
      target.scrollIntoView({block:'nearest'});
    }
    function caretAtFinalFile(chip, target) {
      const selection = window.getSelection();
      if (!selection?.rangeCount || !selection.isCollapsed) return false;
      const range = document.createRange();
      // The gap before the final file belongs to the preceding content. Let
      // the browser split it normally so Return and undo keep both files.
      range.setStartAfter(chip); range.setEndBefore(target);
      return range.isPointInRange(selection.focusNode,selection.focusOffset);
    }
    function betweenFiles() {
      const selection = window.getSelection();
      if (!selection?.rangeCount || !selection.isCollapsed || !visual.contains(selection.focusNode)) return false;
      const node = selection.focusNode, offset = selection.focusOffset;
      const text = node.nodeType === Node.TEXT_NODE;
      if (text && node.data.trim()) return false;
      let left = text ? node.previousSibling : node.childNodes[offset-1];
      let right = text ? node.nextSibling : node.childNodes[offset];
      while (left?.nodeType === Node.TEXT_NODE && !left.data.trim()) left = left.previousSibling;
      while (right?.nodeType === Node.TEXT_NODE && !right.data.trim()) right = right.nextSibling;
      return isFile(left) && isFile(right);
    }
    function continueBelowFile(event) {
      if (!editable || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
      const tail = updateWritingTail();
      if (event.key !== 'ArrowDown' && !isComposing && betweenFiles()) {
        // WebKit may move both files when splitting a paragraph with no text.
        // Use one native edit so the break can be undone independently.
        event.preventDefault();
        remember();
        const fragment = document.createDocumentFragment();
        fragment.append(plain('br'));
        insertFragment(fragment);
        return true;
      }
      if (!tail || !caretAtFinalFile(tail.chip,tail.target)) return false;
      event.preventDefault(); focusLineStart(tail.target); return true;
    }
    visual.addEventListener('pointerdown', event => {
      if (!editable || event.button !== 0) return;
      const target = event.target.closest('p[data-lon-writing-tail]');
      if (target && emptyWritingTail(target)) {
        event.preventDefault(); focusLineStart(target); return;
      }
      // A browser can snap a click between two non-editable files to the
      // end of the paragraph. Only claim the gap on their shared line.
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || isComposing ||
          event.target.closest('[contenteditable=false],a,button,input,select')) return;
      for (const right of event.target.querySelectorAll(':scope > :is([data-lon-image],[data-lon-resource],[data-lon-href])')) {
        const left = lastContent(event.target,right);
        if (!isFile(left) || !isFile(right)) continue;
        const a = left.getBoundingClientRect(), b = right.getBoundingClientRect();
        if (event.clientY < Math.max(a.top,b.top) || event.clientY > Math.min(a.bottom,b.bottom)) continue;
        const start = a.left < b.left ? a.right : b.right;
        const end = a.left < b.left ? b.left : a.left;
        if (event.clientX < start || event.clientX > end) continue;
        event.preventDefault();
        visual.focus({preventScroll:true});
        const gap = document.createRange();
        gap.setStartBefore(right);
        gap.collapse(true);
        const selection = window.getSelection();
        selection.removeAllRanges(); selection.addRange(gap);
        remember();
        return;
      }
    });
    visual.addEventListener('focusin', event => {
      if (emptyWritingTail(event.target)) focusLineStart(event.target);
    });
    visual.addEventListener('keydown', event => {
      if (!editable || event.key !== 'ArrowDown' || event.target.closest('select') ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const tail = updateWritingTail();
      if (tail?.chip.contains(event.target)) {
        event.preventDefault(); event.stopPropagation(); focusLineStart(tail.target);
      }
    },true);
    visual.addEventListener('beforeinput', event => {
      if (event.inputType === 'deleteContentBackward' && sectionBackspace(event)) return;
      if (event.inputType === 'insertLineBreak' && !event.shiftKey && compact && sectionReturn(event)) return;
      if (isTaskDeletion(event) && deleteChecklistRow(event)) return;
      if (editable && !changingChecklist && !isComposing && !event.isComposing &&
          event.inputType.startsWith('insert')) normalizeTaskCaret();
      if (!editable || !event.cancelable || isComposing || event.isComposing || changingChecklist ||
          event.inputType !== 'insertParagraph') return;
      // Some software keyboards send beforeinput without a corresponding keydown.
      if (sectionReturn(event) || continueBelowFile(event)) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount || changingCode) return;
      const caret = selection.getRangeAt(0), pre = codeBlockAt(caret.startContainer);
      if (pre && codeBlockAt(caret.endContainer) === pre) {
        event.preventDefault(); insertCodeBreak(pre,lastCodeLineIsBlank(pre,caret));
      } else {
        checklistReturn(event);
      }
    });
    function updateSectionHints() {
      // Browser editing can leave a <br> in an empty field. The hints belong
      // only to the live view, so copying and syncing keep ordinary HTML.
      for (const field of visual.querySelectorAll('details > summary, details > summary + div, [data-lon-section-hint]')) {
        const title = field.matches('details > summary');
        const empty = (title || field.matches('details > summary + div:last-child')) &&
            !field.textContent && !field.querySelector(':not(br)') && field.childElementCount <= 1;
        const hint = empty ? (title ? 'Title' : 'Content') : undefined;
        if (field.dataset.lonSectionHint === hint) continue;
        if (hint) field.dataset.lonSectionHint = hint;
        else delete field.dataset.lonSectionHint;
      }
    }
    function updateBody(event) {
      updateSectionHints();
      if (!editable || isComposing || changingCode || changingChecklist)
        return;
      updateWritingTail();
      const html = storedHTML(visual);
      if (html !== renderedBody) {
        renderedBody = html;
        body = html;
        language = 2;
        paintReadableText(visual);
        notice.hidden = true;
        recordEdit(visual, event);
      } else {
        before = null;
      }
      wordCount();
    }
    function remember() {
      const selection = window.getSelection();
      if (!selection?.rangeCount)
        return;
      const r = selection.getRangeAt(0);
      if (visual.contains(r.startContainer) && visual.contains(r.endContainer))
        savedRange = r.cloneRange();
    }
    function restoreSelection() {
      visual.focus();
      const s = window.getSelection();
      const r = document.createRange();
      if (savedRange && visual.contains(savedRange.startContainer) && visual.contains(savedRange.endContainer)) {
        s.removeAllRanges();
        s.addRange(savedRange);
        return;
      }
      r.selectNodeContents(visual);
      r.collapse(false);
      s.removeAllRanges();
      s.addRange(r);
    }
    function hydrate() {
      if (attachments) { attachments.refresh(); return; }
      const epoch = hydrationEpoch;
      for (const el of visual.querySelectorAll('[data-lon-image]:not([data-loading])')) {
        const src = el.dataset.lonImage;
        if (!src.startsWith(':/') || !callbacks.resolveResource)
          continue;
        el.dataset.loading = 'true';
        Promise.resolve(callbacks.resolveResource(src.slice(2)))
            .then(url => {
              if (!url || !/^(?:file:|blob:|joplin-content:|data:image\/png;base64,)/i.test(url) || epoch !== hydrationEpoch ||
                  !el.isConnected)
                return;
              const im = plain('img');
              im.alt = el.dataset.lonAlt || 'Attached image';
              for (const key of ['width', 'height'])
                if (el.getAttribute('data-lon-' + key))
                  im.setAttribute(key, el.getAttribute('data-lon-' + key));
              im.addEventListener('load', () => {
                if (el.isConnected)
                  el.replaceChildren(im);
              }, {once: true});
              im.src = url;
            })
            .catch(() => {});
      }
    }
    let detachDialog = null, dialogTrigger = null;
    function closeDialog() {
      window.removeEventListener('lots-privacy-change', closeDialog);
      detachDialog?.(); detachDialog = null;
      if (dialogTrigger && tools.contains(dialogTrigger)) dialogTrigger.removeAttribute('aria-expanded');
      dialogTrigger = null;
      dialog?.remove(); dialog = null;
    }
    function placeDialog(panel, action, target) {
      const button = tools.querySelector('[data-writer-action="' + action + '"]') ||
        tools.querySelector('[data-writer-action="more"]');
      dialogTrigger = [target, button, more, formatToggle].find(el => window.LotsPopovers.visible(el, root)) || formatToggle;
      if (tools.contains(dialogTrigger)) {
        dialogTrigger.setAttribute('aria-haspopup', panel.matches('.lon-format-menu') ? 'menu' : 'dialog');
        dialogTrigger.setAttribute('aria-expanded','true');
      }
      detachDialog = window.LotsPopovers.attach(panel, dialogTrigger, {above:true, boundary:root, dismiss:closeDialog});
    }
    function showNotice(label, action, fn) {
      notice.replaceChildren();
      if (label)
        notice.append(plain('span', '', label));
      if (action) {
        const button = plain('button', '', action);
        button.type = 'button';
        button.onclick = fn;
        notice.append(button);
      }
      notice.hidden = false;
    }
    function clear() {
      syntax?.clear();
      themeObserver.disconnect();
      titleObserver.disconnect();
      appearance.removeEventListener('change',recolor);
      document.removeEventListener('selectionchange', selectionChanged);
      window.LotsMedia?.cancel();
      attachments?.clear();
      ++rev;
      ++hydrationEpoch;
      closeDialog();
      tableEditor?.reset();
      isComposing = false;
      note = null;
      body = renderedBody = '';
      language = 2;
      loaded = false;
      savedRange = null;
      visual.replaceChildren();
      title.value = '';
      readBadge.textContent = readBadge.title = '';
      notice.hidden = true;
      root.hidden = true;
      resetHistory();
      enable(false);
    }
    function open(value, opts = {}) {
      if (!value)
        return clear();
      syntax?.clear();
      window.LotsMedia?.cancel();
      attachments?.clear();
      document.addEventListener('selectionchange', selectionChanged);
      const generation = ++rev;
      ++hydrationEpoch;
      closeDialog();
      tableEditor?.reset();
      savedRange = null;
      isComposing = false;
      note = value;
      reading = setting(value,'readFirst');
      centered = setting(value,'typewriter');
      root.classList.toggle('lon-centered',centered);
      body = String(value.body ?? '');
      language = Number(value.markupLanguage ?? value.markup_language ?? 1);
      guarded = Boolean(opts.readOnly || value.readOnly || value.is_read_only || value.trashed ||
          value.is_locked || value.encryption_applied || value.is_conflict || ![1, 2].includes(language));
      loaded = false;
      notice.hidden = true;
      root.hidden = false;
      status.textContent = '';
      if (compact) tools.scrollLeft = 0;
      style.value = 'p';
      reflectStyle();
      title.value = value.title || '';
      readBadge.textContent = opts.readOnlyLabel || 'Read only';
      readBadge.title = opts.readOnlyReason || 'Editing is unavailable for this note.';
      readBadge.setAttribute('aria-label', readBadge.textContent + '. ' + readBadge.title);
      observePresentation();
      resetHistory();
      visual.replaceChildren();
      scroll.scrollTop = 0;
      enable(false);
      sizeTitle();
      wordCount();
      reviewRequired = false;
      const show = html => {
        if (generation !== rev)
          return;
        const omissions = new Set();
        const content = cleanTree(inertHTML(html), 'view', omissions);
        if (omissions.size && !guarded) {
          // Unsupported active embeds never enter the DOM. Preserve an exact
          // source revision before allowing a lossy rich-text conversion.
          reviewRequired = true;
          const protect = callbacks.onProtectSource;
          const message = 'Rich text cannot preserve some ' + [...omissions].join(' and ') + '. ';
          const label = protect ? 'Save original and edit' : null;
          showNotice(message + (protect ? 'Keep the source in version history before editing.' :
              'Use the main editor to review this conversion.'), label, async () => {
            const button = notice.querySelector('button');
            if (!button || guarded || generation !== rev) return;
            button.disabled = true;
            try {
              await protect(note.id,body);
              if (generation !== rev || guarded) return;
              reviewRequired = false;
              notice.hidden = true;
              enable(true);
              visual.focus();
            } catch (error) {
              if (generation !== rev) return;
              button.disabled = false;
              notice.querySelector('span').textContent = error?.message || 'The original could not be saved.';
            }
          });
        }
        visual.replaceChildren(content);
        syntax?.open();
        paintReadableText(visual);
        colorsAtSelection();
        updateSectionHints();
        // Keep the original bytes and type until an actual change to the rendered
        // body. Opening, changing the title, focusing, and no-op commands are safe.
        renderedBody = storedHTML(visual);
        loaded = true;
        if (current) {
          // The title can be edited while asynchronous Markdown renders.
          current.html = renderedBody;
          for (const {frame} of [...past, ...future]) frame.html = renderedBody;
        }
        enable(true);
        updateWritingTail();
        wordCount();
        hydrate();
      };
      if (language === 2 || !body) {
        show(body);
        return;
      }
      const renderer = callbacks.renderMarkdown || window.notesAPI?.renderMarkdown;
      Promise.resolve().then(() => renderer(body)).then(show).catch(() => {
        if (generation !== rev)
          return;
        enable(false);
        showNotice('This note could not be displayed.', 'Try again', () => open(value, opts));
      });
    }

    function makeLink(href, label) {
      const link = plain('a', '', label || href);
      link.dataset.lonHref = href;
      link.setAttribute('role', 'link');
      link.tabIndex = 0;
      link.title = href;
      return link;
    }
    function insertLink(href, label = href) {
      insertFragment(makeLink(href,label));
    }

    const skipLinks = 'a,pre,code,[data-lon-formula],[data-lon-attachment-ui],[contenteditable=false]';
    const email = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i;
    function webAddress(value) {
      if (email.test(value)) return 'mailto:' + value;
      if (/^www\./i.test(value)) value = 'https://' + value;
      if (!/^https?:\/\//i.test(value) || /[\s<>"\u0000-\u001f]/.test(value)) return '';
      try {
        const url = new URL(value);
        if (!url.hostname || url.username || url.password || /^www\.[^.]+$/i.test(url.hostname)) return '';
      } catch { return ''; }
      return safeTarget(value);
    }
    // Keep prose punctuation outside the target, including unmatched closing
    // delimiters, while retaining balanced parentheses inside Wikipedia URLs.
    function detectedLinks(text) {
      const links = [];
      const pattern = /(?:^|[\s([{<“‘"'])(https?:\/\/[^\s<>"“”‘’]+|www\.[^\s<>"“”‘’]+|[a-z0-9._%+-]+@[a-z0-9.-]+)(?=$|[\s.,!?;:)>}\]“”‘’"'])/gi;
      for (const match of text.matchAll(pattern)) {
        const start = match.index + match[0].length - match[1].length;
        let label = match[1];
        const balance = {')':0,']':0,'}':0};
        for (const c of label) {
          if (c in balance) balance[c]++;
          if (c==='(') balance[')']--;
          if (c==='[') balance[']']--;
          if (c==='{') balance['}']--;
        }
        while (label && (/[.,!?;:']$/.test(label) || balance[label.at(-1)] > 0)) {
          const last = label.at(-1);
          if (last in balance) balance[last]--;
          label = label.slice(0,-1);
        }
        const href = webAddress(label);
        if (href) links.push({start, end:start+label.length, label, href});
      }
      return links;
    }
    function insideLinkExclusion() {
      const node = savedRange?.startContainer;
      return (node?.nodeType === 1 ? node : node?.parentElement)?.closest(skipLinks);
    }
    function linkifyFragment(fragment) {
      const walker = document.createTreeWalker(fragment,NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement?.closest(skipLinks)) nodes.push(node);
      }
      let changed = false;
      for (const node of nodes) {
        const matches = detectedLinks(node.data);
        if (!matches.length) continue;
        const parts = document.createDocumentFragment();
        let offset = 0;
        for (const {start,end,label,href} of matches) {
          parts.append(node.data.slice(offset,start),makeLink(href,label));
          offset = end;
        }
        parts.append(node.data.slice(offset));
        node.replaceWith(parts);
        changed = true;
      }
      return changed;
    }
    // WebKit can keep the insertion point inside a pasted anchor even
    // after a space. Move only the newly typed separator and following text.
    function leaveLinkOnSpace(event) {
      if (!editable || isComposing || event.isComposing || event.inputType !== 'insertText' ||
          !/^\s/.test(event.data || '')) return;
      const selection = getSelection(), node = selection.anchorNode;
      if (!selection.isCollapsed || node?.nodeType !== 3 || selection.anchorOffset !== node.length) return;
      const link = node.parentElement.closest('a[data-lon-href]');
      if (!editableLink(link)) return;
      const after = document.createRange();
      after.selectNodeContents(link);
      after.setStart(node,node.length);
      if (after.toString()) return;
      const start = node.length - event.data.length;
      if (start <= 0 || !/^\s/.test(node.data.slice(start))) return;
      const suffix = node.splitText(start);
      link.after(suffix);
      selection.collapse(suffix,suffix.length);
    }
    function linkFinishedWord(event) {
      if (!editable || isComposing || event.isComposing || changingCode || changingChecklist) return;
      const newline = ['insertParagraph','insertLineBreak'].includes(event.inputType);
      if (!newline && (event.inputType !== 'insertText' || !/\s$/.test(event.data || ''))) return;
      const selection = getSelection();
      if (!selection.isCollapsed || !visual.contains(selection.anchorNode)) return;
      let node = selection.anchorNode, offset = selection.anchorOffset;
      if (newline) {
        // Return moves the caret into the new paragraph. Find the text just
        // before it without scanning or rewriting the rest of the note.
        if (node.nodeType === 3 && offset && node.data[offset-1] === '\n') offset--;
        else {
          let prev = node.nodeType === 1 && offset ? node.childNodes[offset-1] : null;
          while (!prev && node !== visual) { prev = node.previousSibling; node = node.parentNode; }
          if (prev?.nodeName === 'BR') prev = prev.previousSibling;
          while (prev?.lastChild) prev = prev.lastChild;
          node = prev;
          offset = node?.length;
        }
      }
      if (node?.nodeType !== 3 || node.parentElement.closest(skipLinks)) return;
      const prefix = node.data.slice(0,offset).trimEnd();
      const word = /\S+$/.exec(prefix);
      if (!word) return;
      const match = detectedLinks(word[0]).at(-1);
      if (!match) return;
      const end = word.index + match.end;
      const tail = node.splitText(end);
      node.splitText(word.index + match.start).replaceWith(makeLink(match.href,match.label));
      if (!newline) selection.collapse(tail,offset-end);
    }
    // WebKit treats a standalone span as pasted styling, and MathML as
    // several paragraphs. Carry each atomic object through native insertion
    // as one inert marker, then restore the sanitized object before autosave.
    let restoreObjects = null;
    function insertRichHTML(container) {
      const objects = [];
      for (const object of container.querySelectorAll('[data-lon-formula],[data-lon-image]')) {
        // A rule keeps block math outside paragraphs. Avoid nested anchors
        // when an image itself links to a different resource.
        const marker = object.matches('[data-lon-display="block"]') ? plain('hr') :
          plain(object.closest('a[data-lon-href]') ? 'span' : 'a', '', 'Object');
        marker.dataset.lonInsertObject = String(objects.length);
        objects.push(object);
        object.replaceWith(marker);
      }
      const restore = target => {
        for (const marker of target.querySelectorAll('[data-lon-insert-object]')) {
          const object = objects[Number(marker.dataset.lonInsertObject)];
          if (object) marker.replaceWith(object);
        }
      };
      restoreObjects = objects.length ? () => restore(visual) : null;
      try {
        const success = document.execCommand('insertHTML', false, container.innerHTML);
        if (objects.length) restore(success ? visual : container);
        return success;
      } finally { restoreObjects = null; }
    }
    function insertFragment(fragment) {
      if (!editable)
        return;
      restoreSelection();
      markBody();
      const container = plain('div');
      container.append(fragment);
      // All inserted content has already been constructed by the editor or sanitizer.
      if (!insertRichHTML(container)) {
        const selection = window.getSelection();
        const range = selection.getRangeAt(0);
        range.deleteContents();
        const inserted = document.createDocumentFragment();
        while (container.firstChild)
          inserted.append(container.firstChild);
        const last = inserted.lastChild;
        range.insertNode(inserted);
        if (last) {
          range.setStartAfter(last);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
      remember();
      hydrate();
      updateBody();
    }
    function attachmentFragment(item) {
      const inert = document.createElement('template');
      const tag = inert.content.ownerDocument.createElement(item.isImage ? 'img' : 'a');
      if (item.isImage) {
        tag.setAttribute('src', ':/' + item.id);
        tag.setAttribute('alt', String(item.title || 'Image'));
      } else {
        tag.setAttribute('href', ':/' + item.id);
        tag.textContent = item.title || 'Attachment';
      }
      inert.content.append(tag);
      const fragment = cleanTree(inert.content, 'view');
      const ref = fragment.firstElementChild;
      if (!item.isImage && ref) {
        ref.dataset.lonResource = item.id;
        ref.title = item.title || 'Attachment';
      }
      return fragment;
    }
    function insertAttachments(items) {
      if (!items.length || !editable || !items.every(item => item && ID.test(item.id))) return;
      const fragment = document.createDocumentFragment();
      for (const item of items) {
        if (fragment.childNodes.length) fragment.append(plain('br'));
        fragment.append(attachmentFragment(item));
      }
      insertFragment(fragment);
      const tail = updateWritingTail();
      // Inserting a new link can leave the caret inside its label until hydration.
      if (tail && (tail.chip.contains(window.getSelection()?.focusNode) ||
          caretAtFinalFile(tail.chip,tail.target))) focusLineStart(tail.target);
    }
    function insertAttachment(item) { insertAttachments([item]); }
    function insertMarkdown(markup) {
      const m = /^\s*(!?)\[(.*?)\]\(:\/([a-f0-9]{32})\)\s*$/is.exec(String(markup || ''));
      if (m)
        insertAttachment({id: m[3], title: m[2], isImage: Boolean(m[1])});
    }
    function videoURL(value) {
      let url;
      try { url = new URL(value); } catch { return null; }
      if (url.protocol!=='https:' || url.username || url.password || url.port) return null;
      const host=url.hostname.replace(/^www\./,'');
      if (host==='vimeo.com' && /^\/\d{5,15}$/.test(url.pathname)) return 'https://player.vimeo.com/video'+url.pathname;
      const id=host==='youtu.be'?url.pathname.slice(1):host==='youtube.com'&&url.pathname==='/watch'?url.searchParams.get('v'):'';
      return /^[a-zA-Z0-9_-]{11}$/.test(id||'') ? 'https://www.youtube-nocookie.com/embed/'+id : null;
    }
    function editableLink(link) {
      return editable && allowed('link') && link && visual.contains(link) &&
        /^(?:https?:\/\/|mailto:)/i.test(link.dataset.lonHref || '') &&
        !link.closest('[data-lon-attachment-ui]') && !link.querySelector('[data-lon-image],[data-lon-attachment-ui],[data-lon-formula]');
    }
    function selectedLink() {
      const node = savedRange?.commonAncestorContainer;
      if (!node) return null;
      const el = node.nodeType === 1 ? node : node.parentElement;
      const link = el.closest('a[data-lon-href]') ||
        (node === el && savedRange.endOffset === savedRange.startOffset+1 && el.childNodes[savedRange.startOffset]);
      return link?.dataset && editableLink(link) ? link : null;
    }
    function changeLink(link,href,label) {
      if (!editableLink(link) || isComposing) return;
      closeDialog();
      visual.focus({preventScroll:true});
      markBody();
      const caret = document.createRange();
      caret.setStartAfter(link);
      caret.collapse(true);
      if (href) {
        link.dataset.lonHref = href;
        link.title = link.dataset.lonTitle || href;
        if (label !== link.textContent) link.textContent = label;
      } else {
        const last = link.lastChild;
        link.replaceWith(...link.childNodes);
        if (last) {
          caret.setStartAfter(last);
          caret.collapse(true);
        }
      }
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(caret);
      remember();
      updateBody();
      reflect();
    }
    function linkActions(link) {
      remember();
      closeDialog();
      const panel = plain('div','lon-format-menu lon-link-actions');
      dialog = panel;
      panel.setAttribute('role','group');
      panel.setAttribute('aria-label','Link actions');
      const description = plain('div','lon-link-address',link.dataset.lonHref);
      panel.append(description);
      function action(label,run) {
        const button = plain('button','',label);
        button.type = 'button';
        button.onclick = () => {
          if (panel === dialog && editableLink(link)) run();
        };
        panel.append(button);
      }
      action('Open link',()=>{ closeDialog(); callbacks.onOpenExternal?.(link.dataset.lonHref); });
      action('Edit link',()=>linkDialog(false,link));
      action('Remove link',()=>changeLink(link));
      editBar.prepend(panel);
      window.addEventListener('lots-privacy-change',closeDialog,{once:true});
      placeDialog(panel,'link',link);
    }
    function atFontCaret() {
      const s = getSelection();
      return nextFont && s.isCollapsed && s.anchorNode === nextFont.node &&
        s.anchorOffset === nextFont.offset && visual.contains(s.anchorNode);
    }
    visual.addEventListener('beforeinput', event => {
      if (!nextFont) return;
      const pending = atFontCaret() && nextFont;
      nextFont = null;
      if (!pending || !editable || event.defaultPrevented || !event.cancelable ||
          event.inputType !== 'insertText' || !event.data || event.isComposing || isComposing) return;
      const span = plain('span','',event.data);
      Object.assign(span.style,pending.styles);
      event.preventDefault();
      markBody();
      const selection = getSelection(), range = selection.getRangeAt(0);
      range.insertNode(span);
      selection.collapse(span.firstChild,span.firstChild.length);
      remember();
      updateBody();
      reflect();
    });
    function applyFont(styles) {
      restoreSelection();
      const selection = getSelection();
      if (!selection.rangeCount || !visual.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      const range = selection.getRangeAt(0);
      const excluded = 'pre,code,[contenteditable=false],[data-lon-formula],[data-lon-attachment-ui]';
      if (range.collapsed) {
        const node = range.startContainer;
        if ((node.parentElement?.closest(excluded)) || node.closest?.(excluded)) return;
        nextFont = {node,offset:range.startOffset,styles:{...(atFontCaret() && nextFont.styles),...styles}};
        return;
      }
      // Format text runs separately so a selection can cross links, list
      // items and paragraphs without flattening them or touching attachments.
      const runs = [];
      const root = range.commonAncestorContainer;
      const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for (let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node) || node.parentElement.closest(excluded)) continue;
        const from = node === range.startContainer ? range.startOffset : 0;
        const to = node === range.endContainer ? range.endOffset : node.length;
        if (to > from) runs.push({node,from,to});
      }
      if (!runs.length) return;
      markBody();
      for (const run of runs) {
        if (run.to < run.node.length) run.node.splitText(run.to);
        if (run.from) run.node = run.node.splitText(run.from);
        let span = run.node.parentElement;
        if (span.localName !== 'span' || span.childNodes.length !== 1) {
          span = plain('span');
          run.node.replaceWith(span);
          span.append(run.node);
        }
        Object.assign(span.style,styles);
      }
      const last = runs.at(-1).node;
      selection.setBaseAndExtent(runs[0].node,0,last,last.length);
      remember();
      updateBody();
      reflect();
    }
    function fontDialog() {
      remember();
      closeDialog();
      const panel = plain('form','lon-link-dialog lon-font-dialog');
      panel.setAttribute('role','dialog');
      panel.setAttribute('aria-label','Font and size');
      dialog = panel;
      window.addEventListener('lots-privacy-change',closeDialog,{once:true});
      const family = plain('select'), size = plain('input');
      const faceLabel = plain('label','','Font'), sizeLabel = plain('label','','Size (px)');
      const sample = plain('div','lon-font-sample','Aa  The quick brown fox');
      const anchor = savedRange?.startContainer;
      const current = getComputedStyle(anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement || visual);
      family.append(new Option('Keep current',''));
      for (const name of ['System','Arial','Avenir','Georgia','Helvetica Neue','Menlo','Palatino','Times New Roman','Verdana']) {
        const option = new Option(name,name === 'System' ? '-apple-system' : name);
        option.style.fontFamily = option.value;
        family.append(option);
      }
      Object.assign(size,{type:'number',min:'8',max:'96',step:'1',placeholder:String(Math.round(parseFloat(current.fontSize)))});
      faceLabel.append(family);
      sizeLabel.append(size);
      const cancel = plain('button','','Cancel'), apply = plain('button','lon-add','Apply');
      cancel.type = 'button';
      cancel.onclick = () => {closeDialog();restoreSelection();};
      apply.type = 'submit';
      const choices = () => ({
        ...(family.value && {fontFamily:family.value}),
        ...(size.value && {fontSize:size.value+'px'})
      });
      panel.oninput = () => {
        sample.style.fontFamily = family.value || current.fontFamily;
        sample.style.fontSize = size.value && size.validity.valid ? size.value+'px' : current.fontSize;
        apply.disabled = !(family.value || size.value) || !size.validity.valid;
      };
      panel.onsubmit = event => {
        event.preventDefault();
        if (dialog !== panel || !editable || apply.disabled || !panel.checkValidity()) return;
        const styles = choices();
        closeDialog();
        applyFont(styles);
      };
      panel.append(faceLabel,sizeLabel,sample,cancel,apply);
      editBar.prepend(panel);
      panel.oninput();
      placeDialog(panel,'font');
      if (!compact) family.focus({preventScroll:true});
    }
    function linkDialog(video=false,target=null) {
      remember();
      closeDialog();
      const existing = video ? null : target || selectedLink();
      const selected = existing ? existing.textContent : window.getSelection()?.toString() || '';
      const panel = plain('form', 'lon-link-dialog');
      window.addEventListener('lots-privacy-change',closeDialog,{once:true});
      dialog = panel;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', existing ? 'Edit link' : 'Insert link');
      const text = plain('input'), url = plain('input'), label = plain('label', '', 'Text'),
            address = plain('label', '', 'Link');
      text.value = selected;
      url.placeholder = video?'YouTube or Vimeo URL':'https://';
      if (existing) url.value = existing.dataset.lonHref;
      url.autocapitalize = 'none';
      url.spellcheck = false;
      url.required = true;
      label.append(text);
      address.append(url);
      const error = plain('span', 'lon-link-error');
      error.setAttribute('role', 'status');
      const cancel = plain('button', '', 'Cancel');
      cancel.type = 'button';
      cancel.onclick = () => {
        closeDialog();
        restoreSelection();
      };
      const add = plain('button', 'lon-add', existing ? 'Save' : 'Insert');
      add.type = 'submit';
      panel.append(label, address, error);
      if (existing) {
        const remove = plain('button','lon-unlink','Remove link');
        remove.type = 'button';
        remove.onclick = () => { if (dialog === panel) changeLink(existing); };
        panel.append(remove);
      }
      panel.append(cancel,add);
      panel.onsubmit = e => {
        e.preventDefault();
        if (dialog !== panel || !editable) return;
        const value = url.value.trim();
        const href = webAddress(value) || (/^https?:/i.test(value) ? '' : safeTarget(value));
        if (video && !videoURL(href)) { error.textContent='Use an HTTPS YouTube or Vimeo video link.'; return; }
        if (!href) {
          error.textContent = 'Enter a web address or email link.';
          url.focus();
          return;
        }
        if (existing) {
          const followsAddress = text.value === selected && webAddress(selected) === existing.dataset.lonHref;
          return changeLink(existing,href,followsAddress ? value : text.value || href);
        }
        closeDialog();
        insertLink(href, video?'▶ '+(text.value||'Play video'):text.value);
      };
      editBar.prepend(panel);
      placeDialog(panel, 'link',existing);
      (selected ? url : text).focus({preventScroll:true});
    }
    function currentSection() {
      const node = window.getSelection()?.anchorNode;
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const section = element?.closest('details');
      return section && visual.contains(section) ? section : null;
    }
    function formulaDialog(target) {
      if (!allowed('formula')) return;
      if (!editable) return;
      closeDialog();
      remember();
      const initial = target ? window.LotsFormula.fromNode(target) : null;
      const panel = plain('form', 'lon-formula-dialog');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', initial ? 'Edit formula' : 'Insert formula');
      dialog = panel;
      window.addEventListener('lots-privacy-change', closeDialog, {once:true});
      const heading = plain('strong', '', initial ? 'Edit formula' : 'Insert formula');
      const type = plain('select');
      type.setAttribute('aria-label', 'Formula layout');
      for (const [label, value] of [['Inline', 'inline'], ['Block', 'block']]) {
        const item = plain('option', '', label);
        item.value = value;
        type.append(item);
      }
      type.value = initial?.block ? 'block' : 'inline';
      const source = plain('textarea');
      source.setAttribute('aria-label', 'LaTeX formula');
      source.spellcheck = false;
      source.maxLength = window.LotsFormula.limit;
      source.placeholder = 'E = mc^2';
      source.value = initial?.tex ?? (window.getSelection()?.toString() || '').slice(0, source.maxLength);
      const preview = plain('div', 'lon-formula-preview');
      preview.setAttribute('aria-label', 'Formula preview');
      const error = plain('span', 'lon-formula-error');
      error.setAttribute('role', 'status');
      const buttons = plain('div', 'lon-formula-buttons');
      const cancel = plain('button', '', 'Cancel');
      cancel.type = 'button';
      cancel.onclick = () => {closeDialog();restoreSelection();};
      const apply = plain('button', 'lon-add', initial ? 'Save' : 'Insert');
      apply.type = 'submit';
      const spec = () => ({tex:source.value, block:type.value === 'block'});
      function render() {
        if (dialog !== panel) return;
        preview.replaceChildren();
        error.textContent = '';
        apply.disabled = true;
        if (!source.value.trim()) return;
        try {
          preview.append(window.LotsFormula.node(document, spec(), 'export'));
          apply.disabled = false;
        } catch (reason) {
          error.textContent = String(reason?.message || 'Check the formula syntax.').replace(/^KaTeX parse error:\s*/,'').slice(0,180);
        }
      }
      source.oninput = render;
      type.onchange = render;
      source.onkeydown = e => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !apply.disabled) {
          e.preventDefault();
          panel.requestSubmit();
        }
      };
      panel.onsubmit = e => {
        e.preventDefault();
        if (!editable || dialog !== panel || apply.disabled || (target && !visual.contains(target))) return;
        const result = window.LotsFormula.node(document, spec(), 'view');
        if (target) {
          const range = document.createRange();
          range.selectNode(target);
          savedRange = range;
        }
        const fragment = document.createDocumentFragment();
        fragment.append(result);
        if (spec().block && !target) {
          const after = plain('p');
          after.append(plain('br'));
          fragment.append(after);
        }
        closeDialog();
        insertFragment(fragment);
      };
      buttons.append(cancel, apply);
      panel.append(heading, type, source, preview, error, buttons);
      editBar.prepend(panel);
      render();
      placeDialog(panel, 'formula', target);
      source.focus({preventScroll:true});
    }
    function sectionBackspace(event) {
      if (!editable || !event.cancelable || event.defaultPrevented || isComposing || event.isComposing ||
          event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return false;
      const heading = currentSection()?.querySelector(':scope > summary');
      const content = heading?.nextElementSibling;
      if (!content?.matches('div') || !content.contains(selection.anchorNode)) return false;
      // Do not let WebKit merge the first body block into the summary. Only
      // move the caret at the true start, never across a blank line or file.
      const range = selection.getRangeAt(0);
      if (range.startOffset !== 0) return false;
      for (let node = range.startContainer; node !== content; node = node.parentNode) {
        if (node.previousSibling || node.matches?.('li,td,th,pre,[contenteditable=false]')) return false;
      }
      event.preventDefault();
      const end = document.createRange();
      end.selectNodeContents(heading);
      if (heading.lastChild?.nodeName === 'BR') end.setEndBefore(heading.lastChild);
      end.collapse(false);
      selection.removeAllRanges();
      selection.addRange(end);
      remember();
      return true;
    }
    function sectionReturn(event) {
      if (!editable || isComposing || event.isComposing || event.defaultPrevented ||
          event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const selection = window.getSelection();
      if (!selection?.isCollapsed) return false;
      const section = currentSection();
      const heading = section?.querySelector(':scope > summary');
      if (!heading?.contains(selection.anchorNode) || !event.cancelable) return false;
      event.preventDefault();
      // Recover sections previously saved with the editable body deleted.
      let content = heading.nextElementSibling;
      if (!content?.matches('div,p')) {
        markBody();
        content = plain('div');
        content.append(plain('br'));
        heading.after(content);
      } else if (!content.hasChildNodes()) {
        content.append(plain('br'));
      }
      section.open = true;
      focusLineStart(content);
      updateBody();
      return true;
    }
    function insertSection() {
      const selection = window.getSelection();
      if (!selection?.rangeCount)
        return;
      const contents = selection.getRangeAt(0).cloneContents();
      const details = plain('details');
      details.open = true;
      const summary = plain('summary');
      const first = contents.firstElementChild;
      if (first && /^H[1-6]$/.test(first.tagName)) {
        summary.textContent = first.textContent;
        first.remove();
      }
      if (!summary.textContent) summary.append(plain('br'));
      const marker = String(++sectionCounter);
      summary.dataset.lonNewSection = marker;
      const body = plain('div');
      if (contents.hasChildNodes())
        body.append(cleanTree(contents, 'view'));
      else
        body.append(plain('br'));
      const after = plain('p');
      after.append(plain('br'));
      details.append(summary, body);
      const fragment = document.createDocumentFragment();
      fragment.append(details, after);
      insertFragment(fragment);
      const inserted = visual.querySelector('summary[data-lon-new-section="' + marker + '"]');
      if (inserted) {
        delete inserted.dataset.lonNewSection;
        const range = document.createRange();
        range.selectNodeContents(inserted);
        if (!inserted.textContent) range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        remember();
      }
    }
    async function chooseNoteLink() {
      const picker = callbacks.pickNote || window.LotsNoteTools?.pickNote;
      if (!picker)
        return;
      remember();
      const current = note.id;
      const chosen = await picker({excludeId: current});
      if (!chosen || !ID.test(chosen.id) || current !== note?.id || !editable)
        return;
      const link = plain('a', '', chosen.title || 'Untitled note');
      link.dataset.lonHref = ':/' + chosen.id;
      link.tabIndex = 0;
      link.setAttribute('role', 'link');
      insertFragment(link);
    }
    const palettes = {
      highlight: [
        ['Yellow', '#ffe49a'], ['Green', '#d2edb3'], ['Blue', '#b8d9f9'], ['Pink', '#f7bfd4'],
        ['Violet', '#d7c6f3'], ['Clear', 'transparent']
      ],
      ink: [
        ['Default', 'inherit'],
        ['Blue', '#226cb0'], ['Green', '#307c4c'], ['Red', '#c6504b'], ['Violet', '#8658b3'],
        ['Orange', '#ab641e'], ['Slate', '#697583']
      ]
    };
    let sectionCounter = 0, tableCounter = 0;
    function showFormatMenu(kind) {
      const wasOpen = dialog?.dataset.kind === kind;
      closeDialog();
      if (wasOpen)
        return;
      const panel = plain('div', 'lon-format-menu');
      panel.dataset.kind = kind;
      panel.setAttribute('role', 'menu');
      panel.setAttribute(
          'aria-label',
          kind === 'more' ? 'More formatting' : kind === 'paragraph' ? 'Paragraph style' :
              kind === 'ink' ? 'Text color' :
                               'Highlight color');
      dialog = panel;
      editBar.prepend(panel);
      if (kind === 'more') {
        const commands = [];
        // Desktop controls hidden by the pane width stay reachable in More.
        if (!style.offsetWidth)
          commands.push(['paragraph','Paragraph style…']);
        for (const b of tools.querySelectorAll('.lon-tool')) {
          const action = b.dataset.writerAction;
          if (b.offsetWidth || ['more','table'].includes(action)) continue;
          commands.push([action, b.getAttribute('aria-label')]);
        }
        if (callbacks.localLink) commands.push(['local-link','Link local file or folder…']);
        if (window.notesAPI?.voice && window.LotsMedia) commands.push(['voice','Record voice memo…']);
        if (callbacks.playVideo) commands.push(['video','Video link…']);
        if (currentGroup()) commands.push(['ungroup',ungroup.textContent]);
        commands.push(['page-break','Page break'],['rtl','Right to left'],['ltr','Left to right'],
          ['heading-link','Copy heading link'],['typewriter',centered?'Turn off typewriter mode':'Typewriter mode'],
          ['read-first',setting(note,'readFirst')?'Turn off read first':'Read first by default'],['strike', 'Strikethrough'],
          ['table', tools.querySelector('[data-writer-action="table"]').title], ['divider', 'Divider'],
          ['section', 'Collapsible section'], ['formula', 'TeX formula (⇧⌘M)'], ['code', 'Code block'],
          ['datetime', 'Date and time'], ['internal-link', 'Link to note…'], ['clear-format', 'Clear formatting']);
        for (const [action,label] of commands) {
          if (!allowed(action)) continue;
          const b = tool(action, label, label);
          const source = tools.querySelector('[data-writer-action="' + action + '"]');
          if (source?.disabled) b.disabled = true;
          b.onclick = () => { closeDialog(); command(action); };
          panel.append(b);
        }
      } else if (kind === 'paragraph') {
        for (const option of style.options) {
          const b = tool('style', option.textContent, option.textContent);
          b.onclick = () => {
            closeDialog();
            style.value = option.value;
            style.onchange();
          };
          panel.append(b);
        }
      } else {
        panel.classList.add('lon-palette');
        for (const [label, value] of palettes[kind]) {
          const b = tool('color', label, label);
          b.dataset.color = value;
          const swatch = plain('span', 'lon-swatch');
          if (value === 'transparent' || value === 'inherit')
            swatch.classList.add('lon-swatch-reset');
          else
            swatch.style.backgroundColor = value;
          b.prepend(swatch);
          b.onclick = () => {
            closeDialog();
            restoreSelection();
            // The native editor removes a matching foreground override. Passing
            // CSS "inherit" directly to foreColor can create transparent text.
            const paint = value === 'inherit' ? getComputedStyle(visual).color : value;
            markBody();
            document.execCommand(kind === 'ink' ? 'foreColor' : 'hiliteColor', false, paint);
            remember();
            updateBody();
            reflect();
          };
          panel.append(b);
        }
      }
      panel.addEventListener('pointerdown', e => {
        if (e.target.closest('button'))
          e.preventDefault();
      });
      const choices = [...panel.querySelectorAll('button:enabled')];
      for (const choice of panel.querySelectorAll('button')) choice.setAttribute('role','menuitem');
      panel.addEventListener('keydown', event => {
        if (event.key === 'Tab') {
          const trigger = dialogTrigger;
          closeDialog(); trigger?.focus({preventScroll:true});
          return;
        }
        const index = choices.indexOf(document.activeElement);
        if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key) || index < 0) return;
        event.preventDefault(); event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        choices[next].focus();
      });
      placeDialog(panel, kind);
      // Moving focus off the iOS selection dismisses the software keyboard.
      // Its closing animation can move the trigger outside the viewport and
      // dismiss this menu too. Keep focus for touch, but allow keyboard entry.
      if (!callbacks.compactToolbar || !visual.contains(document.activeElement))
        choices[0]?.focus({preventScroll:true});
    }
    function command(action, button) {
      if (!allowed(action)) return;
      if (action === 'undo' || action === 'redo') return step(action);
      if (!editable)
        return;
      markBody();
      if (['more','paragraph','ink','highlight'].includes(action)) {
        showFormatMenu(action);
        return;
      }
      if (action === 'font') return fontDialog();
      if (action==='local-link' && callbacks.localLink) {
        const source=note.id;
        callbacks.localLink().then(result=>{
          if (result && note?.id===source && editable) insertLink(result.url,result.name);
        }).catch(error=>{status.textContent=error.message;});
        return;
      }
      if (action === 'link' || action==='video') {
        linkDialog(action==='video');
        return;
      }
      if (action === 'formula') {
        formulaDialog();
        return;
      }
      restoreSelection();
      if (action === 'internal-link') {
        chooseNoteLink().catch(error => {
          if (note)
            status.textContent = error?.message || 'Could not open the note picker.';
        });
        return;
      }
      if (action === 'ungroup') return removeGroup();
      if (action === 'section') {
        insertSection();
        return;
      }
      if (action==='read-first') {
        reading = !setting(note,'readFirst');
        note.readFirst = reading;
        preference('readFirst',reading);
        enable(true);
        return;
      }
      if (action==='typewriter') {
        centered = !centered;
        preference('typewriter',centered);
        root.classList.toggle('lon-centered',centered);
        centerLine(); return;
      }
      if (action==='rtl' || action==='ltr' || action==='heading-link') {
        const node=savedRange?.startContainer;
        const block=(node?.nodeType===1?node:node?.parentElement)?.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,div');
        if (!block || block===visual || !visual.contains(block)) return;
        if (action==='heading-link') {
          if (!/^H[1-6]$/.test(block.tagName)) { status.textContent='Place the cursor in a heading.'; return; }
          block.dataset.lonAnchor ||= 'section-'+crypto.randomUUID();
          const link=':/'+note.id+'#'+block.dataset.lonAnchor;
          if (callbacks.copyHeading) callbacks.copyHeading(link);
          else navigator.clipboard.writeText(link).catch(()=>{status.textContent='Could not copy heading link.';});
        } else block.dir=action;
        updateBody(); return;
      }
      if (action === 'divider' || action === 'page-break') {
        const f = document.createDocumentFragment(), after = plain('p');
        after.append(plain('br'));
        const rule=plain('hr');
        if (action==='page-break') rule.setAttribute('data-page-break','true');
        f.append(rule, after);
        insertFragment(f);
        return;
      }
      if (action === 'datetime') {
        const date =
            new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'}).format(new Date());
        document.execCommand('insertText', false, date);
        remember();
        updateBody();
        return;
      }
      if (action === 'voice') {
        const source=note.id, generation=rev;
        window.LotsMedia.record(root,source,()=>note?.id===source && rev===generation && editable && !guarded,insertAttachment,status);
        return;
      }
      if (action === 'attach') {
        callbacks.onAttach?.();
        return;
      }
      if (action === 'table') {
        // A narrow toolbar offers Table inside More. Anchor to the visible
        // launcher when the original button is in overflow.
        const anchor = [button, more].find(b => b && window.LotsPopovers?.visible(b,root));
        if (tableEditor?.showSelectionOptions(anchor)) return;
        const f = document.createDocumentFragment(), table = plain('table'), tr = table.createTHead().insertRow();
        const token = String(++tableCounter);
        table.dataset.lonNewTable = token;
        for (let i = 0; i < 2; i++) {
          const c = plain('th');
          c.append(plain('br'));
          tr.append(c);
        }
        const body = table.createTBody();
        for (let i = 0; i < 2; i++) {
          const row = body.insertRow();
          for (let j = 0; j < 2; j++)
            row.insertCell().append(plain('br'));
        }
        const after = plain('p');
        after.append(plain('br'));
        f.append(table, after);
        insertFragment(f);
        const inserted = visual.querySelector('table[data-lon-new-table="' + token + '"]');
        if (inserted) {
          inserted.removeAttribute('data-lon-new-table');
          tableEditor?.focusCell(inserted.rows[0].cells[0]);
          remember();
        }
        return;
      }
      if (action === 'checklist') {
        const range = window.getSelection()?.rangeCount ? window.getSelection().getRangeAt(0) : null;
        if (!range || !visual.contains(range.commonAncestorContainer)) return;
        const selection = range.cloneContents();
        if (selection.querySelector('table,tr,td,th,pre,[data-lon-attachment-ui],input,ul,ol')) {
          status.textContent='Select ordinary text within one cell or paragraph group.';
          return;
        }
        const lines = [];
        let line = document.createDocumentFragment();
        const finish = () => { lines.push(line); line = document.createDocumentFragment(); };
        function collect(node) {
          if (node.nodeName === 'BR') { finish(); return; }
          if (/^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/.test(node.nodeName)) {
            if (line.childNodes.length) finish();
            const start = lines.length;
            for (const child of [...node.childNodes]) collect(child);
            if (line.childNodes.length || start === lines.length) finish();
          } else if (node.nodeType === 3 && node.data.includes('\n')) {
            node.data.split(/\r?\n/).forEach((text,i)=>{ if(i) finish(); line.append(text); });
          } else line.append(node);
        }
        for (const child of [...selection.childNodes]) collect(child);
        if (line.childNodes.length || !lines.length) finish();
        const ul = plain('ul', 'joplin-checklist');
        for (const line of lines) {
          const item = plain('li', 'lon-task-row'), check = newChecklistBox();
          check.dataset.lonNewTask = '';
          item.append(check, line.childNodes.length ? line : plain('br'));
          ul.append(item);
        }
        insertFragment(ul);
        // insertHTML may put the caret after the entire list or strip
        // contenteditable from pasted controls. Place it explicitly in the new row.
        const boxes = visual.querySelectorAll('input[data-lon-new-task]');
        for (const box of boxes) {
          box.removeAttribute('data-lon-new-task');
          box.setAttribute('contenteditable', 'false');
        }
        const row = boxes[boxes.length - 1]?.closest('li');
        if (row) focusTaskEnd(row);
        return;
      }
      if (action === 'code' && currentGroup()?.matches('pre')) return removeGroup();
      const cmds = {
        bold: ['bold'],
        italic: ['italic'],
        underline: ['underline'],
        strike: ['strikeThrough'],
        'clear-format': ['removeFormat'],
        code: ['formatBlock', 'pre'],
        bullets: ['insertUnorderedList'],
        numbers: ['insertOrderedList']
      };
      const chosen = cmds[action];
      if (!chosen)
        return;
      document.execCommand(chosen[0], false, chosen[1] || null);
      remember();
      updateBody();
      reflect();
    }
    function selectionChanged() {
      if (nextFont && !atFontCaret()) nextFont = null;
      if (!note || !editable || !visual.contains(document.activeElement)) return;
      if (!changingChecklist && !isComposing) normalizeTaskCaret();
      remember();
      reflect();
    }
    function reflect() {
      if (!editable || !visual.contains(window.getSelection()?.anchorNode))
        return;
      colorsAtSelection();
      for (const name of ['bold', 'italic', 'underline']) {
        tools.querySelector('[data-writer-action=' + name + ']')
            ?.setAttribute('aria-pressed', String(document.queryCommandState(name)));
      }
      const value = String(document.queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '');
      style.value = [...style.options].some(o => o.value === value) ? value : 'p';
      reflectStyle();
      const group = currentGroup();
      ungroup.hidden = !group;
      if (group) {
        const label = {pre:'Remove code block',blockquote:'Remove quote',details:'Ungroup section'}[group.localName];
        ungroup.textContent = label;
        ungroup.setAttribute('aria-label',label);
        ungroup.title = label + ' and keep the contents';
      }
      const pre = codeBlockAt(savedRange?.startContainer);
      leaveCode.hidden = !pre || codeBlockAt(savedRange.endContainer) !== pre;
      codeLanguage.hidden = !syntax || leaveCode.hidden;
      if (!codeLanguage.hidden) {
        showDetectedLanguage(pre);
        const hint = window.LotsCodeSyntax.language(pre);
        codeLanguage.value = window.LotsCodeSyntax.canonical(hint) || '';
      }
    }
    style.onpointerdown = remember;
    style.onchange = () => {
      reflectStyle();
      if (editable) {
        restoreSelection();
        markBody();
        const group = currentGroup();
        if (style.value === 'p' && group?.matches('pre,blockquote')) return removeGroup();
        document.execCommand('formatBlock', false, style.value);
        remember();
        updateBody();
        reflect();
      }
    };
    tools.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) {
        if (!compact || e.pointerType !== 'touch') e.preventDefault();
        remember();
      }
    });
    tools.addEventListener('click', e => {
      const b = e.target.closest('[data-writer-action]');
      if (b)
        command(b.dataset.writerAction, b);
    });
    root.addEventListener('pointerdown', e => {
      if (dialog && !dialog.contains(e.target) && !e.target.closest('.lon-tools'))
        closeDialog();
    });
    title.addEventListener('beforeinput', event => {
      if (event.isComposing || !['insertLineBreak','insertParagraph'].includes(event.inputType)) return;
      event.preventDefault();
      if (editable) visual.focus();
    });
    title.addEventListener('input', event => {
      // A textarea wraps long titles naturally. Preserve the single-line
      // note format when a pasted title contains line separators.
      if (!event.isComposing && /[\r\n]/.test(title.value)) {
        const position = title.selectionStart;
        title.value = title.value.replace(/[\r\n]/g,' ');
        title.setSelectionRange(position,position);
      }
      sizeTitle();
      const action = historyAction(event.inputType);
      if (action) step(action, title);
      else recordEdit(title, event);
    });
    title.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        visual.focus();
      }
    });
    visual.addEventListener('input', event => {
      restoreObjects?.();
      // The checkbox change handler updates the checked attribute and list
      // class together. An earlier input would record a half-finished toggle.
      if (event.target.matches('input[type=checkbox]') || event.target.closest('[data-lon-attachment-ui]')) return;
      const action = historyAction(event.inputType);
      if (action) return step(action, visual);
      // Some iOS keyboard edits aren't cancelable or supply no target range.
      if (isTaskDeletion(event) && deleteChecklistRow(event)) return;
      leaveLinkOnSpace(event);
      linkFinishedWord(event);
      updateBody(event);
      remember();
      if (centered) requestAnimationFrame(centerLine);
      completeInline().catch(()=>{ if (editable) status.textContent='Suggestions unavailable.'; });
    });
    visual.addEventListener('keyup', () => {
      remember();
      reflect();
    });
    visual.addEventListener('mouseup', () => {
      remember();
      reflect();
    });
    visual.addEventListener('change', e => {
      const box = e.target.closest('input[type=checkbox]');
      if (!editable || !box)
        return;
      box.toggleAttribute('checked', box.checked);
      box.closest('li')?.classList.toggle('checked', box.checked);
      updateBody();
    });
    function openTarget(target, e) {
      const href = target?.dataset.lonHref || target?.dataset.lonImage;
      if (!href)
        return;
      if (callbacks.playVideo && target.textContent.startsWith('▶ ') && videoURL(href)) {
        e.preventDefault();
        window.LotsMedia?.pause();
        callbacks.playVideo(videoURL(href));
        return;
      }
      if (editable && !e.metaKey && !e.ctrlKey && !target.dataset.lonImage) {
        if (editableLink(target)) {
          e.preventDefault();
          linkActions(target);
        }
        return;
      }
      e.preventDefault();
      if (href.startsWith(':/')) {
        const [id,anchor] = href.slice(2).split('#');
        if (target.dataset.lonImage || target.dataset.lonResource)
          callbacks.onOpenResource?.(id);
        else if (callbacks.onOpenReference)
          callbacks.onOpenReference(id,anchor);
        else
          callbacks.onOpenNote?.(id);
      } else if (href.startsWith('#'))
        revealHeading(visual.querySelector('[data-lon-anchor="' + CSS.escape(href.slice(1)) + '"]'));
      else
        callbacks.onOpenExternal?.(href);
    }
    visual.addEventListener('click', e => {
      if (e.target.closest('[data-lon-attachment-ui]')) return;
      const formula = e.target.closest('[data-lon-formula]');
      if (formula && editable && allowed('formula')) {
        e.preventDefault();
        formulaDialog(formula);
        return;
      }
      const summary = e.target.closest('summary');
      if (summary && editable) {
        // Leave the title text editable. The disclosure marker toggles the section.
        e.preventDefault();
        const bounds = summary.getBoundingClientRect(), css = getComputedStyle(summary);
        const offset = css.direction === 'rtl' ? bounds.right - e.clientX : e.clientX - bounds.left;
        if ((e.detail === 0 && e.clientX === 0) || (offset >= 0 && offset < parseFloat(css.paddingInlineStart) * (bounds.width / summary.offsetWidth || 1))) {
          const details = summary.parentElement;
          if (details?.tagName === 'DETAILS') {
            revealed.delete(details);
            details.open = !details.open;
            updateBody();
          }
        }
        return;
      }
      openTarget(e.target.closest('[data-lon-href],[data-lon-image]'), e);
    });
    let changingChecklist = false;
    function listItemAt(node) {
      return (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('li');
    }
    function emptyChecklistRow(row) {
      return !row.textContent.replace(/[\u200b\ufeff]/g, '').trim() &&
          !row.querySelector('ul,ol,table,hr,[data-lon-image],[data-lon-formula],[data-lon-resource]');
    }
    function caretAfterCheckbox(range, box) {
      const floor = document.createRange();
      floor.setStartAfter(box);
      floor.collapse(true);
      if (range.compareBoundaryPoints(Range.START_TO_START, floor) < 0) {
        range.setStartAfter(box);
        return true;
      }
      return false;
    }
    function normalizeTaskCaret(arrow) {
      const selection = window.getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount || document.activeElement !== visual) return;
      const row = listItemAt(selection.anchorNode);
      if (!row?.classList.contains('lon-task-row') || !visual.contains(row)) return;
      const box = row.querySelector('input.lon-task-marker'), caret = selection.getRangeAt(0);
      if (!box) return;
      if (arrow) {
        if (arrow !== (getComputedStyle(row).direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft')) return;
        const prefix = caret.cloneRange();
        prefix.setStartAfter(box);
        if (prefix.toString() || prefix.cloneContents().querySelector('br,img,input,[contenteditable=false]')) return;
        // Skip the non-editable marker on the way to the preceding line.
        // The browser performs the actual arrow movement and bidi navigation.
        caret.setStartBefore(box);
        caret.collapse(true);
      } else if (!caretAfterCheckbox(caret, box)) {
        return;
      }
      selection.removeAllRanges();
      selection.addRange(caret);
    }
    function focusTaskEnd(row) {
      visual.focus();
      const caret = document.createRange();
      caret.selectNodeContents(row);
      if (row.lastChild?.nodeName === 'BR') caret.setEndBefore(row.lastChild);
      caret.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(caret);
      remember();
    }
    function exitTaskWithoutCommand(row, selection) {
      const list = row.parentElement;
      const trailing = list.cloneNode(false);
      while (row.nextSibling) trailing.append(row.nextSibling);
      const paragraph = plain('p');
      paragraph.append(plain('br'));
      list.after(paragraph);
      if (trailing.children.length) paragraph.after(trailing);
      row.remove();
      if (!list.children.length) list.remove();
      const caret = document.createRange();
      caret.setStart(paragraph, 0);
      caret.collapse(true);
      selection.removeAllRanges();
      selection.addRange(caret);
    }
    function exitChecklistRow(row, selection) {
      // A noneditable checkbox still counts as content to the native list editor. Temporarily
      // present its empty line as a BR, then restore the original row retained by native Undo.
      const original = document.createDocumentFragment();
      while (row.firstChild) original.append(row.firstChild);
      row.append(plain('br'));
      const initial = document.createRange();
      initial.setStart(row, 0);
      initial.collapse(true);
      selection.removeAllRanges();
      selection.addRange(initial);
      const separator = document.queryCommandValue('defaultParagraphSeparator');
      document.execCommand('defaultParagraphSeparator', false, 'p');
      try {
        let item = row;
        do {
          if (!document.execCommand('insertParagraph', false)) {
            exitTaskWithoutCommand(item, selection);
            break;
          }
          const ancestor = listItemAt(selection.anchorNode);
          if (!ancestor || ancestor === item || !emptyChecklistRow(ancestor)) break;
          item = ancestor;
        } while (visual.contains(item));
      } finally {
        row.replaceChildren(original);
        if (separator && separator !== 'p')
          document.execCommand('defaultParagraphSeparator', false, separator);
      }
    }
    function splitChecklistRow(row, box, range, selection) {
      const list = row.parentElement, before = row.previousElementSibling, after = row.nextElementSibling;
      caretAfterCheckbox(range, box);
      // Imported task lists sometimes wrap the text in a paragraph. The browser should split
      // the list item, not the paragraph inside it. Inline wrappers retain their formatting.
      let layout;
      if (row.querySelector('p,div')) {
        layout = plain('style');
        layout.textContent = '.lon-editor .lon-rich li p,.lon-editor .lon-rich li div{display:inline!important}';
        document.head.append(layout);
      }
      let inserted;
      try { inserted = document.execCommand('insertParagraph', false); }
      finally { layout?.remove(); }
      // WebKit can decline a nested editing command inside a software keyboard's
      // beforeinput. Finish the same edit at the supplied DOM range in that case.
      if (!inserted) {
        range.deleteContents();
        const tail = range.cloneRange();
        tail.setEnd(row, row.childNodes.length);
        const next = plain('li');
        next.append(tail.extractContents());
        if (!next.hasChildNodes()) next.append(plain('br'));
        row.after(next);
      }
      const leading = before ? before.nextElementSibling : list.firstElementChild;
      const next = leading?.nextElementSibling;
      if (!next?.matches('li') || next === after) return;
      let fresh = checklistBox(next);
      if (!fresh) {
        fresh = newChecklistBox();
        const first = next.firstElementChild;
        (first?.matches('p,div') && first === next.firstChild ? first : next).prepend(fresh);
      }
      fresh.checked = false;
      fresh.removeAttribute('checked');
      prepareTaskRow(next, fresh);
      const caret = selection.rangeCount ? selection.getRangeAt(0) : document.createRange();
      if (!next.contains(caret.startContainer)) {
        caret.setStartAfter(fresh);
        caret.collapse(true);
      } else { caretAfterCheckbox(caret, fresh); }
      selection.removeAllRanges();
      selection.addRange(caret);
    }
    function isTaskDeletion(event) {
      return /^(delete(Content|Word|SoftLine|HardLine)(Backward|Forward)|deleteByCut|deleteContent)$/.test(event.inputType);
    }
    function deleteChecklistRow(event) {
      if (!editable || changingChecklist || changingCode || isComposing || event.isComposing ||
          event.defaultPrevented || (event.type !== 'input' && !event.cancelable) ||
          event.target.closest('button,select,[data-lon-attachment-ui]')) return false;
      const selection = window.getSelection();
      if (!selection?.rangeCount) return false;
      const range = selection.getRangeAt(0);
      const row = listItemAt(range.startContainer);
      if (!row || !visual.contains(row) || listItemAt(range.endContainer) !== row ||
          !row.parentElement?.matches('ul,ol')) return false;
      const marker = checklistBox(row);
      if (!marker && !(event.type === 'input' && row.classList.contains('lon-task-row'))) return false;
      // Don't turn a row containing a nested list, attachment or second
      // control into a blank paragraph when its label is deleted.
      if (row.querySelector('ul,ol,table,hr,[data-lon-image],[data-lon-formula],[data-lon-resource],[data-lon-attachment-ui]') ||
          row.querySelectorAll('input').length > (marker ? 1 : 0)) return false;
      if (!emptyChecklistRow(row)) {
        if (event.type === 'input') return false;
        // WebKit supplies the precise deletion range even for a collapsed
        // caret. Check both sides so deleting part of a task keeps its box.
        const target = event.getTargetRanges?.()[0] || range;
        if (!row.contains(target.startContainer) || !row.contains(target.endContainer)) return false;
        const left = document.createRange(), right = document.createRange();
        left.setStart(row, 0);
        left.setEnd(target.startContainer, target.startOffset);
        right.setStart(target.endContainer, target.endOffset);
        right.setEnd(row, row.childNodes.length);
        const clean = s => s.replace(/[\u200b\ufeff]/g, '');
        if (target.collapsed) {
          // Blink can omit target ranges on a backward/forward delete. Once its
          // input event has fired it is too late to join the native undo step.
          // Infer a single character only when the caret touches that character.
          const back = event.inputType === 'deleteContentBackward' || event.key === 'Backspace';
          const forward = event.inputType === 'deleteContentForward' || event.key === 'Delete';
          if ((!back && !forward) || row.querySelector('br:not(:last-child)')) return false;
          const near = clean((back ? left : right).toString());
          if (!near || clean((back ? right : left).toString())) return false;
          const single = typeof Intl.Segmenter === 'function'
            ? [...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(near)].length === 1
            : Array.from(near).length === 1;
          if (!single) return false;
        } else if (clean(left.toString() + right.toString()).trim()) return false;
      }
      if (event.type !== 'input') event.preventDefault();
      changingChecklist = true;
      try { exitChecklistRow(row, selection); }
      finally { changingChecklist = false; }
      remember();
      updateBody();
      reflect();
      return true;
    }
    function checklistReturn(event) {
      if (!editable || changingChecklist || isComposing || event.isComposing || event.keyCode === 229 ||
          event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      if (event.target.matches('input[type=checkbox]') && listItemAt(event.target)) {
        focusTaskEnd(listItemAt(event.target));
      } else if (event.target.closest('button,input,select,[contenteditable=false]')) return false;
      const selection = window.getSelection();
      if (!selection?.rangeCount) return false;
      const range = selection.getRangeAt(0), row = listItemAt(range.startContainer);
      if (!row || !visual.contains(row) || listItemAt(range.endContainer) !== row) return false;
      const box = checklistBox(row);
      if (!box || !row.parentElement?.matches('ul,ol')) return false;
      event.preventDefault();
      changingChecklist = true;
      try {
        if (emptyChecklistRow(row)) exitChecklistRow(row, selection);
        else splitChecklistRow(row, box, range, selection);
      } finally { changingChecklist = false; }
      remember();
      updateBody();
      reflect();
      return true;
    }
    function currentGroup() {
      const node = savedRange?.commonAncestorContainer;
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const group = el?.closest('pre,blockquote,details');
      return group && visual.contains(group) && !group.closest('[data-lon-attachment-ui]') ? group : null;
    }
    function removeGroup() {
      const group = currentGroup();
      if (!group || !editable || guarded || isComposing) return;
      restoreSelection();
      markBody();
      // Move the actual nodes so links, inline formatting and embedded files
      // survive. Restore the caret on its original text node when possible.
      const {startContainer:node, startOffset:offset} = savedRange;
      const code = group.matches('pre');
      const block = plain(code ? 'p' : 'div');
      if (code) {
        block.style.whiteSpace = 'pre-wrap';
        for (const wrapper of group.querySelectorAll('code')) wrapper.replaceWith(...wrapper.childNodes);
      } else if (group.matches('details')) {
        const summary = group.querySelector(':scope > summary');
        if (summary) {
          const title = plain('p');
          title.append(...summary.childNodes);
          summary.replaceWith(title);
        }
      }
      block.append(...group.childNodes);
      if (!block.hasChildNodes()) block.append(plain('br'));
      group.replaceWith(block);
      if (node.nodeType === Node.TEXT_NODE && block.contains(node)) getSelection().collapse(node,offset);
      else getSelection().collapse(block,0);
      remember();
      updateBody();
      reflect();
    }
    function codeBlockAt(node) {
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const pre = el?.closest('pre');
      return pre && visual.contains(pre) ? pre : null;
    }
    let changingCode = false;
    function lastCodeLineIsBlank(pre, caret) {
      if (!caret.collapsed) return false;
      const before = document.createRange(), after = document.createRange();
      before.selectNodeContents(pre);
      before.setEnd(caret.startContainer, caret.startOffset);
      after.selectNodeContents(pre);
      after.setStart(caret.endContainer, caret.endOffset);
      const tail = after.cloneContents();
      // Chromium can leave a final BR as a caret placeholder after a native line break.
      const nativeNewline = tail.textContent === '\n' && caret.startContainer.nodeValue === '\n' &&
          caret.startOffset === 0;
      if ((tail.textContent && !nativeNewline) || tail.querySelectorAll('br').length > 1) return false;
      const head = before.cloneContents();
      for (const br of head.querySelectorAll('br')) br.replaceWith('\n');
      return /(?:^|\n)[ \t\u00a0]*$/.test(head.textContent);
    }
    function insertCodeBreak(pre, exit) {
      const selection = window.getSelection();
      if (exit) {
        // Split a temporary empty paragraph. Chromium records creation of the
        // adjacent body paragraph in its native undo history without rewriting PRE.
        const boundary = plain('p');
        boundary.append(plain('br'));
        pre.after(boundary);
        const edit = document.createRange();
        edit.setStart(boundary,0);
        edit.collapse(true);
        selection.removeAllRanges();
        selection.addRange(edit);
        changingCode = true;
        let inserted;
        try {
          inserted = document.execCommand('insertParagraph', false);
        } finally {
          boundary.remove();
          changingCode = false;
        }
        const paragraph = pre.nextElementSibling;
        if (inserted && paragraph?.matches('p')) {
          const next = document.createRange();
          next.selectNodeContents(paragraph);
          next.collapse(true);
          selection.removeAllRanges();
          selection.addRange(next);
        }
      } else {
        document.execCommand('insertLineBreak', false);
      }
      remember();
      updateBody();
      reflect();
    }
    function codeReturn(event) {
      if (!editable || isComposing || event.isComposing || event.altKey || event.key !== 'Enter') return false;
      const selection = window.getSelection();
      if (!selection.rangeCount) return false;
      const caret = selection.getRangeAt(0), pre = codeBlockAt(caret.startContainer);
      if (!pre || codeBlockAt(caret.endContainer) !== pre) return false;
      const exit = !event.shiftKey && (event.metaKey || event.ctrlKey || lastCodeLineIsBlank(pre, caret));
      event.preventDefault();
      event.stopPropagation();
      insertCodeBreak(pre, exit);
      return true;
    }
    function desktopTypingKey(event) {
      if (compact || !editable || guarded || event.defaultPrevented || event.target !== visual ||
          isComposing || event.isComposing || event.keyCode === 229 || event.metaKey ||
          event.ctrlKey || event.altKey || event.shiftKey ||
          (event.key !== 'Tab' && event.key !== 'Enter')) return false;
      const selection = getSelection();
      if (!selection?.rangeCount) return false;
      const range = selection.getRangeAt(0);
      const node = range.startContainer;
      const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      if (!visual.contains(range.commonAncestorContainer) || el.closest('table,[contenteditable=false]')) return false;
      if (event.key === 'Tab') {
        event.preventDefault();
        nextFont = null;
        // Chromium inserts a real tab with preserved whitespace and sends input.
        markBody();
        document.execCommand('insertText', false, '\t');
        remember();
        updateBody();
        return true;
      }
      if (!range.collapsed || node.nodeType !== Node.TEXT_NODE || range.startOffset !== node.length ||
          !/^-[ \u00a0]*$/.test(node.data) || el.closest('li,pre,code,summary,a,h1,h2,h3,h4,h5,h6')) return false;
      // Only replace a standalone marker. Never remove neighboring content.
      let marker = node;
      while (marker.parentElement !== visual && marker.parentElement.matches('span,b,i,strong,em,u,s,font')) {
        if (marker.parentElement.childNodes.length !== 1) return false;
        marker = marker.parentElement;
      }
      const block = marker.parentElement;
      if (block !== visual && !block.matches('p,div,blockquote,details')) return false;
      const boundary = n => !n || n.matches?.('br,p,div,ul,ol,blockquote,pre,details,table,h1,h2,h3,h4,h5,h6');
      if (!boundary(marker.previousSibling) || !boundary(marker.nextSibling)) return false;
      if (block !== visual && block.matches('p,div')) {
        if (marker.previousSibling || (marker.nextSibling &&
            (!marker.nextSibling.matches?.('br') || marker.nextSibling.nextSibling))) return false;
        marker = block;
      }
      event.preventDefault();
      markBody();
      const list = plain('ul'), item = plain('li');
      list.style.listStyleType = '"- "';
      item.append(plain('br'));
      list.append(item);
      marker.replaceWith(list);
      focusLineStart(item);
      updateBody();
      reflect();
      return true;
    }
    visual.addEventListener('keydown', e => {
      if (e.target.closest('[data-lon-attachment-ui]')) return;
      if (e.key === 'Backspace' && sectionBackspace(e)) return;
      if (desktopTypingKey(e)) return;
      if (editable && !isComposing && !e.isComposing && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) normalizeTaskCaret(e.key);
      if (e.key === 'Enter' && sectionReturn(e)) return;
      if ((e.key === 'ArrowDown' || e.key === 'Enter') && e.target === visual && continueBelowFile(e)) return;
      if (codeReturn(e)) return;
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey && !e.ctrlKey && !e.metaKey &&
          e.keyCode !== 229 && deleteChecklistRow(e)) return;
      if (e.key === 'Enter' && checklistReturn(e)) return;
      if (e.key === 'Enter' && editable && allowed('formula') && e.target.matches('[data-lon-formula]')) {
        e.preventDefault();
        formulaDialog(e.target);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm' && !e.altKey && editable && allowed('formula')) {
        e.preventDefault();
        e.stopPropagation();
        formulaDialog();
        return;
      }
      if (e.key === 'Enter' && e.target.matches('[data-lon-href],[data-lon-image]')) {
        openTarget(e.target, e);
        if (e.defaultPrevented) return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing)
        return;
      if (e.shiftKey && ['Period', 'Comma'].includes(e.code)) {
        e.preventDefault();
        e.stopPropagation();
        for (const section of visual.querySelectorAll('details'))
          section.open = e.code === 'Period';
        if (editable)
          updateBody();
        return;
      }
      if (!e.shiftKey && (e.code === 'Period' || e.key === '.')) {
        const section = currentSection();
        if (!editable && !section)
          return;
        e.preventDefault();
        e.stopPropagation();
        remember();
        if (section) {
          section.open = !section.open;
          if (editable)
            updateBody();
        } else
          command('section');
        return;
      }
      if (!editable || e.shiftKey)
        return;
      const action = {b: 'bold', i: 'italic', u: 'underline', k: 'link'}[e.key.toLowerCase()];
      if (action) {
        e.preventDefault();
        e.stopPropagation();
        remember();
        command(action);
      }
    });
    root.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        e.stopPropagation();
        toggleToolbar();
        return;
      }
      if (dialog && e.key === 'Escape') {
        e.preventDefault();
        const returnButton = dialog.matches('.lon-format-menu') ? dialogTrigger : null;
        closeDialog();
        if (returnButton?.isConnected && !visual.contains(document.activeElement)) returnButton.focus({preventScroll:true});
        else restoreSelection();
      }
    });
    function copyAttachmentSelection(event) {
      if (!event.clipboardData || event.target.closest('[data-lon-attachment-ui]')) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (!visual.contains(range.commonAncestorContainer)) return;
      const fragment = range.cloneContents();
      if (!fragment.querySelector('[data-lon-attachment-ui]')) return;
      const html = storedHTML(fragment);
      const text = window.LotsInspector.paragraphsOf(inertHTML(html)).join('\n');
      event.clipboardData.setData('text/html', html);
      event.clipboardData.setData('text/plain', text || fragment.querySelector('[data-lon-alt]')?.dataset.lonAlt || '');
      event.preventDefault();
      if (event.type === 'cut' && editable) document.execCommand('delete');
    }
    visual.addEventListener('copy', copyAttachmentSelection);
    visual.addEventListener('cut', copyAttachmentSelection);
    // Snapshot the File objects before the drag/clipboard store expires.
    // Insert a batch as one undo unit, and never let late work cross notes.
    let transferring = false;
    function receiveFiles(data, point) {
      const stage = callbacks.pickDroppedAttachment || window.notesAPI?.pickDroppedAttachment;
      if (!allowed('attach') || !stage || !editable || !data) return false;
      const files = Array.from(data.files || []);
      if (!files.length) for (const item of Array.from(data.items || [])) {
        const file = item.kind === 'file' && item.getAsFile?.();
        if (file) files.push(file);
      }
      if (!files.length) return false;
      if (transferring) { status.textContent = 'Wait for the previous files to finish.'; return true; }
      const generation = rev, id = note.id;
      let range = point && document.caretRangeFromPoint?.(point.clientX,point.clientY);
      if (!range || !visual.contains(range.startContainer)) range = savedRange?.cloneRange();
      if (range) {
        const element = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        const chip = element?.closest('[data-lon-resource],[data-lon-image],[data-lon-attachment-ui]');
        if (chip) { range.setStartAfter(chip.closest('[data-lon-href],[data-lon-image]') || chip); range.collapse(true); }
      }
      transferring = true;
      const active = () => generation === rev && editable && note?.id === id;
      const started = body;
      (async () => {
        const items = [];
        for (const file of files) {
          if (!active()) return;
          const item = await stage(id, file);
          if (!item || !ID.test(item.id)) throw Error('File insertion was canceled.');
          items.push(item);
        }
        if (!active()) return;
        if (body !== started || (range && !visual.contains(range.commonAncestorContainer)))
          throw Error('The note changed. Place the cursor and attach the files again.');
        savedRange = range || null;
        insertAttachments(items);
      })().catch(error => {
        if (active()) status.textContent = error?.message || 'Could not attach the files.';
      }).finally(() => { transferring = false; });
      return true;
    }
    visual.addEventListener('paste', e => {
      if (e.target.closest('[data-lon-attachment-ui]')) return;
      e.preventDefault();
      if (!editable || !e.clipboardData)
        return;
      remember();
      if (receiveFiles(e.clipboardData)) return;
      const text = e.clipboardData.getData('text/plain');
      const pre = codeBlockAt(savedRange?.startContainer);
      if (text && pre && pre === codeBlockAt(savedRange.endContainer)) {
        // WebKit's insertText splits PRE at every newline and can turn
        // straight quotes into smart quotes. Paste one escaped text node.
        insertFragment(document.createTextNode(text.replace(/\r\n?/g, '\n')));
        return;
      }
      if (!pre && /^:\/[0-9a-f]{32}#[\w.-]{1,130}$/.test(text.trim())) {
        insertLink(text.trim(),'Jump to heading'); return;
      }
      if (callbacks.linkOnPaste && libraryLink.test(text.trim()) && !pre) {
        insertLink(text.trim().toLowerCase());
        return;
      }
      const rich = e.clipboardData.getData('text/html');
      const clean = rich && cleanTree(inertHTML(rich), 'view');
      if (clean && (clean.textContent.trim() || clean.querySelector('br,hr,table,input,[data-lon-image],[data-lon-formula]'))) {
        if (!insideLinkExclusion()) linkifyFragment(clean);
        insertFragment(clean);
      } else if (text) {
        const fragment = document.createDocumentFragment();
        if (!insideLinkExclusion() && /@|https?:|www\./i.test(text)) {
          for (const [i,line] of text.split(/\r\n?|\n/).entries()) {
            if (i) fragment.append(plain('br'));
            fragment.append(document.createTextNode(line));
          }
        }
        if (fragment.hasChildNodes() && linkifyFragment(fragment)) insertFragment(fragment);
        else document.execCommand('insertText', false, text);
      }
      updateBody();
    });
    // Block browser URL navigation and injection of dragged HTML.
    visual.addEventListener('dragover', e => e.preventDefault());
    visual.addEventListener('drop', e => {
      e.preventDefault();
      if (!editable) return;
      remember();
      receiveFiles(e.dataTransfer,e);
    });
    clear();
    return {
      open,
      clear,
      snapshot,
      undo: () => step('undo'),
      redo: () => step('redo'),
      insertAttachment,
      restoreSelection() { if (editable && !guarded) restoreSelection(); },
      refreshAttachments() { attachments?.refresh(true); },
      toggleToolbar,
      insertMarkdown,
      focusTitle() {
        title.focus();
        title.select();
      },
      focusBody() {
        visual.focus();
      },
      setStatus(text) {
        status.textContent = text || '';
      },
      setReadOnly(value) {
        if (guarded !== Boolean(value)) {
          guarded = Boolean(value);
          resetHistory();
        }
        enable(true);
        attachments?.refresh();
      }
    };
  }
  window.LotsEditor = Object.freeze({
    mount,
    menuHistory(action) {
      if (action !== 'undo' && action !== 'redo') return;
      const active = document.activeElement;
      const root = active?.closest('.lon-title,.lon-rich,.lon-tools,.lon-leave-code,.lon-ungroup,.lon-code-language')?.closest('.lon-editor') ||
          (active === document.body && !document.querySelector('[aria-modal="true"]:not([hidden]),dialog[open]') &&
           [...document.querySelectorAll('.lon-editor')].find(el => el.getClientRects().length));
      if (root && !root.dispatchEvent(new CustomEvent('lots-history', {detail:action, cancelable:true}))) return;
      if (active?.matches('input,textarea') || active?.isContentEditable) document.execCommand(action);
    },
    revealHeading,
    previewFragment(html) {
      return cleanTree(inertHTML(html), 'view');
    }
  });
})();
