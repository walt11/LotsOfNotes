// A visual editor for Joplin HTML notes. Templates parse imported markup in a
// separate inert document. Only newly constructed, allowlisted elements enter
// the privileged application window. The stored document never contains a
// machine-specific preview URL or a contenteditable control.
(() => {
  'use strict';

  const ID = /^[a-f0-9]{32}$/i;
  const attachmentModes = new Set(['text', 'thumbnail', 'small', 'medium', 'large']);
  function copyAttachmentMode(source, target, reference) {
    const mode = source.dataset?.lonAttachmentMode;
    if (/^:\/[0-9a-f]{32}$/i.test(reference) && attachmentModes.has(mode))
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
      // Never activate a player in the editor. Carry usable media targets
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
  // Collect matches in reading order across adjacent inline styles, without
  // crossing paragraphs, line breaks, table cells, or attachment controls.
  const searchBoundaries = new Set('p div h1 h2 h3 h4 h5 h6 li br hr blockquote pre caption td th dt dd details summary'.split(' '));
  function searchRanges(visual, words) {
    const limit = 2000;
    const fold = value => value.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase();
    const wanted = [...new Set(words.map(word => fold(String(word))).filter(Boolean))];
    if (!wanted.length) return [];
    const pattern = new RegExp(wanted.sort((a,b) => b.length - a.length)
      .map(word => word.replace(/[.*+?^$()|[\]\\{}]/g,'\\$&')).join('|'), 'gu');
    const ranges = [];
    let nodes = [], source = '';
    function flush() {
      if (!source || ranges.length >= limit) return;
      const text = fold(source);
      // Often the folded and original strings have exactly the same offsets.
      // If accents took up separate code units, map back to the original DOM.
      let offsets;
      if (text.length !== source.length) {
        offsets = [];
        let start = 0;
        for (const char of source) {
          const part = fold(char);
          for (let i = 0; i < part.length; i++) offsets.push(start);
          start += char.length;
        }
        offsets.push(start);
      }
      let first = 0, last = 0;
      for (const hit of text.matchAll(pattern)) {
        const start = offsets?.[hit.index] ?? hit.index;
        const after = hit.index + hit[0].length;
        const end = offsets?.[after] ?? after;
        while (nodes[first].end <= start) first++;
        last = Math.max(first, last);
        while (nodes[last].end < end) last++;
        const range = document.createRange();
        range.setStart(nodes[first].node, start - nodes[first].start);
        range.setEnd(nodes[last].node, end - nodes[last].start);
        ranges.push(range);
        if (ranges.length === limit) break;
      }
      nodes = [];
      source = '';
    }
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.length) {
          nodes.push({node, start:source.length, end:source.length + node.length});
          source += node.data;
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches('img,input,[data-lon-attachment-ui],[data-lon-formula],[hidden],.katex')) {
        flush();
        return;
      }
      const boundary = searchBoundaries.has(node.localName);
      if (boundary) flush();
      for (const child of node.childNodes) {
        if (ranges.length === limit) break;
        visit(child);
      }
      if (boundary) flush();
    }
    visit(visual);
    flush();
    return ranges;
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
      bullets:'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
      numbers:'M10 6h11M10 12h11M10 18h11M3 5l2-1v5M2.5 15c0-3 4-3 4-.8 0 1.6-3 3.1-4 4.8h4',
      checklist:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM7 12l3.5 3.5L17 9',
      attach:'M20.8 10.8 12 19.6a5.5 5.5 0 0 1-7.78-7.78l8.7-8.7a3.75 3.75 0 0 1 5.3 5.3l-8.7 8.7a2 2 0 0 1-2.83-2.83l7.9-7.9',
      table:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 10h18M3 15h18M10 4v16',
      highlight:'m9 11-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4',
      link:'M10 13a5 5 0 0 0 7.5.5L21 10a5 5 0 1 0-7-7l-2 2m2 6a5 5 0 0 0-7.5-.5L3 14a5 5 0 1 0 7 7l2-2',
      undo:'M9 14 3.5 8.5 9 3M4 8.5h10a6 6 0 1 1 0 12h-3',
      more:'M3 12h1M11.5 12h1M20 12h1',
      'hide-keyboard':'M5 3h14q2 0 2 2v8q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM7 7h.5M12 7h.5M17 7h.5M8 11h8M9 19l3 3 3-3'
    };
    const allowed = action => capabilities[action === 'internal-link' ? 'internalLink' : action] !== false;
    function addTool(action, label, group, glyph = '') {
      if (!allowed(action)) return;
      const b = tool(action, label, glyph, 'lon-' + action + ' lon-' + group);
      if (action === 'undo' || action === 'redo') {
        b.classList.add('lon-history');
        b.setAttribute('aria-keyshortcuts', action === 'undo' ? 'Meta+Z Control+Z' : 'Meta+Shift+Z Control+Shift+Z Control+Y');
        if (!compact) b.title = label + (action === 'undo' ? ' (⌘Z)' : ' (⇧⌘Z)');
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
      styleField.dataset.name = style.selectedOptions[0]?.textContent || '';
    }
    reflectStyle();
    divider();
    // Touch labels leave out key commands. A phone shows about seven controls
    // before scrolling, so the most common formatting comes first there.
    const keyed = (label, keys) => compact ? label : label + ' (' + keys + ')';
    if (compact) {
      addTool('bold','Bold','secondary','B');
      addTool('italic','Italic','secondary','I');
    }
    addTool('bullets','Bulleted list','primary');
    if (!compact) addTool('numbers','Numbered list','primary');
    addTool('checklist','Checklist','primary');
    addTool('attach',compact ? 'Insert file, photo, scan or drawing' : 'Attach file','primary');
    const undoButton = addTool('undo','Undo','primary');
    const redoButton = addTool('redo','Redo','primary');
    divider();
    if (compact) addTool('numbers','Numbered list','primary');
    else {
      addTool('bold','Bold (⌘B)','secondary','B');
      addTool('italic','Italic (⌘I)','secondary','I');
    }
    addTool('underline',keyed('Underline','⌘U'),'secondary','U');
    const highlightButton = addTool('highlight','Highlight color','secondary');
    const inkButton = addTool('ink','Text color','secondary','A');
    addTool('table','Insert table','secondary');
    addTool('link',keyed('Insert link','⌘K'),'secondary');
    const more = addTool('more','More formatting','secondary');
    const toolRow = compact ? plain('div', 'lon-tool-row') : tools;
    if (compact) {
      // Keep dismissal outside the scrolling region so its hit target never
      // covers a formatting tool, even while the row is moving.
      const hide = tool('hide-keyboard', 'Hide keyboard', '', 'lon-hide-keyboard');
      draw(hide, paths['hide-keyboard']);
      hide.hidden = true;
      for (const field of [title, visual]) {
        field.addEventListener('focus', () => { hide.hidden = false; });
        field.addEventListener('blur', () => { hide.hidden = true; });
      }
      hide.onpointerdown = event => event.preventDefault();
      hide.onclick = () => {
        closeDialog();
        if (root.contains(document.activeElement)) document.activeElement.blur();
      };
      toolRow.append(tools, hide);
    }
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
    codeLanguage.onpointerdown = remember;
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
    if (callbacks.compactToolbar) footer.append(codeLanguage, leaveCode, status);
    else footer.append(notebookSlot, codeLanguage, leaveCode, status, count, formatToggle, info);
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
    editBar.append(toolRow, footer);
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
      canEdit: () => editable && !guarded,
      insertHTML: insertRichHTML,
      toolbarButton: tools.querySelector('[data-writer-action="table"]'),
      changed: () => { remember(); updateBody(); reflect(); }
    });
    const attachmentInfo = callbacks.attachmentInfo || window.notesAPI?.attachmentInfo;
    const previewAttachment = callbacks.previewAttachment || window.notesAPI?.previewAttachment;
    const attachments = attachmentInfo && previewAttachment && window.LotsAttachments?.mount(visual, {
      getNote: () => note, canEdit: () => editable && !guarded, attachmentInfo, previewAttachment,
      downloadAttachment: callbacks.downloadAttachment || window.notesAPI?.downloadAttachment,
      setMode(chip, mode) {
        if (!editable || guarded || !visual.contains(chip)) return;
        if (mode === 'original') delete chip.dataset.lonAttachmentMode;
        else if (attachmentModes.has(mode)) chip.dataset.lonAttachmentMode = mode;
        else return;
        updateBody();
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
    function resetHistory() {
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
        clearMatches();
        ++rev;
        ++hydrationEpoch;
        tableEditor?.reset();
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
    function enable(value) {
      codeLanguage.hidden = leaveCode.hidden = true;
      editable = Boolean(value && !guarded && loaded && !reviewRequired);
      visual.contentEditable = editable ? 'true' : 'false';
      visual.setAttribute('aria-readonly', String(!editable));
      title.readOnly = guarded;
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
         (node.hasAttribute('data-lon-href') && (node.hasAttribute('data-lon-attachment-mode') ||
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
      if (isTaskDeletion(event) && deleteChecklistRow(event)) return;
      if (/^delete(Content|Word|SoftLine|HardLine)Backward$/.test(event.inputType) && listBackspace(event)) return;
      if ((isTaskDeletion(event) || event.inputType === 'insertText' && !window.getSelection().isCollapsed) && lineDelete(event)) return;
      if (editable && !changingChecklist && !isComposing && !event.isComposing &&
          event.inputType.startsWith('insert')) normalizeTaskCaret();
      if (!editable || !event.cancelable || isComposing || event.isComposing || changingChecklist ||
          event.inputType !== 'insertParagraph') return;
      // Some software keyboards send beforeinput without a corresponding keydown.
      if (sectionReturn(event) || continueBelowFile(event) || quoteReturn(event) || listReturn(event)) return;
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
        clearMatches();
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
    // A search may arrive before Markdown renders. Keep only the latest
    // query for the current note, including when a search is cleared.
    let pendingMatches = null, matchFrame = 0, searchLayer = null;
    function clearMatches() {
      pendingMatches = null;
      if (matchFrame) cancelAnimationFrame(matchFrame);
      matchFrame = 0;
      if (searchLayer && window.CSS?.highlights?.get('lots-search-matches') === searchLayer)
        CSS.highlights.delete('lots-search-matches');
      searchLayer = null;
    }
    function showMatches(words) {
      clearMatches();
      if (!note || !words?.length) return false;
      if (!loaded) {
        pendingMatches = words;
        return false;
      }
      const ranges = searchRanges(visual, words);
      if (!ranges.length) return false;
      if (window.CSS?.highlights && typeof Highlight === 'function') {
        searchLayer = new Highlight(...ranges);
        CSS.highlights.set('lots-search-matches', searchLayer);
      }
      const first = ranges[0];
      for (let group = first.startContainer.parentElement.closest('details'); group; group = group.parentElement.closest('details')) {
        if (!group.open) { revealed.add(group); group.open = true; }
      }
      const generation = rev;
      matchFrame = requestAnimationFrame(() => {
        matchFrame = 0;
        if (generation !== rev || !visual.contains(first.startContainer)) return;
        for (let table = first.startContainer.parentElement.closest('table'); table; table = table.parentElement.closest('table')) {
          if (table.scrollWidth <= table.clientWidth) continue;
          const box = table.getBoundingClientRect(), hit = first.getBoundingClientRect();
          if (hit.left < box.left || hit.width > box.width) table.scrollLeft += hit.left - box.left - 4;
          else if (hit.right > box.right) table.scrollLeft += hit.right - box.right + 4;
        }
        const rect = first.getBoundingClientRect(), pane = scroll.getBoundingClientRect();
        // Leave the title in view when the first match is already on screen.
        if (rect.top < pane.top || rect.bottom > pane.bottom - 20)
          scroll.scrollTop += rect.top - pane.top - pane.height / 3;
      });
      return true;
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
      clearMatches();
      syntax?.clear();
      themeObserver.disconnect();
      titleObserver.disconnect();
      appearance.removeEventListener('change',recolor);
      document.removeEventListener('selectionchange', selectionChanged);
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
      clearMatches();
      syntax?.clear();
      attachments?.clear();
      document.addEventListener('selectionchange', selectionChanged);
      const generation = ++rev;
      ++hydrationEpoch;
      closeDialog();
      tableEditor?.reset();
      savedRange = null;
      isComposing = false;
      note = value;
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
        if (pendingMatches) showMatches(pendingMatches);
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

    function insertLink(href, label = href) {
      const link = plain('a', '', label || href);
      link.dataset.lonHref = href;
      link.setAttribute('role', 'link');
      link.tabIndex = 0;
      link.title = href;
      insertFragment(link);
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
      // A table or section does not belong inside an empty heading or code block.
      const caret = window.getSelection().anchorNode;
      const empty = (caret?.nodeType === Node.ELEMENT_NODE ? caret : caret?.parentElement)?.closest('h1,h2,h3,h4,h5,h6,pre');
      if (empty && visual.contains(empty) && !empty.textContent.trim() && !empty.querySelector(':not(br,code,span)') &&
          container.querySelector('table,details,hr,ul,ol')) {
        const line = plain('p');
        line.append(plain('br'));
        empty.replaceWith(line);
        window.getSelection().collapse(line, 0);
      } else if (empty?.matches('pre') && visual.contains(empty) && container.querySelector('table,details,hr,ul,ol')) {
        // Nor in the middle of one: split the code around it.
        const range = window.getSelection().getRangeAt(0);
        if (empty.contains(range.endContainer)) {
          range.deleteContents();
          const tail = document.createRange(), line = plain('p');
          tail.setStart(range.startContainer, range.startOffset);
          tail.setEnd(empty, empty.childNodes.length);
          const rest = empty.cloneNode(false);
          rest.append(tail.extractContents());
          line.append(plain('br'));
          empty.after(line);
          if (rest.textContent.trim()) line.after(rest);
          if (!empty.textContent.trim()) empty.remove();
          window.getSelection().collapse(line, 0);
        }
      }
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
    function linkDialog() {
      remember();
      closeDialog();
      const selected = window.getSelection()?.toString() || '';
      const panel = plain('form', 'lon-link-dialog');
      dialog = panel;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', 'Insert link');
      const text = plain('input'), url = plain('input'), label = plain('label', '', 'Text'),
            address = plain('label', '', 'Link');
      text.value = selected;
      url.placeholder = 'https://';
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
      const add = plain('button', 'lon-add', 'Insert');
      add.type = 'submit';
      panel.append(label, address, error, cancel, add);
      panel.onsubmit = e => {
        e.preventDefault();
        const href = safeTarget(url.value.trim());
        if (!href) {
          error.textContent = 'Enter a web address or email link.';
          url.focus();
          return;
        }
        closeDialog();
        insertLink(href, text.value);
      };
      editBar.prepend(panel);
      placeDialog(panel, 'link');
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
    function sectionReturn(event) {
      if (!editable || isComposing || event.isComposing || event.defaultPrevented ||
          event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const selection = window.getSelection();
      if (!selection?.isCollapsed) return false;
      const section = currentSection();
      const heading = section?.querySelector(':scope > summary');
      let content = heading?.nextElementSibling;
      if (!heading?.contains(selection.anchorNode)) return false;
      event.preventDefault();
      if (!content) {
        markBody();
        content = plain('div');
        content.append(plain('br'));
        section.append(content);
        updateBody();
      }
      if (!section.open) {
        section.open = true;
        updateBody();
      }
      if (content.matches('div')) focusLineStart(content);
      else { selection.collapse(...lineEdge(edgeLine(content, false), false)); remember(); }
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
    function paint(kind, value) {
      restoreSelection();
      // The native editor removes a matching foreground override. Passing
      // CSS "inherit" directly to foreColor can create transparent text.
      const color = value === 'inherit' ? getComputedStyle(visual).color : value;
      markBody();
      document.execCommand(kind === 'ink' ? 'foreColor' : 'hiliteColor', false, color);
      remember();
      updateBody();
      reflect();
    }
    // What the phone's selection menu can format, or null without selected text.
    function selectedFormat() {
      const selection = window.getSelection();
      if (!note || !editable || guarded || !selection?.rangeCount || selection.isCollapsed ||
          !visual.contains(selection.anchorNode) || !visual.contains(selection.focusNode) ||
          !selection.toString().trim()) return null;
      return Object.fromEntries(['bold','italic','underline','strikeThrough'].map(name =>
        [name === 'strikeThrough' ? 'strike' : name, document.queryCommandState(name)]));
    }
    function formatSelection(action, value) {
      if (!selectedFormat()) return;
      remember();
      if (['bold','italic','underline','strike'].includes(action)) command(action);
      else if (palettes[action]?.some(([,color]) => color === value)) paint(action, value);
    }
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
        commands.push(['strike', 'Strikethrough']);
        // Every touch control stays in the scrolling bar, so don't list Table twice.
        if (!compact) commands.push(['table', tools.querySelector('[data-writer-action="table"]').title]);
        commands.push(['divider', 'Divider'],
          ['section', 'Collapsible section'], ['formula', keyed('TeX formula','⇧⌘M')], ['code', 'Code block'],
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
            paint(kind, value);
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
      if (action === 'link') {
        linkDialog();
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
      if (action === 'section') {
        insertSection();
        return;
      }
      if (action === 'divider') {
        const f = document.createDocumentFragment(), after = plain('p');
        after.append(plain('br'));
        f.append(plain('hr'), after);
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
        let done;
        editTogether(() => { done = toggleList(action); });
        if (done) {
          remember();
          updateBody();
          reflect();
          return;
        }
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
      if (action === 'bullets' || action === 'numbers') editTogether(() => toggleList(action));
      else if (action === 'code') editTogether(() => applyStyle('pre'));
      else document.execCommand(chosen[0], false, chosen[1] || null);
      remember();
      updateBody();
      reflect();
    }
    // Run a command that rebuilds the caret's line, and keep the caret in it.
    // Chromium leaves the caret at the start of a new list item, which is a line
    // or more above when the text wraps, or outside the list in an empty note.
    // Below a code block that ends in a blank line, WebKit moves it into the code.
    function formatLine(command, value = null) {
      const selection = window.getSelection();
      const start = selection?.isCollapsed ? selection.anchorNode : null;
      if (!start || !visual.contains(start)) {
        document.execCommand(command, false, value);
        tidyBlocks();
        return;
      }
      const itemAt = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('li');
      const textBefore = (node, offset) => {
        const range = document.createRange();
        range.setStart(visual, 0);
        range.setEnd(node, offset);
        return range.toString().length;
      };
      const position = textBefore(start, selection.anchorOffset), listed = itemAt(start);
      const startCell = cellAt(start);
      const existing = new Set(visual.querySelectorAll('li'));
      const blocks = visual.childNodes.length;
      const index = [...visual.childNodes].findIndex(block => block.contains(start));
      document.execCommand(command, false, value);

      tidyBlocks();
      const anchor = selection.anchorNode;
      if (!anchor || !visual.contains(anchor)) return;
      // Both browsers lose a character when the line is a table cell.
      let line = itemAt(anchor) || startCell;
      if (!line && !listed) {
        const added = [...visual.querySelectorAll('li')].filter(li => !existing.has(li));
        line = added.filter(li => textBefore(li, 0) <= position).pop() || added[0];
      }
      const block = visual.childNodes[index];
      if (!line && block?.nodeType === Node.ELEMENT_NODE && visual.childNodes.length === blocks &&
          !block.contains(anchor)) line = block;
      if (!line || !visual.contains(line)) return;
      let left = Math.max(0, position - textBefore(line, 0));
      const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode;
        if (left <= text.length) { selection.collapse(text, left); return; }
        left -= text.length;
      }
      if (!line.contains(anchor)) selection.collapse(line.querySelector('li') || line, 0);
    }
    // Moving nodes drops the selection from them, so put it back afterwards.
    function keepSelection(edit) {
      const selection = window.getSelection();
      const {anchorNode, anchorOffset, focusNode, focusOffset} = selection;
      edit();
      if (anchorNode && visual.contains(anchorNode) && visual.contains(focusNode))
        selection.setBaseAndExtent(anchorNode, Math.min(anchorOffset, anchorNode.length ?? anchorNode.childNodes.length),
          focusNode, Math.min(focusOffset, focusNode.length ?? focusNode.childNodes.length));
    }
    const cellAt = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('td,th');
    const hasContent = node => !!node.textContent.trim() ||
        !!node.querySelector('br,hr,table,input,img,ul,ol,[data-lon-image],[data-lon-href],[data-lon-resource],[data-lon-formula]');
    // Move a child out of its parent, splitting the parent around it.
    function splitOut(child) {
      const parent = child.parentElement, rest = parent.cloneNode(false);
      while (child.nextSibling) rest.append(child.nextSibling);
      parent.after(child);
      if (hasContent(rest)) child.after(rest);
      if (!hasContent(parent)) parent.remove();
    }
    // Native commands can leave a list or heading inside a paragraph. HTML does
    // not allow that, so the note would reopen with extra empty paragraphs.
    function tidyBlocks() {
      const misplaced = () => visual.querySelector('p > :is(ul,ol,h1,h2,h3,h4,h5,h6,blockquote,pre,table,hr,p,div)');
      if (!misplaced()) return;
      keepSelection(() => {
        for (let child = misplaced(), limit = 500; child && limit--; child = misplaced()) splitOut(child);
      });
    }
    // Markdown checklists have checkboxes but not the class.
    const isChecklist = list => list.classList.contains('joplin-checklist') ||
        [...list.children].some(row => checklistBox(row));
    // WebKit starts a DIV after a heading or list, with different spacing.
    function paragraphsFromDivs(known) {
      if (changingChecklist || changingCode) return;
      const divs = [...visual.querySelectorAll('div:not([class]):not([style]):not([id]):not([data-lon-anchor]):not([dir]):not([lang])')].filter(div =>
        (div.parentNode === visual || div.parentNode.matches('blockquote')) && !div.closest('[data-lon-attachment-ui]') &&
        ![...div.children].some(isBlock) && !Object.keys(div.dataset).length &&
        // Imported notes can use a DIV for every line. Leave those alone.
        (known ? !known.has(div) : div.contains(window.getSelection().anchorNode) && !div.previousElementSibling?.matches('div')));
      if (divs.length) keepSelection(() => {
        const selection = window.getSelection(), at = divs.find(div => div === selection.anchorNode), offset = selection.anchorOffset;
        for (const div of divs) {
          const p = plain('p');
          p.append(...div.childNodes);
          div.replaceWith(p);
          if (div === at) selection.collapse(p, offset);
        }
      });
    }
    function editTogether(edit) {
      const nested = changingChecklist;
      changingChecklist = true;
      try { edit(); } finally { changingChecklist = nested; }
    }
    // Change list items between bullets, numbers, checkboxes and plain lines.
    // Browsers treat the checkbox as text and can pull it out of the list.
    function convertItems(items, kind) {
      const selection = window.getSelection(), moved = new Map();
      const locate = (node, offset) => {
        const item = items.filter(li => li.contains(node)).at(-1);
        if (!item) return () => [node, offset];
        const range = document.createRange();
        range.setStart(item, 0);
        range.setEnd(node, offset);
        const lead = checklistBox(item) ? /^\s*/.exec(item.textContent)[0].length : 0;
        let left = Math.max(0, range.toString().length - lead);
        return () => {
          const target = moved.get(item) || item;
          const texts = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
          while (texts.nextNode()) {
            if (left <= texts.currentNode.length) return [texts.currentNode, left];
            left -= texts.currentNode.length;
          }
          return [target, checklistBox(target) ? 1 : 0];
        };
      };
      const anchor = locate(selection.anchorNode, selection.anchorOffset);
      const focus = locate(selection.focusNode, selection.focusOffset);
      const same = list => list?.matches?.(kind === 'numbers' ? 'ol' : 'ul') &&
          isChecklist(list) === (kind === 'checklist');
      const beside = (node, way) => {
        do node = node[way]; while (node?.nodeType === Node.TEXT_NODE && !node.data.trim());
        return node;
      };
      for (const item of items) {
        const list = item.parentElement;
        if (!list?.matches('ul,ol')) continue;
        const box = checklistBox(item);
        if (box) {
          const first = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
          while (first.nextNode() && !first.currentNode.data.trim()) first.currentNode.data = '';
          if (first.currentNode.nodeType === Node.TEXT_NODE)
            first.currentNode.data = first.currentNode.data.replace(/^\s+/, '');
          if (kind !== 'checklist') box.remove();
        }
        item.classList.remove('lon-task-row', 'checked');
        const rest = list.cloneNode(false);
        while (item.nextSibling) rest.append(item.nextSibling);
        item.remove();
        if (rest.children.length) list.after(rest);
        let result;
        if (kind) {
          const previous = list.children.length ? null : beside(list, 'previousSibling');
          result = same(previous) ? previous : plain(kind === 'numbers' ? 'ol' : 'ul',
            kind === 'checklist' ? 'joplin-checklist' : '');
          if (result !== previous) list.after(result);
          result.append(item);
          if (kind === 'checklist') {
            const marker = box || newChecklistBox();
            if (!box) item.prepend(marker);
            prepareTaskRow(item, marker);
          } else if (!hasContent(item)) item.append(plain('br'));
          const next = beside(result, 'nextSibling');
          if (same(next)) { result.append(...next.childNodes); next.remove(); }
        } else {
          result = plain('p');
          const blocks = [];
          for (const child of [...item.childNodes]) {
            if (blocks.length || child.matches?.('ul,ol,table,hr,pre,blockquote,details,h1,h2,h3,h4,h5,h6')) blocks.push(child);
            else if (child.matches?.('p,div')) result.append(...child.childNodes);
            else result.append(child);
          }
          if (!hasContent(result)) result.append(plain('br'));
          list.after(result, ...blocks);
          moved.set(item, result);
        }
        if (!list.children.length) list.remove();
      }
      selection.setBaseAndExtent(...anchor(), ...focus());
    }
    function leaveCodeBlock(pre) {
      let line = pre.nextElementSibling;
      if (!line?.matches('p,div') || line.textContent || line.querySelector(':not(br)')) {
        line = plain('p');
        line.append(plain('br'));
        pre.after(line);
      }
      if (!pre.textContent.trim()) pre.remove();
      window.getSelection().collapse(line, 0);
    }
    // Returns false for an ordinary selection that becomes a new checklist.
    function toggleList(kind) {
      const selection = window.getSelection();
      if (!selection.rangeCount || !visual.contains(selection.getRangeAt(0).commonAncestorContainer)) return true;
      const pre = codeBlockAt(selection.getRangeAt(0).startContainer);
      if (pre) leaveCodeBlock(pre);
      const range = selection.getRangeAt(0), item = listItemAt(range.startContainer);
      const inside = item && visual.contains(item) ? item : null;
      const rows = range.collapsed ? (inside && checklistBox(inside) ? [inside] : []) :
        [...visual.querySelectorAll('li.lon-task-row')].filter(row => {
          const box = checklistBox(row);
          return row === inside || row === listItemAt(range.endContainer) ||
              box && range.isPointInRange(box.parentNode, [...box.parentNode.childNodes].indexOf(box));
        });
      if (rows.length) {
        convertItems(rows, kind === 'checklist' ? null : kind);
        return true;
      }
      if (kind === 'checklist') {
        if (!range.collapsed) return false;
        if (inside) { convertItems([inside], kind); return true; }
      }
      // Turning a list off gives ordinary paragraphs, and switching its kind
      // keeps each item. Browsers leave loose text or a list inside a span.
      const last = listItemAt(range.endContainer);
      if (inside && last && visual.contains(last)) {
        const tag = kind === 'numbers' ? 'OL' : 'UL';
        const chosen = range.collapsed || last === inside ? [inside] :
          [...visual.querySelectorAll('li')].filter(li => range.intersectsNode(li) &&
            (li === inside || !li.contains(inside)));
        const listed = new Set(chosen);
        const outside = !range.collapsed && [...visual.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,pre')].some(block =>
          range.intersectsNode(block) && !listItemAt(block) && !block.querySelector('li'));
        if (!outside && listed.size) {
          convertItems(chosen, chosen.every(li => li.parentElement.tagName === tag) ? null : kind);
          return true;
        }
      }
      const existing = new Set(visual.querySelectorAll('li'));
      // A heading would keep its large text as inline styles in the list.
      if (!inside && [...visual.querySelectorAll('h1,h2,h3,h4,h5,h6')].some(h => range.intersectsNode(h)))
        formatLine('formatBlock', 'p');
      formatLine(kind === 'numbers' ? 'insertOrderedList' : 'insertUnorderedList');
      const added = [...visual.querySelectorAll('li')].filter(li => !existing.has(li));
      for (const li of added)
        if (li.lastChild?.nodeName === 'BR' && li.lastChild.previousSibling && li.textContent.trim()) li.lastChild.remove();
      // Beside a checklist, the browser adds the line to it. It would gain a
      // checkbox the next time the note opens.
      if (kind === 'checklist') convertItems(added, kind);
      else {
        const joined = added.filter(li => isChecklist(li.parentElement) && !checklistBox(li));
        if (joined.length) convertItems(joined, kind);
      }
      return true;
    }
    // The line of a quote that holds a node, wrapping loose text in a paragraph.
    function quoteLine(quote, node) {
      while (node !== quote && node.parentNode !== quote) node = node.parentNode;
      if (node === quote) node = quote.childNodes[Math.min(window.getSelection().anchorOffset, quote.childNodes.length - 1)];
      if (!node) return null;
      const block = child => child?.matches?.('p,div,h1,h2,h3,h4,h5,h6,ul,ol,pre,table,blockquote,details,hr');
      if (block(node)) return node;
      const line = plain('p'), run = [node];
      if (node.nodeName !== 'BR') {
        while (run[0].previousSibling && !block(run[0].previousSibling) && run[0].previousSibling.nodeName !== 'BR')
          run.unshift(run[0].previousSibling);
        while (run.at(-1).nextSibling && !block(run.at(-1).nextSibling) && run.at(-1).nodeName !== 'BR')
          run.push(run.at(-1).nextSibling);
      }
      node.before(line);
      run[0].before(line);
      line.append(...run);
      return line;
    }
    function leaveQuote(quote) {
      let loose = null;
      keepSelection(() => {
        const {anchorNode, focusNode} = window.getSelection();
        const lines = [quoteLine(quote, anchorNode)];
        const other = quote.contains(focusNode) ? quoteLine(quote, focusNode) : null;
        if (other && other !== lines[0]) {
          const all = [...quote.childNodes], a = all.indexOf(lines[0]), b = all.indexOf(other);
          lines.splice(0, 1, ...all.slice(Math.min(a, b), Math.max(a, b) + 1));
        }
        for (const line of lines.filter(Boolean)) splitOut(line);
        // A caret beside loose text belongs to the quote that is now gone.
        loose = (anchorNode === quote) && lines.find(Boolean);
      });
      if (loose) window.getSelection().collapse(...lineEdge(edgeLine(loose, false), false));
    }
    function quoteAt(node) {
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const quote = element?.closest('blockquote');
      return quote && visual.contains(quote) ? quote : null;
    }
    // Return on an empty line of a quote continues below it, as in a list.
    function quoteReturn(event) {
      if (!editable || isComposing || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const selection = window.getSelection(), quote = quoteAt(selection?.anchorNode);
      if (!quote || !selection.isCollapsed || listItemAt(selection.anchorNode)?.closest('blockquote') === quote ||
          codeBlockAt(selection.anchorNode) || quote.contains(cellAt(selection.anchorNode))) return false;
      let node = selection.anchorNode;
      if (node === quote) node = quote.childNodes[selection.anchorOffset] || quote.lastChild;
      while (node && node.parentNode !== quote) node = node.parentNode;
      const loose = node?.nodeName === 'BR' && (!node.previousSibling || node.previousSibling.nodeName === 'BR');
      if (!node || !loose && (!node.matches?.('p,div') || node.textContent.trim() || node.querySelector(':not(br)'))) return false;
      event.preventDefault();
      markBody();
      editTogether(() => leaveQuote(quote));
      remember();
      updateBody();
      reflect();
      return true;
    }
    // Code that becomes ordinary text loses its code font and keeps its lines.
    function releaseCode(block) {
      const selection = window.getSelection();
      keepSelection(() => {
        for (const code of block.querySelectorAll('code')) code.replaceWith(...code.childNodes);
      });
      const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), nodes = [];
      let last = null;
      while (texts.nextNode()) {
        last = texts.currentNode;
        if (last.data.includes('\n')) nodes.push(last);
      }
      for (const text of nodes) {
        const at = selection.anchorNode === text ? selection.anchorOffset : -1;
        const lines = (text === last ? text.data.replace(/\n+$/, '') : text.data).split('\n');
        const parts = [];
        let seen = 0, caret = null;
        for (const [i, value] of lines.entries()) {
          if (i) parts.push(plain('br'));
          const node = document.createTextNode(value);
          parts.push(node);
          if (at >= seen) caret = [node, Math.min(at - seen, value.length)];
          seen += value.length + 1;
        }
        text.replaceWith(...parts);
        if (at >= 0 && caret) selection.collapse(...caret);
      }
    }
    // Style the text inside a list item. Browsers wrap the whole list instead,
    // which splits it and puts a list inside a heading or code block.
    function styleItem(item, node, value) {
      keepSelection(() => {
        let child = node === item ? item.childNodes[window.getSelection().anchorOffset] || item.lastChild : node;
        while (child && child.parentNode !== item) child = child.parentNode;
        const styled = /^(P|DIV|H[1-6]|PRE|BLOCKQUOTE)$/, apart = /^(UL|OL|TABLE|HR|DETAILS)$/;
        const isBlock = n => styled.test(n.nodeName) || apart.test(n.nodeName);
        const block = value === 'p' ? null : plain(value);
        if (child && styled.test(child.nodeName)) {
          const contents = [...child.childNodes];
          if (block) { child.before(block); block.append(...contents); } else child.before(...contents);
          child.remove();
        } else if (block && child && !apart.test(child.nodeName)) {
          const run = [child];
          while (run[0].previousSibling && !isBlock(run[0].previousSibling)) run.unshift(run[0].previousSibling);
          while (run.at(-1).nextSibling && !isBlock(run.at(-1).nextSibling)) run.push(run.at(-1).nextSibling);
          run[0].before(block);
          block.append(...run);
        }
      });
      const selection = window.getSelection();
      if (!item.contains(selection.anchorNode)) selection.collapse(item, 0);
      else if (selection.anchorNode === item && item.firstElementChild && selection.isCollapsed)
        selection.collapse(item.firstElementChild.nodeName === 'BR' ? item : item.firstElementChild, 0);
    }
    function applyStyle(value) {
      const selection = window.getSelection(), node = selection?.anchorNode;
      if (!node || !visual.contains(node)) return;
      const range = selection.getRangeAt(0), item = listItemAt(node);
      if (item && checklistBox(item) || [...visual.querySelectorAll('li.lon-task-row')].some(row =>
          !range.collapsed && range.intersectsNode(row))) {
        status.textContent = 'Checklist items use body text.';
        return;
      }
      if (item && visual.contains(item) && listItemAt(range.endContainer) === item) {
        styleItem(item, node, value);
        return;
      }
      const quote = quoteAt(node), pre = codeBlockAt(node);
      if (quote && !pre && !item && ['p', 'blockquote'].includes(value)) {
        if (value === 'p') {
          const line = quote.contains(selection.focusNode) && quoteLine(quote, node);
          if (line) leaveQuote(quote);
          if (line?.matches('p,div')) return;
        } else return;
      }
      if (pre && pre.contains(selection.focusNode)) {
        // The browser would restyle one line and leave it inside the code.
        if (value === 'pre') return;
        const block = plain(value);
        keepSelection(() => { block.append(...pre.childNodes); pre.replaceWith(block); });
        releaseCode(block);
        return;
      }
      formatLine('formatBlock', value);
    }
    function selectionChanged() {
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
      const pre = codeBlockAt(savedRange?.startContainer);
      leaveCode.hidden = !pre || codeBlockAt(savedRange.endContainer) !== pre;
      codeLanguage.hidden = !syntax || leaveCode.hidden;
      if (!codeLanguage.hidden) {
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
        editTogether(() => applyStyle(style.value));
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
      if (event.inputType === 'insertParagraph') paragraphsFromDivs();
      updateBody(event);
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
      if (editable && !e.metaKey && !e.ctrlKey && !target.dataset.lonImage)
        return;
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
        if ((e.detail === 0 && e.clientX === 0) || (offset >= 0 && offset < parseFloat(css.paddingInlineStart))) {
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
      // The tick stays with its text when Return is pressed before it.
      const ticked = box.checked && emptyChecklistRow(row) && !emptyChecklistRow(next);
      if (ticked) { box.checked = false; box.removeAttribute('checked'); prepareTaskRow(row, box); }
      fresh.checked = ticked;
      fresh.toggleAttribute('checked', ticked);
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
    // Backspace at the start of a list item removes its bullet, number or
    // checkbox, or moves a sub-item out one level. The browser would join the
    // line to the one above instead.
    function listBackspace(event) {
      if (!editable || changingChecklist || changingCode || isComposing || event.isComposing || event.defaultPrevented ||
          !event.cancelable || event.target !== visual) return false;
      const selection = window.getSelection();
      if (!selection?.rangeCount || !selection.isCollapsed) return false;
      const item = listItemAt(selection.anchorNode), list = item?.parentElement;
      if (!item || !visual.contains(item) || !list?.matches('ul,ol') || cellAt(selection.anchorNode) && item.contains(cellAt(selection.anchorNode)))
        return false;
      const before = document.createRange();
      before.setStart(item, 0);
      before.setEnd(selection.anchorNode, selection.anchorOffset);
      const content = before.cloneContents();
      content.querySelector('input.lon-task-marker')?.remove();
      if (/[^ \t\r\n\u200b\ufeff]/.test(content.textContent) ||
          content.querySelector('br,hr,table,input,img,ul,ol,[data-lon-image],[data-lon-href],[data-lon-resource],[data-lon-formula]')) return false;
      return outdent(event, item);
    }
    function outdent(event, item) {
      markBody();
      editTogether(() => {
        const list = item.parentElement, outer = list.parentElement;
        if (!outer.matches('li,ul,ol')) { convertItems([item], null); return; }
        keepSelection(() => {
          const rest = list.cloneNode(false);
          while (item.nextSibling) rest.append(item.nextSibling);
          (outer.matches('li') ? outer : list).after(item);
          if (rest.children.length) item.append(rest);
          // Anything after the sub-list stays below the moved line.
          if (outer.matches('li')) while (list.nextSibling) item.append(list.nextSibling);
          if (!list.children.length) list.remove();
        });
      });
      return finishEdit(event);
    }
    function plainItem(event) {
      if (!editable || changingChecklist || changingCode || isComposing || event.isComposing || event.defaultPrevented ||
          !event.cancelable || event.target !== visual || event.altKey || event.ctrlKey || event.metaKey) return null;
      const selection = window.getSelection();
      const item = selection?.rangeCount && listItemAt(selection.anchorNode);
      if (!item || !visual.contains(item) || !item.parentElement?.matches('ul,ol')) return null;
      const cell = cellAt(selection.anchorNode);
      return cell && item.contains(cell) ? null : item;
    }
    // Return on an empty item ends the list, or moves a sub-item out.
    function listReturn(event) {
      const item = !event.shiftKey && window.getSelection()?.isCollapsed && plainItem(event);
      if (!item || checklistBox(item)) return false;
      if (emptyChecklistRow(item) && item.querySelectorAll('br').length < 2) return outdent(event, item);
      // WebKit only splits the paragraph inside an imported list item.
      const selection = window.getSelection(), at = selection.anchorNode;
      const text = (at.nodeType === Node.ELEMENT_NODE ? at : at.parentElement).closest(BLOCKS);
      if (text?.parentNode !== item || !text.matches('p,div')) return false;
      markBody();
      editTogether(() => {
        const tail = document.createRange(), next = plain('li');
        tail.setStart(at, selection.anchorOffset);
        tail.setEnd(item, item.childNodes.length);
        next.append(tail.extractContents());
        if (!hasContent(text)) text.replaceChildren(plain('br'));
        const first = next.querySelector('p,div') || next;
        if (!hasContent(first)) first.replaceChildren(plain('br'));
        item.after(next);
        selection.collapse(...lineEdge(edgeLine(first, false), false));
      });
      return finishEdit(event);
    }
    // Tab makes an item a sub-item of the one above. Shift-Tab moves it out.
    function listTab(event) {
      const item = plainItem(event);
      if (!item || listItemAt(window.getSelection().focusNode) !== item) return false;
      const list = item.parentElement, above = item.previousElementSibling;
      if (event.shiftKey) {
        if (list.parentElement.matches('li,ul,ol')) return outdent(event, item);
      } else if (above?.matches('li')) {
        markBody();
        editTogether(() => keepSelection(() => {
          let inner = above.lastElementChild;
          if (!inner?.matches('ul,ol') || inner.tagName !== list.tagName) {
            inner = list.cloneNode(false);
            inner.removeAttribute('start');
            above.append(inner);
          }
          inner.append(item);
        }));
        return finishEdit(event);
      }
      event.preventDefault();
      return true;
    }

    // Joining lines natively copies their computed size, font and colour into
    // the note, and can pull a checkbox, table cell or section title apart.
    const BLOCKS = 'p,div,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,table,thead,tbody,tfoot,tr,td,th,hr,details,summary';
    const ATOMS = 'img,hr,table,input:not(.lon-task-marker),[data-lon-image],[data-lon-resource],[data-lon-formula],[data-lon-attachment-ui],[contenteditable=false]:not(.lon-task-marker)';
    const isBlock = node => node?.nodeType === Node.ELEMENT_NODE && node.matches(BLOCKS);
    const isMarker = node => node?.nodeType === Node.ELEMENT_NODE && node.matches('input.lon-task-marker');
    const inCode = node => !!(node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('pre');
    const visibleText = (text, code) => text.replace(code ? /[\u200b\ufeff]/g : /[\u200b\ufeff \t\r\n]/g, '');
    const isBlank = node => node.nodeType === Node.COMMENT_NODE ||
        node.nodeType === Node.TEXT_NODE && !visibleText(node.data, inCode(node));
    const isAtom = node => node.nodeType === Node.ELEMENT_NODE && (node.matches(ATOMS) || !!node.querySelector(ATOMS));
    // A line is the run of text and inline elements between two blocks.
    function lineAround(node) {
      const host = node.parentNode, nodes = [node];
      while (nodes[0].previousSibling && !isBlock(nodes[0].previousSibling)) nodes.unshift(nodes[0].previousSibling);
      while (nodes.at(-1).nextSibling && !isBlock(nodes.at(-1).nextSibling)) nodes.push(nodes.at(-1).nextSibling);
      return {host, nodes, next:nodes.at(-1).nextSibling};
    }
    function edgeLine(block, last) {
      if (block.matches('table,hr')) return {atom:block};
      if (block.matches('details')) block.open = true;
      const children = [...block.childNodes].filter(node => !isBlank(node));
      const edge = last ? children.at(-1) : children[0];
      if (!edge) return {host:block, nodes:[...block.childNodes], next:null};
      return isBlock(edge) ? edgeLine(edge, last) : lineAround(edge);
    }
    function lineAt(node, offset, end = false) {
      let host = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      host = host.closest(BLOCKS);
      if (!host || !visual.contains(host)) host = visual;
      let child = node;
      if (node === host) {
        const before = host.childNodes[offset - 1], after = host.childNodes[offset];
        child = end || !after || isBlock(after) && before && !isBlock(before) ? before || after : after;
      } else while (child.parentNode !== host) child = child.parentNode;
      if (!child) return {host, nodes:[], next:null};
      return isBlock(child) ? edgeLine(child, end) : lineAround(child);
    }
    function neighborLine(line, back) {
      const way = back ? 'previousSibling' : 'nextSibling';
      let parent = line.host, node = (back ? line.nodes[0] : line.nodes.at(-1))?.[way];
      for (;;) {
        while (node && isBlank(node)) node = node[way];
        if (node) return isBlock(node) ? edgeLine(node, back) : lineAround(node);
        if (parent === visual || parent.matches('td,th')) return null;
        node = parent[way];
        parent = parent.parentNode;
      }
    }
    const lineIsEmpty = line => line.nodes.every(node => isMarker(node) || isBlank(node) ||
        !isAtom(node) && !visibleText(node.textContent, inCode(node)) && !node.textContent.includes('\u00a0')) &&
        line.nodes.reduce((n, node) => n + (node.nodeName === 'BR' ? 1 : node.querySelectorAll?.('br').length || 0), 0) < 2;
    function lineEdge(line, end) {
      if (line.atom) {
        const cells = line.atom.querySelectorAll('td,th');
        return cells.length ? lineEdge(edgeLine(end ? cells[cells.length - 1] : cells[0], end), end) :
          [line.atom.parentNode, [...line.atom.parentNode.childNodes].indexOf(line.atom) + (end ? 1 : 0)];
      }
      const nodes = line.nodes.filter(node => !isMarker(node));
      let node = end ? nodes.at(-1) : nodes.find(n => !isBlank(n)) || nodes[0];
      if (!node) return [line.host, line.nodes.length ? [...line.host.childNodes].indexOf(line.nodes.at(-1)) + 1 : 0];
      while (node.nodeType === Node.ELEMENT_NODE && !isAtom(node) && node.childNodes.length) node = end ? node.lastChild : node.firstChild;
      if (node.nodeType === Node.TEXT_NODE)
        return [node, end ? node.length : inCode(node) ? 0 : /^[ \t\r\n]*/.exec(node.data)[0].length];
      const index = [...node.parentNode.childNodes].indexOf(node);
      return [node.parentNode, index + (end && node.nodeName !== 'BR' ? 1 : 0)];
    }
    function sameKind(a, b) {
      return a?.matches?.('ul,ol') && b?.matches?.('ul,ol') && a.tagName === b.tagName && isChecklist(a) === isChecklist(b);
    }
    // Remove a block whose line has moved, and any container that leaves empty.
    function dropBlock(host, into) {
      if (host === visual) return;
      const rest = [...host.childNodes].filter(node => !isBlank(node) && !isMarker(node));
      if (rest.length) {
        if (!host.matches('li')) return;
        const target = into?.closest('li');
        if (target && target !== host && target.parentNode === host.parentNode) target.append(...rest);
        else if (rest.every(node => node.matches?.('ul,ol'))) host.before(...rest.flatMap(list => [...list.children]));
        else return;
      }
      if (host.matches('td,th,details > summary + div')) { host.replaceChildren(plain('br')); return; }
      const parent = host.parentNode, before = host.previousElementSibling, after = host.nextElementSibling;
      host.remove();
      if (parent.matches('details') && parent.lastElementChild?.matches('summary')) {
        const body = plain('div');
        body.append(plain('br'));
        parent.append(body);
      }
      if (sameKind(before, after)) { before.append(...after.childNodes); after.remove(); }
      if (parent !== visual && ![...parent.childNodes].some(node => !isBlank(node))) dropBlock(parent, into);
    }
    // Turn a section back into ordinary lines, keeping its contents.
    function unwrapSection(details) {
      const title = details.querySelector(':scope > summary'), moved = [];
      for (const child of [...details.childNodes]) {
        if (child === title) {
          const line = plain('p');
          line.append(...title.childNodes);
          if (!hasContent(line)) line.append(plain('br'));
          moved.push(line);
        } else if (child.matches?.('div') && child.previousElementSibling === title) {
          if ([...child.childNodes].some(isBlock)) moved.push(...child.childNodes);
          else if (hasContent(child) && child.textContent.trim()) {
            const line = plain('p');
            line.append(...child.childNodes);
            moved.push(line);
          }
        } else moved.push(child);
      }
      details.replaceWith(...moved);
      return moved[0];
    }
    const EMPTY_INLINE = 'a,mark,span,strong,em,b,i,u,s,del,ins,small,sub,sup,font,code';
    const emptied = node => !node.textContent && !node.querySelector('br') && !isAtom(node) && !node.matches('pre > code');
    // Leave a caret on a line that stays visible, outside emptied formatting.
    function settleCaret(node, offset) {
      const code = inCode(node);
      while (node !== visual && (node.nodeType === Node.TEXT_NODE ? !node.length : node.matches(EMPTY_INLINE) && emptied(node))) {
        const parent = node.parentNode;
        offset = [...parent.childNodes].indexOf(node);
        node.remove();
        node = parent;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        // Prefer the text beside the caret to a position between elements.
        const left = node.childNodes[offset - 1], right = node.childNodes[offset];
        if (left?.nodeType === Node.TEXT_NODE && left.length) { node = left; offset = left.length; }
        else if (right?.nodeType === Node.TEXT_NODE && right.length) { node = right; offset = 0; }
      }
      // An emptied label above a sub-list is a line of its own.
      const label = isBlock(node) && isBlock(node.childNodes[offset]) && [...node.childNodes].slice(0, offset).every(n => isBlank(n) || isMarker(n)) &&
          node.matches('li');
      const line = label ? {host:node, nodes:[...node.childNodes].slice(0, offset), next:node.childNodes[offset]} : lineAt(node, offset);
      if (line.atom) { window.getSelection().collapse(node, offset); return; }
      for (const item of line.nodes) {
        if (item.nodeType !== Node.ELEMENT_NODE) continue;
        for (const el of [...item.querySelectorAll(EMPTY_INLINE), item])
          if (el.matches(EMPTY_INLINE) && emptied(el) && !el.contains(node)) {
            if (el.parentNode === node && [...node.childNodes].indexOf(el) < offset) --offset;
            el.remove();
          }
      }
      const host = line.host, at = document.createRange();
      at.setStart(node, offset);
      const stop = line.next && line.next.parentNode === host ? line.next : null;
      const left = document.createRange(), right = document.createRange();
      left.selectNodeContents(host);
      left.setEnd(node, offset);
      right.selectNodeContents(host);
      if (stop) right.setEndBefore(stop);
      right.setStart(node, offset);
      const before = left.cloneContents(), after = right.cloneContents();
      if (!after.textContent && !after.querySelector('br,' + ATOMS)) {
        const tail = before.lastChild;
        if (!visibleText(before.textContent, code) && !before.querySelector(ATOMS) || tail?.nodeName === 'BR' || code && /\n$/.test(before.textContent)) {
          // An empty line needs something to hold it open.
          const br = plain('br');
          if (node.nodeType === Node.TEXT_NODE) node.after(br);
          else node.insertBefore(br, node.childNodes[offset] || null);
        }
      }
      const beside = right.startContainer === node && node.nodeType === Node.TEXT_NODE && offset < node.length ? node : node.nextSibling;
      if (!code && beside?.nodeType === Node.TEXT_NODE && /[ \u00a0]$/.test(before.textContent)) {
        const at = beside === node ? offset : 0;
        if (beside.data[at] === ' ') beside.replaceData(at, 1, '\u00a0');
      }
      if (!code && node.nodeType === Node.TEXT_NODE && node.data[offset - 1] === ' ' &&
          (!after.textContent || after.firstChild?.nodeName === 'BR' || /^[ \n]/.test(after.textContent)))
        node.replaceData(offset - 1, 1, '\u00a0');
      // Browsers restyle a line made of several text nodes when it is split.
      if (node.nodeType === Node.TEXT_NODE) {
        while (node.nextSibling?.nodeType === Node.TEXT_NODE) { node.appendData(node.nextSibling.data); node.nextSibling.remove(); }
        while (node.previousSibling?.nodeType === Node.TEXT_NODE) {
          const text = node.previousSibling.data;
          node.previousSibling.remove();
          node.insertData(0, text);
          offset += text.length;
        }
      }
      window.getSelection().collapse(node, offset);
    }
    // Add the second line to the end of the first, in the first line's style.
    function joinLines(top, bottom, settle = true) {
      if (bottom.host.matches('summary')) {
        const details = bottom.host.parentElement;
        bottom = details.matches('details') ? edgeLine(unwrapSection(details), false) : bottom;
      }
      const placeholder = lineIsEmpty(bottom) ? null : top.nodes.at(-1);
      if (placeholder?.nodeName === 'BR') { placeholder.remove(); top.nodes.pop(); }
      else if (placeholder?.nodeType === Node.ELEMENT_NODE && placeholder.lastChild?.nodeName === 'BR') placeholder.lastChild.remove();
      if (lineIsEmpty(bottom)) for (const item of bottom.nodes.splice(0)) item.remove();
      let [node, offset] = lineEdge(top, true);
      if (placeholder && top.nodes.at(-1)?.nodeName === 'BR') ++offset;
      const code = top.host.matches('pre') && top.host.querySelector(':scope > code');
      if (code && !code.textContent) { node = code; offset = 0; }
      let moving = bottom.nodes.filter(item => !isMarker(item));
      for (const marker of bottom.nodes.filter(isMarker)) marker.remove();
      if (bottom.nodes.length && !bottom.host.matches('pre'))
        while (moving[0]?.nodeType === Node.TEXT_NODE) {
          moving[0].data = moving[0].data.replace(/^[ \t\r\n]+/, '');
          if (moving[0].data) break;
          moving.shift().remove();
        }
      const fromCode = bottom.host.matches('pre'), intoCode = top.host.matches('pre');
      if (fromCode !== intoCode) {
        const holder = plain('div');
        holder.append(...moving);
        for (const br of holder.querySelectorAll('br')) if (br !== holder.lastChild) br.replaceWith('\n'); else br.remove();
        const text = holder.textContent.replace(/\n$/, '');
        moving = intoCode ? [document.createTextNode(text)] :
          text.split('\n').flatMap((part, i) => i ? [plain('br'), document.createTextNode(part)] : [document.createTextNode(part)]);
      }
      if (code) code.append(...moving.flatMap(item => item.nodeName === 'CODE' ? [...item.childNodes] : [item]));
      else for (const item of moving) top.host.insertBefore(item, top.next?.parentNode === top.host ? top.next : null);
      dropBlock(bottom.host, top.host);
      if (settle) settleCaret(node, offset);
    }
    const holdsOnlyText = line => line.host !== visual && line.host.matches('p,div:not(details > summary + div),h1,h2,h3,h4,h5,h6');
    function removeEmptyLine(line) {
      for (const node of line.nodes) node.remove();
      dropBlock(line.host);
    }
    // Backspace at the start of a line, or Delete at its end.
    function joinAtCaret(back) {
      const selection = window.getSelection(), node = selection.anchorNode, offset = selection.anchorOffset;
      const line = lineAt(node, offset);
      if (line.atom || line.nodes.some(item => item.matches?.('[data-lon-attachment-ui]')) ||
          line.host.closest?.('[data-lon-writing-tail]')) return false;
      const side = document.createRange();
      side.selectNodeContents(line.host);
      if (back) {
        if (line.nodes[0]) side.setStartBefore(line.nodes[0]);
        side.setEnd(node, offset);
      } else {
        if (line.nodes.length) side.setEndAfter(line.nodes.at(-1));
        side.setStart(node, offset);
      }
      const between = side.cloneContents();
      between.querySelector('input')?.remove();
      if (between.querySelector(ATOMS) || visibleText(between.textContent, inCode(node)) || between.textContent.includes('\u00a0') ||
          between.querySelectorAll('br').length > (back ? 0 : 1)) return false;
      const empty = lineIsEmpty(line), cell = cellAt(node);
      const other = neighborLine(line, back);
      const quote = back && line.host !== visual && line.host.closest('blockquote');
      const leading = quote && edgeLine(quote, false);
      const plainLine = back && (line.host.matches('summary') || line.host.matches('h1,h2,h3,h4,h5,h6,pre') && empty ||
        quote && !line.host.closest('li') && leading.host === line.host && leading.nodes[0] === line.nodes[0]);
      markBody();
      editTogether(() => {
        if (plainLine) {
          // The first press removes the formatting and stays on the line.
          if (line.host.matches('summary')) {
            const first = unwrapSection(line.host.parentElement);
            selection.collapse(...lineEdge(edgeLine(first, false), false));
          } else if (line.host.matches('h1,h2,h3,h4,h5,h6,pre')) {
            const p = plain('p');
            p.append(plain('br'));
            line.host.replaceWith(p);
            selection.collapse(p, 0);
          } else leaveQuote(quote);
          return;
        }
        if (!other || cell && other.atom) return;
        if (other.atom?.matches('hr')) { other.atom.remove(); return; }
        if (other.atom) {
          // Text never moves into a table. Step into it instead.
          const last = back && !neighborLine(line, false);
          if (empty && !last && line.host !== visual) removeEmptyLine(line);
          if (back || empty) selection.collapse(...lineEdge(other, back));
          return;
        }
        if (line.host.matches('pre') && back && !empty && !lineIsEmpty(other)) {
          selection.collapse(...lineEdge(other, true));
          return;
        }
        const top = back ? other : line, bottom = back ? line : other;
        if (lineIsEmpty(top) && holdsOnlyText(top) && !lineIsEmpty(bottom)) {
          removeEmptyLine(top);
          selection.collapse(...lineEdge(bottom, false));
        } else if (top.host.matches('summary')) {
          // A section keeps its title and contents apart.
          if (back) selection.collapse(...lineEdge(top, true));
        } else if (!back && bottom.host.matches('summary')) {
          if (empty && holdsOnlyText(top)) { removeEmptyLine(top); selection.collapse(...lineEdge(bottom, false)); }
        } else joinLines(top, bottom);
      });
      return true;
    }
    // Delete a selection. Typed text takes the style of its first character.
    function removeRange(source, text = '') {
      const range = source.cloneRange();
      let top = lineAt(range.startContainer, range.startOffset);
      let bottom = lineAt(range.endContainer, range.endOffset, true);
      const blockLevel = node => node === visual || isBlock(node) && [...node.childNodes].some(isBlock);
      if (blockLevel(range.startContainer)) range.setStart(...lineEdge(top, false));
      if (blockLevel(range.endContainer)) range.setEnd(...lineEdge(bottom, true));
      const marker = !top.atom && top.nodes.find(isMarker);
      if (marker) caretAfterCheckbox(range, marker);
      const same = () => !top.atom && !bottom.atom && top.host === bottom.host && top.nodes[0] === bottom.nodes[0];
      const outside = [document.createRange(), document.createRange()];
      outside[0].setStart(visual, 0);
      outside[0].setEnd(range.startContainer, range.startOffset);
      outside[1].setStart(range.endContainer, range.endOffset);
      outside[1].setEnd(visual, visual.childNodes.length);
      const nothingElse = outside.every(side => {
        const rest = side.cloneContents();
        for (const tail of rest.querySelectorAll('[data-lon-writing-tail],[data-lon-attachment-ui]')) tail.remove();
        return !visibleText(rest.textContent, false) && !rest.querySelector('img,hr,[data-lon-image],[data-lon-resource],[data-lon-formula]');
      });
      const startCell = cellAt(range.startContainer), endCell = cellAt(range.endContainer);
      if (!same() && nothingElse && startCell === endCell) {
        const p = plain('p');
        p.append(text ? document.createTextNode(text) : plain('br'));
        visual.replaceChildren(p);
        if (text) settleCaret(p.firstChild, text.length); else window.getSelection().collapse(p, 0);
        return;
      }
      // Selecting a whole line can end at the start of the next one.
      if (!same() && !bottom.atom && startCell === endCell) {
        const lead = document.createRange(), first = document.createRange();
        lead.selectNodeContents(bottom.host);
        if (bottom.nodes[0]) lead.setStartBefore(bottom.nodes[0]);
        lead.setEnd(range.endContainer, range.endOffset);
        first.selectNodeContents(top.host || top.atom.parentNode);
        if (top.nodes?.[0]) first.setStartBefore(top.nodes[0]);
        first.setEnd(range.startContainer, range.startOffset);
        const blank = r => !visibleText(r.toString(), false) && !r.cloneContents().querySelector('br,' + ATOMS);
        const previous = neighborLine(bottom, true);
        if (blank(lead) && blank(first) && !lineIsEmpty(bottom) && previous && !previous.atom) {
          bottom = previous;
          range.setEnd(...lineEdge(previous, true));
        }
      }
      const node = range.startContainer, offset = range.startOffset;
      if (startCell !== endCell) {
        // Clear the chosen cells without taking the table apart.
        const tables = new Set([startCell, endCell].filter(Boolean).map(cell => cell.closest('table')));
        for (const cell of visual.querySelectorAll('td,th')) {
          if (!tables.has(cell.closest('table')) || !range.intersectsNode(cell)) continue;
          const part = document.createRange();
          part.selectNodeContents(cell);
          if (cell.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
          if (cell.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
          part.deleteContents();
          if (!hasContent(cell)) cell.append(plain('br'));
        }
        const middle = range.cloneRange();
        if (startCell) middle.setStartAfter(startCell.closest('table'));
        if (endCell) middle.setEndBefore(endCell.closest('table'));
        if (!startCell || !endCell || startCell.closest('table') !== endCell.closest('table')) middle.deleteContents();
        if (startCell && !endCell && !bottom.atom && bottom.host.isConnected && lineIsEmpty(lineAt(range.endContainer, 0)) && bottom.host !== visual)
          removeEmptyLine(lineAt(range.endContainer, 0));
      } else {
        const joined = !same() && !top.atom && !bottom.atom;
        const endNode = range.endContainer;
        range.deleteContents();
        for (const cell of visual.querySelectorAll('td:empty,th:empty')) cell.append(plain('br'));
        if (joined && visual.contains(endNode)) {
          const section = endNode.parentElement?.closest('details');
          const broken = section && !section.contains(node) && !section.querySelector(':scope > summary') && visual.contains(section);
          const upper = lineAt(node, Math.min(offset, node.length ?? node.childNodes.length));
          let lower = lineAt(endNode, 0);
          if (broken) { unwrapSection(section); lower = lineAt(endNode, 0); }
          if (!upper.atom && !lower.atom && (upper.host !== lower.host || upper.nodes[0] !== lower.nodes[0])) {
            // Keep the place to type while the lower line arrives.
            const spot = document.createTextNode(text);
            const at = document.createRange();
            at.setStart(node, Math.min(offset, node.length ?? node.childNodes.length));
            at.insertNode(spot);
            const line = lineAround(hostChild(spot));
            joinLines(line, lower, false);
            for (const section of visual.querySelectorAll('details')) if (!section.querySelector(':scope > :not(summary)')) {
              const body = plain('div');
              body.append(plain('br'));
              section.append(body);
            }
            settleCaret(spot, text.length);
            return;
          }
        }
      }
      let caret = [node, Math.min(offset, node.length ?? node.childNodes.length)];
      if (text) {
        if (node.nodeType === Node.TEXT_NODE) node.insertData(caret[1], text);
        else {
          const added = document.createTextNode(text);
          node.insertBefore(added, node.childNodes[caret[1]] || null);
          caret = [added, 0];
          if (added.nextSibling?.nodeName === 'BR' && !added.nextSibling.nextSibling) added.nextSibling.remove();
        }
        caret[1] += text.length;
      }
      settleCaret(...caret);
    }
    function hostChild(node) {
      while (!isBlock(node.parentNode) && node.parentNode !== visual) node = node.parentNode;
      return node;
    }
    function finishEdit(event) {
      event.preventDefault();
      remember();
      updateBody();
      reflect();
      return true;
    }
    function deleteSelection() {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return false;
      markBody();
      editTogether(() => removeRange(selection.getRangeAt(0)));
      remember();
      updateBody();
      reflect();
      return true;
    }
    function lineDelete(event) {
      if (!editable || changingChecklist || changingCode || isComposing || event.isComposing || event.defaultPrevented ||
          !event.cancelable || event.target !== visual) return false;
      const selection = window.getSelection();
      if (!selection?.rangeCount || !visual.contains(selection.anchorNode) || !visual.contains(selection.focusNode)) return false;
      const pressed = event.type === 'keydown';
      if (!selection.isCollapsed) {
        const typing = event.inputType === 'insertText';
        if (typing && !event.data) return false;
        markBody();
        editTogether(() => removeRange(selection.getRangeAt(0), typing ? event.data : ''));
        // Return splits the line that is left.
        return pressed && event.key === 'Enter' ? false : finishEdit(event);
      }
      const back = pressed ? event.key === 'Backspace' : /Backward$/.test(event.inputType);
      if (!back && !(pressed ? event.key === 'Delete' : /Forward$/.test(event.inputType))) return false;
      if (joinAtCaret(back)) return finishEdit(event);
      // Deleting the last character of a highlight, link or colour natively
      // leaves its computed colours behind as new formatting.
      const target = event.getTargetRanges?.()[0];
      if (!target || target.collapsed || !visual.contains(target.startContainer) || !visual.contains(target.endContainer)) return false;
      const range = document.createRange();
      range.setStart(target.startContainer, target.startOffset);
      range.setEnd(target.endContainer, target.endOffset);
      let el = range.commonAncestorContainer;
      el = (el.nodeType === Node.ELEMENT_NODE ? el : el.parentElement).closest('a,mark,span,font,code');
      if (!el || !visual.contains(el) || el.closest('[contenteditable=false]') || range.toString() !== el.textContent) return false;
      markBody();
      editTogether(() => removeRange(range));
      return finishEdit(event);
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
    visual.addEventListener('keydown', e => {
      if (e.target.closest('[data-lon-attachment-ui]')) return;
      if (editable && !isComposing && !e.isComposing && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) normalizeTaskCaret(e.key);
      if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && e.keyCode !== 229 && !window.getSelection().isCollapsed) lineDelete(e);
      if (e.key === 'Enter' && sectionReturn(e)) return;
      if (e.key === 'Enter' && listReturn(e)) return;
      if (e.key === 'Tab' && listTab(e)) return;
      if (e.key === 'Enter' && e.target === visual && quoteReturn(e)) return;
      if ((e.key === 'ArrowDown' || e.key === 'Enter') && e.target === visual && continueBelowFile(e)) return;
      if (codeReturn(e)) return;
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey && !e.ctrlKey && !e.metaKey &&
          e.keyCode !== 229 && (deleteChecklistRow(e) || e.key === 'Backspace' && listBackspace(e) || lineDelete(e))) return;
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
      if (e.key === 'Enter' && e.target.matches('[data-lon-href],[data-lon-image]'))
        openTarget(e.target, e);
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
      const files = fragment.querySelector('[data-lon-attachment-ui]');
      // The browser would add this device's text size and colours. Keep the
      // list, quote or code block that a partial selection belongs to.
      let outer = range.commonAncestorContainer;
      if (outer.nodeType === Node.TEXT_NODE) outer = outer.parentElement;
      for (; outer !== visual; outer = outer.parentElement) {
        const partial = outer.matches('ul,ol') ? [...fragment.children].some(child => child.matches('li')) :
          outer.matches('table,thead,tbody,tfoot,tr') ? true :
          outer.matches('a,mark,span,strong,em,b,i,u,s,del,ins,sub,sup,code') && !outer.closest('[contenteditable=false]');
        if (!partial) continue;
        const wrap = outer.cloneNode(false);
        wrap.append(...fragment.childNodes);
        fragment.append(wrap);
      }
      const html = storedHTML(fragment);
      const text = files ? window.LotsInspector.paragraphsOf(inertHTML(html)).join('\n') : selection.toString();
      event.clipboardData.setData('text/html', html);
      event.clipboardData.setData('text/plain', text || fragment.querySelector('[data-lon-alt]')?.dataset.lonAlt || '');
      event.preventDefault();
      if (event.type === 'cut' && editable) { if (!deleteSelection()) document.execCommand('delete'); }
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
      let text = e.clipboardData.getData('text/plain');
      let chosen = window.getSelection();
      if (!chosen.isCollapsed && chosen.rangeCount && visual.contains(chosen.anchorNode) && visual.contains(chosen.focusNode)) {
        const first = lineAt(chosen.getRangeAt(0).startContainer, chosen.getRangeAt(0).startOffset);
        const last = lineAt(chosen.getRangeAt(0).endContainer, chosen.getRangeAt(0).endOffset, true);
        if (first.atom || last.atom || first.host !== last.host || first.nodes[0] !== last.nodes[0]) {
          editTogether(() => removeRange(chosen.getRangeAt(0)));
          remember();
        }
      }
      const pre = codeBlockAt(savedRange?.startContainer);
      const title = savedRange?.startContainer.parentElement?.closest('summary') || savedRange?.startContainer.closest?.('summary');
      if (text && title && visual.contains(title)) {
        // A section has one title line.
        insertFragment(document.createTextNode(text.trim().replace(/\s*[\r\n]+\s*/g, ' ')));
        return;
      }
      const item = listItemAt(savedRange?.startContainer), list = item && visual.contains(item) ? item.parentElement : null;
      // A blank line would end the list halfway through.
      if (list) text = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]*(?=\n)/g, '').replace(/\n$/, '');
      const rows = list && new Set(visual.querySelectorAll('li'));
      const checks = list && isChecklist(list);
      const wasEmpty = checks && (emptyChecklistRow(item) || savedRange.toString().trim() === item.textContent.trim());
      const divs = new Set(visual.querySelectorAll('div'));
      markBody();
      const finishList = () => {
        if (!checks) return;
        editTogether(() => keepSelection(() => {
          const added = [...visual.querySelectorAll('li')].filter(li => (li === item || !rows.has(li)) && isChecklist(li.parentElement));
          for (const li of added) if (!checklistBox(li)) {
            const box = newChecklistBox();
            li.prepend(box);
            prepareTaskRow(li, box);
          }
          if (wasEmpty && added.some(li => li !== item) && item.isConnected && emptyChecklistRow(item) && !item.contains(window.getSelection().anchorNode)) item.remove();
        }));
      };
      if (text && pre && pre === codeBlockAt(savedRange.endContainer)) {
        // WebKit's insertText splits PRE at every newline and can turn
        // straight quotes into smart quotes. Paste one escaped text node.
        insertFragment(document.createTextNode(text.replace(/\r\n?/g, '\n')));
        return;
      }
      if (callbacks.linkOnPaste && libraryLink.test(text.trim()) && !pre) {
        insertLink(text.trim().toLowerCase());
        return;
      }
      const rich = e.clipboardData.getData('text/html');
      const clean = rich && cleanTree(inertHTML(rich), 'view');
      if (clean && (clean.textContent.trim() || clean.querySelector('br,hr,table,input,[data-lon-image],[data-lon-formula]'))) {
        editTogether(() => insertFragment(clean));
      } else {
        if (text) editTogether(() => document.execCommand('insertText', false, text));
      }
      finishList();
      paragraphsFromDivs(divs);
      remember();
      hydrate();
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
      palettes,
      selectedFormat,
      formatSelection,
      restoreSelection() { if (editable && !guarded) restoreSelection(); },
      refreshAttachments() { attachments?.refresh(true); },
      toggleToolbar,
      showMatches,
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
      const root = active?.closest('.lon-title,.lon-rich,.lon-tools,.lon-leave-code,.lon-code-language')?.closest('.lon-editor') ||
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
