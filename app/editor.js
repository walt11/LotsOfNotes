// A visual editor for Joplin HTML notes. Templates parse imported markup in a
// separate inert document. Only newly constructed, allowlisted elements enter
// the privileged application window. The stored document never contains a
// machine-specific preview URL or a contenteditable control.
(() => {
  'use strict';

  // Platform catalogs stay local. Store only the chosen family in notes.
  let families = ['Arial','Avenir','Georgia','Helvetica Neue','Menlo','Palatino','Times New Roman','Verdana'];
  const validFamily = name => typeof name === 'string' && /^[^\x00-\x1f\x7f]{1,160}$/.test(name) && !name.startsWith('.');
  function familyCSS(name) {
    const style = document.createElement('span').style;
    if (/^[a-z][a-z0-9 -]*$/i.test(name)) style.fontFamily = name;
    return style.fontFamily || '"' + name.replace(/["\\]/g,'\\$&') + '"';
  }
  window.LotsFonts = Object.freeze({
    set(names) {
      if (!Array.isArray(names)) return;
      const list = [...new Set(names.filter(validFamily))].sort((a,b)=>a.localeCompare(b));
      if (list.length) families = list;
    },
    list: () => families.slice(), css: familyCSS, valid: validFamily
  });

  const ID = /^[a-f0-9]{32}$/i;
  const attachmentModes = new Set(['text', 'thumbnail', 'small', 'medium', 'large']);
  const attachmentStyles = new Set(['row','compact','full','preview','audio-button']);
  function copyAttachmentMode(source, target, reference) {
    if (!/^:\/[0-9a-f]{32}$/i.test(reference)) return;
    if ((target.localName === 'img' || target.dataset.lonImage) && window.LotsAttachments?.framing(source.dataset.lonFraming))
      target.dataset.lonFraming = source.dataset.lonFraming;
    if (source.dataset.lonImage || source.localName==='img') {
      if (source.dataset.lonInk && window.LotsAttachments?.strokes(source.dataset.lonInk))
        target.dataset.lonInk=source.dataset.lonInk;
      const percent = Number(source.dataset.lonPercent);
      if (Number.isInteger(percent) && percent>=10 && percent<=100) target.dataset.lonPercent=String(percent);
    }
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
    const family = s.fontFamily || (source.localName === 'font' && source.getAttribute('face'));
    if (family && /^[\p{L}\p{M}\p{N},"' ._&()+-]{1,180}$/u.test(family))
      out.style.fontFamily = family;

  }

  // A final attachment or section needs a way out. Its blank typing line is a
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

  // Text decoration propagates through nested lists. Only decorate a whole
  // row when it has a single label. In mixed rows stop at the first hard
  // break or child block, keeping soft wrapping and inline formatting intact.
  function paintTaskLabels(root) {
    const previous = new Set(root.querySelectorAll('[data-lon-done]'));
    function decorate(node) {
      if (!previous.delete(node)) node.setAttribute('data-lon-done','');
    }
    const selection = root.isConnected ? getSelection() : null;
    const anchor=selection?.anchorNode, focus=selection?.focusNode;
    const a=selection?.anchorOffset, f=selection?.focusOffset;
    let moved=false;
    function paint(container, task) {
      for (const node of [...container.childNodes]) {
        if (node===task.marker) { task.started=true; continue; }
        if (node.nodeType===Node.TEXT_NODE) {
          if (!task.started || !node.data.trim()) continue;
          task.hasText=true;
          if (container.hasAttribute('data-lon-task-text') && container.childNodes.length===1) {
            decorate(container);
          } else {
            const span=plain('span');
            span.setAttribute('data-lon-task-text','');
            node.before(span);
            span.append(node);
            decorate(span);
            if (node===anchor || node===focus) moved=true;
          }
        } else if (node.nodeType===Node.ELEMENT_NODE) {
          if (!task.started && !node.contains(task.marker)) continue;
          if (node.matches('br,ul,ol,table,details,pre,hr,blockquote,input')) return false;
          if (node.matches('[contenteditable=false]')) continue;
          const block=node.matches('p,div,h1,h2,h3,h4,h5,h6');
          if (block && task.hasText) return false;
          if (!paint(node,task) || block) return false;
        }
      }
      return true;
    }
    for (const marker of root.querySelectorAll('input[type=checkbox]:checked')) {
      const line=marker.closest('li,p,div');
      if (!line || line===root || !root.contains(line) || marker.closest('[data-lon-attachment-ui]')) continue;
      if (marker.classList.contains('lon-task-marker') &&
          !line.querySelector('br,ul,ol,table,details,pre,hr,blockquote,p,div,input:not(.lon-task-marker)')) {
        decorate(line);
      } else {
        paint(line,{marker,started:false,hasText:false});
      }
    }
    for (const el of previous) el.removeAttribute('data-lon-done');
    if (moved && anchor && focus) selection.setBaseAndExtent(anchor,a,focus,f);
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

  // Keep sibling body lines in one selection surface instead of separate
  // children of the browser's native disclosure. Never sync the view wrapper.
  const sectionBodies = new WeakSet();
  function cleanTree(source, purpose, omissions, storageDocument, taskSources) {
    const forDisplay = purpose === 'view';
    const owner = forDisplay ? document : storageDocument || document.implementation.createHTMLDocument('');
    const newFragment = () => owner.createDocumentFragment();

    function clean(node) {
      if (node.nodeType === Node.TEXT_NODE)
        return owner.createTextNode(node.nodeValue);
      if (node.nodeType !== Node.ELEMENT_NODE)
        return newFragment();
      if (node.hasAttribute('data-lon-attachment-ui') ||
          (!forDisplay && emptyWritingTail(node) && !node.nextElementSibling)) return newFragment();
      if (!forDisplay && sectionBodies.has(node)) {
        const body = newFragment();
        for (const child of node.childNodes) body.append(clean(child));
        return body;
      }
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
        taskSources?.set(input,node);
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
      if (!forDisplay && name==='span' && node.hasAttribute('data-lon-task-text') && !out.attributes.length) {
        const fragment=newFragment();
        fragment.append(...out.childNodes);
        return fragment;
      }
      if (forDisplay && name === 'details') {
        const title = out.querySelector(':scope > summary');
        const first = title?.nextSibling;
        if (first && (first.nextSibling || first.nodeName !== 'DIV')) {
          const body = plain('div');
          sectionBodies.add(body);
          while (title.nextSibling) body.append(title.nextSibling);
          out.append(body);
        }
      }
      if (forDisplay && name === 'table') window.LotsTableEditor?.applyWidths(out);
      if (forDisplay && name === 'li') {
        let box = checklistBox(out);
        if (!box) {
          const state = importedTaskState(node);
          if (state !== null) {
            box = newChecklistBox();
            taskSources?.set(box,node);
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
    if (forDisplay) {
      normalizeTaskParagraphs(result);
      paintTaskLabels(result);
    }
    return result;
  }

  function inertHTML(value) {
    const template = document.createElement('template');
    template.innerHTML = String(value || '');
    return template.content;
  }
  function storedHTML(root, owner) {
    const clean = cleanTree(root, 'store', undefined, owner);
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

  const shortcut = text => /Android/i.test(navigator.userAgent)
    ? text.replaceAll('⇧⌘','Ctrl+Shift+').replaceAll('⌘','Ctrl+').replace('Ctrl+Return','Ctrl+Enter') : text;
  function tool(action, label, glyph, cls = '') {
    label = shortcut(label);
    const b = plain('button', 'lon-tool ' + cls, typeof glyph==='string'?shortcut(glyph):glyph);
    b.type = 'button';
    b.dataset.writerAction = action;
    if (action === 'paste-format') b.disabled = !copiedFormat;
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  }
  function templateExpander(now = new Date()) {
    const name = options => new Intl.DateTimeFormat(undefined,options).format(now);
    const pad = n=>String(n).padStart(2,'0');
    const values = {date:now.toLocaleDateString(),time:now.toLocaleTimeString(),datetime:now.toLocaleString(),YYYY:now.getFullYear(),yyyy:now.getFullYear(),
      YY:String(now.getFullYear()).slice(-2),MMMM:name({month:'long'}),MMM:name({month:'short'}),
      MM:pad(now.getMonth()+1),M:now.getMonth()+1,DD:pad(now.getDate()),dd:pad(now.getDate()),D:now.getDate(),
      EEEE:name({weekday:'long'}),EEE:name({weekday:'short'}),HH:pad(now.getHours()),
      hh:pad(now.getHours()%12 || 12),mm:pad(now.getMinutes()),ss:pad(now.getSeconds()),
      H:now.getHours(),h:now.getHours()%12 || 12,m:now.getMinutes(),s:now.getSeconds(),
      a:now.getHours()<12?'AM':'PM'};
    return text => String(text).replace(/{{([A-Za-z]+)}}/g,(raw,key)=>{
      const name = /^(date|time|datetime)$/i.test(key) ? key.toLowerCase() : key;
      return Object.hasOwn(values,name) ? String(values[name]) : raw;
    });
  }
  // The format brush contains only CSS values. It never reads or replaces the
  // system clipboard, and no text or DOM nodes survive a change of notes.
  let copiedFormat = null;
  window.addEventListener('lots-privacy-change', () => { copiedFormat = null; });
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
      'list-indent':'M3 4h18M3 20h18M12 9h9M12 15h9M4 9l4 3-4 3',
      'list-outdent':'M3 4h18M3 20h18M12 9h9M12 15h9M8 9l-4 3 4 3',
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
        b.title = shortcut(label + (action === 'undo' ? ' (⌘Z)' : ' (⇧⌘Z)'));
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
    const outdent = addTool('list-outdent','Outdent','depth');
    const indent = addTool('list-indent','Indent','depth');
    indent.hidden = outdent.hidden = true;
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
    const leaveCodeKey = plain('span', 'lon-code-key', shortcut('⌘Return'));
    leaveCodeKey.setAttribute('aria-hidden', 'true');
    leaveCode.append(leaveCodeKey);
    leaveCode.hidden = true;
    leaveCode.setAttribute('aria-keyshortcuts', 'Meta+Enter');
    leaveCode.title = shortcut('Leave code (⌘Return). Shift+Return keeps a blank line.');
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
      formatToggle.title = shortcut((toolbarOpen ? 'Hide' : 'Show') + ' formatting toolbar (⇧⌘A)');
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
    const blockMenu = tool('block-actions','Block options','…','lon-block-options');
    blockMenu.hidden = true;
    blockMenu.setAttribute('aria-haspopup','menu');
    blockMenu.onpointerdown = e => { e.preventDefault(); remember(); };
    blockMenu.onclick = () => {
      if (!editable || !currentGroup()) return;
      const open = dialog?.dataset.kind==='block-actions';
      closeDialog();
      if (open) return;
      const panel = plain('div','lon-format-menu');
      panel.dataset.kind='block-actions';
      panel.setAttribute('role','menu');
      panel.setAttribute('aria-label',blockMenu.title);
      dialog = panel;
      editBar.prepend(panel);
      for (const [id,label] of contextualActions()) {
        const choice = tool(id,label,label);
        choice.onpointerdown = e => e.preventDefault();
        choice.onclick = () => { closeDialog(); restoreSelection(); command(id); };
        panel.append(choice);
      }
      const choices=menuNavigation(panel);
      placeDialog(panel,'block-actions',blockMenu);
      if (!compact || document.activeElement===blockMenu) choices[0]?.focus({preventScroll:true});
    };
    function positionBlockMenu() {
      const group = editable && currentGroup();
      blockMenu.hidden = !group || !group.offsetWidth;
      if (blockMenu.hidden) return;
      const box = group.getBoundingClientRect(), area = scroll.getBoundingClientRect();
      const scale = area.width / scroll.offsetWidth || 1;
      blockMenu.style.left = Math.min(scroll.clientWidth-30,(box.right-area.left)/scale-29)+scroll.scrollLeft+'px';
      blockMenu.style.top = (box.top-area.top)/scale+scroll.scrollTop+'px';
    }
    const blockObserver = new ResizeObserver(positionBlockMenu);
    scroll.append(page,blockMenu);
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
      blockObserver.observe(page);
      blockObserver.observe(visual);
    }
    let replacePanel;
    if (compact && window.LotsFindReplace) {
      const bar = plain('div','ln-find');
      bar.hidden = true;
      root.prepend(bar);
      replacePanel = window.LotsFindReplace.mount(bar,{
        getNote:()=>note, getBody:()=>visual, canAccess:()=>loaded && !guarded
      });
      root.addEventListener('keydown',event=>{
        if (event.key==='Escape' && !bar.hidden && !event.isComposing && !dialog) {
          event.preventDefault();
          event.stopPropagation();
          replacePanel.close();
        }
      });
    }
    const tableEditor = window.LotsTableEditor?.mount(root, visual, {
      canEdit: () => editable && !guarded && !isComposing,
      beforeChange: markBody,
      copyTable: async table=>{
        const holder = plain('div');
        holder.append(table.cloneNode(true));
        const html = storedHTML(holder);
        const generation = rev;
        const text = Array.from(table.rows,row=>Array.from(row.cells,cell=>cell.innerText).join('\t')).join('\n');
        try {
          await navigator.clipboard.write([new ClipboardItem({
            'text/html':new Blob([html],{type:'text/html'}),'text/plain':new Blob([text],{type:'text/plain'})
          })]);
        } catch { if (generation===rev && visual.contains(table)) manualClipboard('Copy table as text',text); }
      },
      insertHTML: insertRichHTML,
      toolbarButton: tools.querySelector('[data-writer-action="table"]'),
      changed: () => { remember(); updateBody(); reflect(); }
    });
    const attachmentInfo = callbacks.attachmentInfo || window.notesAPI?.attachmentInfo;
    const previewAttachment = callbacks.previewAttachment || window.notesAPI?.previewAttachment;
    const attachments = attachmentInfo && previewAttachment && window.LotsAttachments?.mount(visual, {
      getNote: () => note, canEdit: () => editable && !guarded, attachmentInfo, previewAttachment,
      displayPreferences:()=>prefs,
      downloadAttachment: callbacks.downloadAttachment || window.notesAPI?.downloadAttachment,
      setStyle(chip, style, size) {
        if (!editable || guarded || !visual.contains(chip) || (style && !attachmentStyles.has(style))) return;
        markBody();
        if (style) chip.dataset.lonAttachmentStyle = style;
        else delete chip.dataset.lonAttachmentStyle;
        if (attachmentModes.has(size)) chip.dataset.lonAttachmentMode = size;
        updateBody();
      },
      setPhotoWidth(chip, percent) {
        if (!editable || guarded || !visual.contains(chip) || !chip.dataset.lonImage ||
            !Number.isInteger(percent) || percent<10 || percent>100) return;
        markBody();
        chip.dataset.lonPercent=String(percent);
        chip.dataset.lonAttachmentMode=percent<=50?'small':percent<=75?'medium':'large';
        updateBody();
      },
      setMode(chip, mode) {
        if (!editable || guarded || !visual.contains(chip)) return;
        if (chip.dataset.lonImage) {
          const percent = {small:50,medium:75,large:100}[mode];
          if (percent) chip.dataset.lonPercent=String(percent);
          else delete chip.dataset.lonPercent;
        }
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
      async editPhoto(chip, id, choose, markup=false) {
        const generation = rev, original = body;
        const active = () => generation === rev && editable && !guarded && !isComposing &&
            visual.contains(chip) && chip.dataset.lonImage?.toLowerCase() === ':/' + id;
        if (!active()) return;
        const key = markup ? 'lonInk' : 'lonFraming';
        const before = chip.dataset[key] || '';
        const value = await choose();
        if (value == null || value === before || !active()) return;
        if (body !== original || (value !== '' && !(markup ? window.LotsAttachments.strokes(value) : window.LotsAttachments.framing(value))))
          throw Error('Photo changed. Please reopen it.');
        markBody();
        if (value) chip.dataset[key] = value;
        else delete chip.dataset[key];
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
    let countTimer, colorFrame;
    function wordCount() {
      clearTimeout(countTimer);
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
    function dateChoices(now = new Date()) {
      const format = options => new Intl.DateTimeFormat(undefined,options).format(now);
      const year = now.getFullYear(), month = String(now.getMonth()+1).padStart(2,'0'), day = String(now.getDate()).padStart(2,'0');
      return [
        format({dateStyle:'full',timeStyle:'short'}), format({dateStyle:'full'}),
        format({dateStyle:'medium',timeStyle:'short'}), format({dateStyle:'medium'}),
        format({timeStyle:'short'}), [day,month,year].join('/'), [day,month,year].join('-'),
        [year,month,day].join('-'), [year,month,day].join('/'), format({timeStyle:'short',hourCycle:'h23'})
      ];
    }
    const formatBrush = [['copy-format','Copy Formatting'],['paste-format','Paste Formatting']];
    const formatGroups = {
      headings: [...Array.from({length:6},(_,i)=>['h'+(i+1),'Heading '+(i+1)]),['body','Body']],
      format: [['bold','Bold'],['italic','Italic'],['underline','Underline'],['strike','Strikethrough'],
        ['subscript','Subscript'],['superscript','Superscript'],...formatBrush],
      lists: [['checklist','Checklist'],['bullets','Bullet list'],['numbers','Number list'],
        ['indent','Indent'],['outdent','Outdent'],['toggle-task','Toggle checklist item']],
      alignment: [['left','Left'],['center','Center'],['right','Right'],['justify','Full justification']],
      sizes: Array.from({length:9},(_,i)=>['table-'+(i+2),(i+2)+' × '+(i+2)]),
      get dates() { return dateChoices().slice(0,9).map((title,i)=>['date-'+i,title]); },
      get times() { const dates=dateChoices(); return [4,9].map(i=>['date-'+i,dates[i]]); }
    };
    const extraCommands = [['format','Format'],['lists','List'],['alignment','Text alignment'],
      ['quote','Quote'],['inline-code','Inline code'],['sizes','Table size'],['dates','Date'],['times','Time'],
      ['move-up','Move up'],['move-down','Move down'],['unlink-all','Remove all links']];
    let drawing=null;
    if (allowed('attach') && window.LotsAttachments?.createDrawing &&
        (callbacks.pickDroppedAttachment || window.notesAPI?.pickDroppedAttachment))
      extraCommands.push(['drawing','Drawing']);
    function cancelDrawing() {
      drawing?.cancelCrop?.();
      drawing=null;
    }
    async function drawAttachment() {
      if (drawing || !editable || !allowed('attach')) return;
      const record={chip:visual,drawing:true,ink:''};
      drawing=record;
      window.addEventListener('lots-privacy-change',cancelDrawing);
      try {
        const file=await window.LotsAttachments.createDrawing(record);
        if (file && drawing===record && editable) receiveFiles({files:[file]});
      } catch {
        if (drawing===record) status.textContent='Could not insert drawing.';
      } finally {
        if (drawing===record) drawing=null;
        if (!drawing) window.removeEventListener('lots-privacy-change',cancelDrawing);
      }
    }
    if (replacePanel) extraCommands.unshift(['replace','Find and replace']);
    if (callbacks.templates || window.LotsTemplates?.list) extraCommands.push(['templates','Select from templates']);
    if (window.LotsMarkdown) extraCommands.push(['copy-markdown','Copy as Markdown']);
    if (callbacks.renderMarkdown || window.notesAPI?.renderMarkdown) extraCommands.push(['paste-markdown','Paste from Markdown']);
    extraCommands.push(['line-break','Insert line break'],['arrange','Arrange toolbar']);
    // Only speak with a local voice. The system default can be a remote voice.
    const speech = callbacks.speech || window.speechSynthesis;
    const utterance = callbacks.utterance || window.SpeechSynthesisUtterance;
    let speaking = null;
    function stopReading() {
      if (!speaking) return;
      speaking = null;
      window.removeEventListener('lots-privacy-change',stopReading);
      document.removeEventListener('visibilitychange',stopReading);
      speech.cancel();
    }
    function startReading() {
      stopReading();
      const selection = getSelection();
      const text = selection.isCollapsed ? visual.innerText : selection.toString();
      if (!text.trim()) return;
      const local = speech.getVoices().filter(v=>v.localService===true);
      const language = navigator.language.split('-')[0];
      const voice = local.find(v=>v.lang===navigator.language) ||
        local.find(v=>v.lang.split('-')[0]===language) || local.find(v=>v.default) || local[0];
      if (!voice) { status.textContent='No offline speech voice available.'; return; }
      const request = new utterance(text);
      request.voice = voice;
      request.lang = voice.lang;
      speaking = request;
      window.addEventListener('lots-privacy-change',stopReading);
      document.addEventListener('visibilitychange',stopReading);
      request.onend = ()=>{ if (speaking===request) stopReading(); };
      request.onerror = ()=>{
        if (speaking!==request) return;
        stopReading();
        status.textContent='Could not read aloud with this voice.';
      };
      speech.speak(request);
    }
    if (speech && utterance) extraCommands.push(['speak','Start speaking'],['silence','Stop speaking']);
    const slashCommands = [
      ['headings','Heading'],['format','Format'],['ink','Text color'],['highlight','Highlight'],
      ['lists','List'],['alignment','Text align'],['sizes','Table'],['dates','Date'],['times','Time'],
      ['divider','Insert divider'],['section','Collapsible section'],['quote','Quote'],['inline-code','Code'],
      ['code','Code block'],['link','Add a link'],['image','Insert image'],['attach','Insert file'],
      ['video','Embed video'],['formula','TeX formula'],['datetime','Date and time'],
      ...extraCommands.filter(([id])=>!['format','lists','alignment','sizes','dates','times','quote','inline-code'].includes(id)),
      ['internal-link','Link to note'],['page-break','Page break'],['rtl','Right to left'],['ltr','Left to right'],
      ['heading-link','Copy heading link'],['typewriter','Typewriter mode'],['read-first','Read first'],
      ['clear-format','Remove formatting'],['font','Font and size']
    ];
    function slashResults(term) {
      const results=[];
      for (const [action,title] of slashCommands) {
        if (!allowed(action) || (action==='image' && !allowed('attach'))) continue;
        const category = ['format','lists','alignment','sizes','headings'].includes(action);
        if (term && (category || action==='ink' || action==='highlight')) {
          const items = category ? formatGroups[action] :
            palettes[action].map(([name],i)=>['paint-'+action+'-'+i,name==='Violet'?'Purple':name==='Slate'?'Gray':name]);
          for (const [id,name] of items) {
            if (!allowed(id)) continue;
            const label = /^h[1-6]$/.test(id) ? id.toUpperCase() : name.replace(' × ','x');
            results.push({action:id,title:title+' / '+label,alias:name});
          }
          if (action==='sizes' && term==='table size') results.push({action,title:'Table size'});
        } else results.push({action,title});
      }
      return results;
    }
    let completionEpoch = 0;
    async function suggestions(prefix, term, id) {
      if (callbacks.suggest) return callbacks.suggest(prefix,term);
      return prefix==='#' ? (await window.notesAPI?.noteTags?.(id))?.tags :
        window.notesAPI?.linkChoices?.(id,term);
    }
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
      if ((prefix==='/' && prefs.slash==='Off') || (prefix==='#' && prefs.tags==='Off')) return;
      if (prefix==='#' && /\s/.test(text)) return;
      const id = note.id;
      range.setStart(node,range.startOffset-prefix.length-text.length);
      let choices;
      if (prefix==='/') choices = slashResults(term);
      else {
        // Leave slash commands immediate. Coalesce library work during typing.
        const generation=rev;
        await new Promise(resolve=>setTimeout(resolve,65));
        if (generation!==rev || epoch!==completionEpoch || !editable || dialog) return;
        choices = await suggestions(prefix,term,id);
      }
      if (epoch!==completionEpoch || !editable || note?.id!==id || dialog || !choices || !visual.contains(node) ||
          !selection.isCollapsed || selection.focusNode!==node || selection.focusOffset!==range.endOffset) return;
      const exact = x=>x.title.trim().toLocaleLowerCase()===term;
      choices = choices.filter(x=>x.title.toLocaleLowerCase().includes(term) ||
        (prefix==='/' && x.alias?.toLocaleLowerCase().includes(term)));
      if (prefix!=='/') choices.sort((a,b)=>Number(exact(b))-Number(exact(a)));
      choices = choices.slice(0,prefix==='/' ? 80 : 8);
      if (term && prefix!=='/' && !choices.some(exact) && !note.shareId && !note.shareID &&
          (prefix==='#' || callbacks.newLinkedNote)) choices.push({title:text.trim(),create:true,
            notebook:prefix==='[[' ? (note.linkDestination || callbacks.linkDestination?.(note) || 'Current notebook') : ''});
      if (prefix==='/' && (term==='date' || term==='time')) choices = choices.filter(c=>c.action===term+'s');
      if (!choices.length) return;
      const panel = plain('div','lon-format-menu');
      panel.dataset.kind='completion';
      const end=range.endOffset;
      panel.atCaret=()=>getSelection()?.isCollapsed && getSelection().focusNode===node && getSelection().focusOffset===end;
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
            } else if (prefix==='[[' && choice.create) {
              const latest=await suggestions(prefix,term,id);
              if (!valid() || !latest) return;
              const existing=latest.filter(exact);
              if (existing.length>1) { await completeInline(); return; }
              choice.id=existing[0]?.id || await callbacks.newLinkedNote(choice.title,id);
            }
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
      panel.firstElementChild.classList.add('lon-current');
      const caret=selection.getRangeAt(0).getBoundingClientRect();
      detachDialog=window.LotsPopovers.attach(panel,scroll,{boundary:root,dismiss:closeDialog,
        point:{x:caret.left,y:caret.bottom+4}});
    }
    visual.addEventListener('keydown',event=>{
      if (dialog?.dataset.kind!=='completion' || event.isComposing) return;
      if (!dialog.atCaret()) { closeDialog(); return; }
      if (event.key==='Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeDialog(); return; }
      const items = [...dialog.children];
      let index = items.findIndex(item=>item.classList.contains('lon-current'));
      if (['ArrowDown','ArrowUp'].includes(event.key)) {
        event.preventDefault();
        items[index]?.classList.remove('lon-current');
        index = (index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
        items[index].classList.add('lon-current');
        items[index].scrollIntoView({block:'nearest'});
      } else if (event.key==='Tab' || event.key==='Enter') {
        event.preventDefault(); event.stopImmediatePropagation(); items[Math.max(0,index)].click();
      }
    },true);
    function enable(value) {
      editGate.hidden = !reading || guarded || !loaded;
      blockMenu.hidden = codeLanguage.hidden = leaveCode.hidden = ungroup.hidden = true;
      editable = Boolean(value && !reading && !guarded && loaded && !reviewRequired);
      visual.contentEditable = editable ? 'true' : 'false';
      visual.setAttribute('aria-readonly', String(!editable));
      title.readOnly = guarded || reading;
      readBadge.hidden = !compact || !guarded || !note;
      setToolbar(toolbarOpen);
      if (guarded) closeDialog();
      indent.hidden = outdent.hidden = true;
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
      const section = lastContent(visual, tail)?.nodeName === 'DETAILS';
      const chip = section ? null : finalFile(tail);
      if (!chip && !section) {
        tail?.remove();
        return null;
      }
      const target = tail || plain('p');
      writingTargets.add(target);
      target.dataset.lonWritingTail = 'empty';
      target.tabIndex = 0;
      target.setAttribute('aria-label',section ? 'Continue writing below section' : 'Continue writing below attachment');
      if (!tail) { target.append(plain('br')); visual.append(target); }
      return chip ? {chip, target} : null;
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
      if (event.target === visual) {
        const line = lastContent(visual);
        const section = line?.matches?.('p,div') && lastContent(visual,line);
        if (section?.nodeName === 'DETAILS' && !line.textContent && !line.querySelector(':not(br)') &&
            event.clientY >= section.getBoundingClientRect().bottom) {
          event.preventDefault(); focusLineStart(line); return;
        }
      }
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
      if (event.inputType==='insertParagraph' && event.cancelable && !isComposing && !event.isComposing &&
          dialog?.dataset.kind==='completion' && dialog.atCaret()) {
        event.preventDefault(); dialog.querySelector('.lon-current')?.click(); return;
      }
      if (['insertParagraph','deleteContentBackward'].includes(event.inputType) && blockBoundary(event)) return;
      if (/^delete(Content|Word|SoftLine|HardLine)Forward$/.test(event.inputType) && sectionForwardDelete(event)) return;
      if (/^delete(Content|Word|SoftLine|HardLine)Backward$/.test(event.inputType) && sectionBackspace(event)) return;
      if (event.inputType === 'insertText' && event.cancelable && /^[ \u00a0]$/.test(event.data) && lineShortcut(event)) return;
      if (event.inputType === 'insertLineBreak' && !event.shiftKey && compact && sectionReturn(event)) return;
      if (event.inputType==='deleteContentForward' && protectListBoundary(event)) return;
      if (isTaskDeletion(event) && deleteChecklistRow(event)) return;
      if (editable && !changingChecklist && !isComposing && !event.isComposing &&
          event.inputType.startsWith('insert')) normalizeTaskCaret();
      if (!editable || !event.cancelable || isComposing || event.isComposing || changingChecklist ||
          event.inputType !== 'insertParagraph') return;
      // Some software keyboards send beforeinput without a corresponding keydown.
      if (sectionReturn(event) || lineShortcut(event) || continueBelowFile(event)) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount || changingCode) return;
      const caret = selection.getRangeAt(0), pre = codeBlockAt(caret.startContainer);
      if (pre && codeBlockAt(caret.endContainer) === pre) {
        event.preventDefault(); insertCodeBreak(pre,false);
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
    // Reuse sanitized HTML only for unchanged top-level paragraphs. Rich
    // controls can have non-attribute state, so always serialize those fresh.
    const storageDocument = document.implementation.createHTMLDocument('');
    let paragraphs = new WeakMap();
    function invalidate(records) {
      for (const {target} of records) {
        if (target===visual) { paragraphs=new WeakMap(); return; }
        let block=target;
        while (block && block.parentNode!==visual) block=block.parentNode;
        if (block) paragraphs.delete(block);
      }
    }
    const changes = new MutationObserver(invalidate);
    changes.observe(visual,{attributes:true,characterData:true,childList:true,subtree:true});
    function serializeEdit() {
      if (visual.childNodes.length < 100) return storedHTML(visual);
      invalidate(changes.takeRecords());
      const parts=[], pending=[];
      const flush=()=>{
        if (pending.length) parts.push(storedHTML({childNodes:pending.splice(0)}));
      };
      for (const block of visual.childNodes) {
        let html=paragraphs.get(block);
        if (html===undefined) {
          if (block.localName!=='p' || block.querySelector('input,details,[contenteditable=false]') ||
              emptyWritingTail(block)) { pending.push(block); continue; }
          html=storedHTML({childNodes:[block]}, storageDocument);
          paragraphs.set(block,html);
        }
        flush();
        parts.push(html);
      }
      flush();
      return parts.join('');
    }
    function updateBody(event) {
      updateSectionHints();
      if (!editable || isComposing || changingCode || changingChecklist)
        return;
      updateWritingTail();
      // WebKit merges adjacent lists when bullets are added or removed. The
      // list-wide import flag would recreate a checkbox on each plain row.
      // Real tasks already carry individual markers in the editing surface.
      for (const list of visual.querySelectorAll('ul.joplin-checklist:has(> li:not(.lon-task-row))')) {
        if ([...list.children].some(row=>row.matches('li') && !checklistBox(row)))
          list.classList.remove('joplin-checklist');
      }
      paintTaskLabels(visual);
      const html = serializeEdit();
      if (html !== renderedBody) {
        renderedBody = html;
        body = html;
        language = 2;
        if (event?.inputType!=='insertText' || visual.childNodes.length<100) paintReadableText(visual);
        else if (!colorFrame) colorFrame=requestAnimationFrame(()=>{
          colorFrame=0;
          if (note) paintReadableText(visual);
        });
        notice.hidden = true;
        recordEdit(visual, event);
      } else {
        before = null;
      }
      if (!compact && visual.childNodes.length>=100) {
        clearTimeout(countTimer);
        countTimer=setTimeout(wordCount,200);
      } else wordCount();
    }
    // DOM Range stores document order and loses which end the user dragged.
    const reverseSelections = new WeakSet();
    function remember() {
      const selection = window.getSelection();
      if (!selection?.rangeCount)
        return;
      const r = selection.getRangeAt(0);
      if (visual.contains(r.startContainer) && visual.contains(r.endContainer)) {
        savedRange = r.cloneRange();
        if (!r.collapsed && selection.anchorNode===r.endContainer && selection.anchorOffset===r.endOffset)
          reverseSelections.add(savedRange);
      }
    }
    function restoreSelection() {
      visual.focus();
      const s = window.getSelection();
      const r = document.createRange();
      if (savedRange && visual.contains(savedRange.startContainer) && visual.contains(savedRange.endContainer)) {
        if (reverseSelections.has(savedRange)) {
          s.setBaseAndExtent(savedRange.endContainer,savedRange.endOffset,savedRange.startContainer,savedRange.startOffset);
          return;
        }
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
      if (dialogTrigger && (tools.contains(dialogTrigger) || dialogTrigger===blockMenu)) dialogTrigger.removeAttribute('aria-expanded');
      dialogTrigger = null;
      dialog?.remove(); dialog = null;
    }
    function placeDialog(panel, action, target) {
      const button = tools.querySelector('[data-writer-action="' + action + '"]') ||
        tools.querySelector('[data-writer-action="more"]');
      dialogTrigger = [target, button, more, formatToggle].find(el => window.LotsPopovers.visible(el, root)) || formatToggle;
      if (tools.contains(dialogTrigger) || dialogTrigger===blockMenu) {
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
      clearTimeout(countTimer);
      paragraphs=new WeakMap();
      replacePanel?.close(false);
      cancelDrawing();
      stopReading();
      syntax?.clear();
      themeObserver.disconnect();
      titleObserver.disconnect();
      blockObserver.disconnect();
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
      const sameNote = note?.id === value.id;
      replacePanel?.close(false);
      stopReading();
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
      reading = setting(value,'readFirst');
      centered = setting(value,'typewriter');
      root.classList.toggle('lon-centered',centered);
      body = String(value.body ?? '');
      language = Number(value.markupLanguage ?? value.markup_language ?? 1);
      guarded = Boolean(opts.readOnly || value.readOnly || value.is_read_only || value.trashed ||
          value.is_locked || value.encryption_applied || value.is_conflict || ![1, 2].includes(language));
      // Sync can replace the open note. An unfinished recording or drawing still belongs to it.
      if (!sameNote || guarded) {
        cancelDrawing();
        window.LotsMedia?.cancel();
      }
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
        if (!body && !guarded && prefs.start!=='Normal') {
          const heading=plain(prefs.start.toLowerCase());
          heading.append(plain('br'));
          content.replaceChildren(heading);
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
      // Android WebView can report a paragraph split as insertText with null
      // data. Only infer a break at the beginning of a new, empty block.
      const caret = getSelection();
      const newline = ['insertParagraph','insertLineBreak'].includes(event.inputType) ||
        (event.inputType === 'insertText' && event.data === null && caret?.anchorOffset === 0 &&
         caret.anchorNode?.matches?.('p,div,li') && caret.anchorNode.previousSibling &&
         caret.anchorNode.firstChild?.nodeName === 'BR');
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
      if (host==='geo.dailymotion.com' && /^\/player\/[a-zA-Z0-9_-]{1,64}\.html$/.test(url.pathname)) {
        const video=url.searchParams.get('video');
        if (/^[a-zA-Z0-9]{1,32}$/.test(video||'')) return 'https://geo.dailymotion.com'+url.pathname+'?video='+video;
      }
      const id=host==='youtu.be' ? url.pathname.slice(1) :
        ['youtube.com','m.youtube.com','youtube-nocookie.com'].includes(host) ?
          (url.pathname==='/watch' ? url.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/.exec(url.pathname)?.[1]) : '';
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
    const excluded = 'pre,code,[contenteditable=false],[data-lon-formula],[data-lon-attachment-ui]';
    function fontRuns(range) {
      const runs = [];
      const root = range.commonAncestorContainer;
      const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for (let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node) || node.parentElement.closest(excluded)) continue;
        const from = node === range.startContainer ? range.startOffset : 0;
        const to = node === range.endContainer ? range.endOffset : node.length;
        if (to > from) runs.push({node,from,to});
      }
      return runs;
    }
    function copyFormatting() {
      remember();
      const range = savedRange;
      const run = range && !range.collapsed && fontRuns(range)[0];
      const node = run?.node || (range?.collapsed && range.startContainer);
      const el = node && (node.nodeType === 3 ? node.parentElement : node);
      if (!el || !visual.contains(el) || el.closest(excluded)) {
        status.textContent = 'Select text to copy its formatting.';
        return;
      }
      const current = getComputedStyle(el);
      // Resolve emphasis and size, but never freeze the theme's text or paper colors.
      const styles = {fontFamily:current.fontFamily, fontSize:parseFloat(current.fontSize).toFixed(2)+'px',
        fontWeight:current.fontWeight, fontStyle:current.fontStyle};
      const decoration = new Set();
      for (let n=el; n && n!==visual; n=n.parentElement) {
        const css = getComputedStyle(n);
        if (!styles.color) styles.color = color(n.style.color || (n.matches('font[color]') && n.getAttribute('color')));
        if (!styles.backgroundColor) styles.backgroundColor = color(n.style.backgroundColor ||
            (n.localName==='mark' && css.backgroundColor));
        if (n.matches('li,td,th,details,blockquote')) break;
        for (const line of css.textDecorationLine.split(' ')) {
          if (line==='line-through' || line==='underline') decoration.add(line);
        }
      }
      styles.textDecoration = [...decoration].join(' ');
      copiedFormat = styles;
      status.textContent = 'Formatting copied';
    }
    // Split formatting wrappers on both sides of a selected text run. Removing
    // just an inner style cannot undo an ancestor's underline or highlight.
    function stripRunFormatting(node) {
      while (node.parentElement.matches('b,strong,i,em,u,s,strike,del,mark,font,sub,sup,span') &&
          !node.parentElement.matches('[id],[data-lon-anchor],[data-lon-image],[data-lon-resource],[dir]')) {
        const wrapper = node.parentElement;
        if (node.nextSibling) {
          const right = wrapper.cloneNode(false);
          while (node.nextSibling) right.append(node.nextSibling);
          wrapper.after(right);
        }
        wrapper.after(node);
        if (!wrapper.hasChildNodes()) wrapper.remove();
      }
    }
    function applyFont(styles, replace = false) {
      restoreSelection();
      const selection = getSelection();
      if (!selection.rangeCount || !visual.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      const range = selection.getRangeAt(0);
      if (range.collapsed) {
        const node = range.startContainer;
        if ((node.parentElement?.closest(excluded)) || node.closest?.(excluded)) return;
        nextFont = {node,offset:range.startOffset,styles:{...(atFontCaret() && nextFont.styles),...styles}};
        return;
      }
      // Format text runs separately so a selection can cross links, list
      // items and paragraphs without flattening them or touching attachments.
      const runs = fontRuns(range);
      if (!runs.length) return;
      markBody();
      for (const run of runs) {
        if (run.to < run.node.length) run.node.splitText(run.to);
        if (run.from) run.node = run.node.splitText(run.from);
        if (replace) stripRunFormatting(run.node);
        let span = run.node.parentElement;
        if (replace || span.localName !== 'span' || span.childNodes.length !== 1) {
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
      const selectionAtOpen = savedRange;
      const panel = plain('form','lon-link-dialog lon-font-dialog');
      panel.setAttribute('role','dialog');
      panel.setAttribute('aria-label','Font and size');
      dialog = panel;
      window.addEventListener('lots-privacy-change',closeDialog,{once:true});
      const family = plain('select'), size = plain('input');
      const faceLabel = plain('label','','Font'), sizeLabel = plain('label','','Size (px)');
      const sample = plain('div','lon-font-sample','Aa  The quick brown fox');
      const runs = savedRange && !savedRange.collapsed ? fontRuns(savedRange) : [];
      const anchor = runs[0]?.node || savedRange?.startContainer;
      const current = getComputedStyle(anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement || visual);
      const firstFamily = css => css.match(/^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/)?.slice(1).find(Boolean)?.trim() || '';
      const key = name => /^(?:-apple-system|system-ui|BlinkMacSystemFont)$/i.test(name) ? 'system' : name.toLowerCase();
      const active = firstFamily((atFontCaret() && nextFont.styles.fontFamily) || current.fontFamily);
      const mixed = runs.some(({node})=>key(firstFamily(getComputedStyle(node.parentElement).fontFamily)) !== key(active));
      family.append(new Option(mixed ? 'Mixed' : 'Keep current',''));
      const names = new Map([['system','System']]);
      for (const name of families) names.set(key(name),name);
      if (!mixed && validFamily(active) && !names.has(key(active))) names.set(key(active),active);
      for (const [id,name] of names) {
        const option = new Option(name,id === 'system' ? '-apple-system' : name);
        family.append(option);
        if (!mixed && id === key(active)) option.selected = true;
      }
      // Preselection is informational. A size-only edit must preserve inheritance.
      const initial = family.value;
      Object.assign(size,{type:'number',min:'8',max:'96',step:'1',placeholder:String(Math.round(parseFloat(current.fontSize)))});
      faceLabel.append(family);
      size.setAttribute('aria-label','Font size in pixels');
      family.setAttribute('aria-label','Font family');
      sizeLabel.append(size);
      const cancel = plain('button','','Cancel'), apply = plain('button','lon-add','Apply');
      cancel.type = 'button';
      cancel.onclick = () => {
        if (panel !== dialog) return;
        closeDialog();
        savedRange = selectionAtOpen;
        restoreSelection();
      };
      apply.type = 'submit';
      const choices = () => ({
        ...(family.value && family.value !== initial && {fontFamily:family.value === '-apple-system' ? family.value : familyCSS(family.value)}),
        ...(size.value && {fontSize:size.value+'px'})
      });
      panel.onchange = panel.oninput = () => {
        sample.style.fontFamily = choices().fontFamily || current.fontFamily;
        sample.style.fontSize = size.value && size.validity.valid ? size.value+'px' : current.fontSize;
        apply.disabled = !Object.keys(choices()).length || !size.validity.valid;
      };
      panel.onsubmit = event => {
        event.preventDefault();
        if (dialog !== panel || !editable || apply.disabled || !panel.checkValidity()) return;
        const styles = choices();
        closeDialog();
        savedRange = selectionAtOpen;
        applyFont(styles);
      };
      panel.append(faceLabel,sizeLabel,sample,cancel,apply);
      panel.oninput();
      if (!compact) {
        editBar.prepend(panel);
        placeDialog(panel,'font');
        family.focus({preventScroll:true});
        return;
      }
      // A touch keyboard and the native family picker both resize WKWebView.
      // Keep the controls independent of the moving toolbar and take the
      // selection handles out of the hit-test path until Apply or Cancel.
      const sheet = plain('dialog','lon-font-sheet');
      sheet.setAttribute('aria-label','Font and size');
      panel.removeAttribute('role');
      panel.tabIndex = -1;
      panel.autofocus = true;
      const steps = plain('div','lon-font-steps');
      for (const delta of [-1,1]) {
        const step = plain('button','',delta < 0 ? 'A−' : 'A+');
        step.type = 'button';
        step.setAttribute('aria-label',delta < 0 ? 'Decrease font size' : 'Increase font size');
        step.onclick = () => {
          const px = Number(size.value || size.placeholder);
          size.value = String(Math.max(8,Math.min(96,px+delta)));
          panel.oninput();
        };
        steps.append(step);
      }
      panel.append(steps);
      sheet.append(panel);
      root.append(sheet);
      if (visual.contains(document.activeElement) || document.activeElement === title)
        document.activeElement.blur();
      if (visual.contains(getSelection().anchorNode)) getSelection().removeAllRanges();
      sheet.oncancel = e => { e.preventDefault(); cancel.click(); };
      sheet.onclick = e => { if (e.target === sheet) cancel.click(); };
      detachDialog = () => { sheet.close(); sheet.remove(); };
      sheet.showModal();
      panel.focus({preventScroll:true});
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
      url.placeholder = video?'YouTube, Vimeo or Dailymotion player URL':'https://';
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
        if (video && !videoURL(href)) { error.textContent='Use an HTTPS YouTube, Vimeo or Dailymotion player link with a player ID.'; return; }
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
    function sectionForwardDelete(event) {
      if (!editable || !event.cancelable || event.defaultPrevented || isComposing || event.isComposing) return false;
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return false;
      const heading = currentSection()?.querySelector(':scope > summary');
      if (!heading?.contains(selection.anchorNode)) return false;
      const rest = selection.getRangeAt(0).cloneRange();
      rest.setEnd(heading,heading.childNodes.length);
      const tail = rest.cloneContents();
      // A sole trailing BR is the editing placeholder for an empty line.
      if (tail.textContent || tail.querySelector('img,[contenteditable=false]') ||
          tail.querySelectorAll('br').length > 1) return false;
      event.preventDefault();
      return true;
    }
    function sectionBackspace(event) {
      if (!editable || !event.cancelable || event.defaultPrevented || isComposing || event.isComposing) return false;
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return false;
      const heading = currentSection()?.querySelector(':scope > summary');
      const content = heading?.nextElementSibling;
      if (!content?.contains(selection.anchorNode)) return false;
      // Only stop at the first body position. Leave the caret and history alone.
      const start = selection.anchorNode;
      if (selection.anchorOffset && (start.nodeType === Node.TEXT_NODE ||
          lastContent(start,start.childNodes[selection.anchorOffset]))) return false;
      for (let node = start; node !== content; node = node.parentNode) {
        if (lastContent(node.parentNode,node) || node.matches?.('li,td,th,pre,[contenteditable=false]')) return false;
      }
      event.preventDefault();
      return true;
    }
    function sectionBodyReturn(event, section, selection) {
      const node = selection.anchorNode;
      const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      if (el.closest('li,table,pre,blockquote,[contenteditable=false]')) return false;
      const line = el.closest('div,p');
      if (!line || !section.contains(line)) return false;
      // Let the browser split text in the middle normally. At the very end,
      // explicitly keep the first new line inside the disclosure on both engines.
      for (let part = line; part !== section; part = part.parentNode) {
        if (lastContent(part.parentNode) !== part) return false;
      }
      const rest = selection.getRangeAt(0).cloneRange();
      rest.setEnd(line,line.childNodes.length);
      const after = rest.cloneContents();
      if (after.textContent || after.querySelector('img,input,hr,table,details,ul,ol,[contenteditable=false]') ||
          after.querySelectorAll('br').length > 1) return false;
      event.preventDefault();
      markBody();
      const target = plain('div');
      target.append(plain('br'));
      if (line.parentNode === section) line.append(target);
      else line.after(target);
      focusLineStart(target);
      updateBody();
      return true;
    }
    function sectionReturn(event) {
      if (!editable || isComposing || event.isComposing || event.defaultPrevented ||
          event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const selection = window.getSelection();
      if (!selection?.isCollapsed) return false;
      const section = currentSection();
      const heading = section?.querySelector(':scope > summary');
      if (!heading || !event.cancelable || !selection.rangeCount) return false;
      if (!heading.contains(selection.anchorNode)) return sectionBodyReturn(event,section,selection);
      event.preventDefault();
      const prefix = selection.getRangeAt(0).cloneRange();
      prefix.setStart(heading,0);
      if (!prefix.toString() && !prefix.cloneContents().querySelector('br,img')) {
        markBody();
        const above = plain('p');
        above.append(plain('br'));
        section.before(above);
        // Keep the caret inside its original formatted title run.
        remember();
        heading.scrollIntoView({block:'nearest'});
        updateBody();
        return true;
      }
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
      const suffix = selection.getRangeAt(0).cloneRange();
      suffix.setEnd(heading,heading.childNodes.length);
      let focus = content;
      if (suffix.toString()) {
        markBody();
        const moved = plain('div');
        moved.append(suffix.extractContents());
        if (content.childNodes.length === 1 && content.firstChild.nodeName === 'BR') content.replaceChildren();
        content.prepend(moved);
        focus = moved;
      }
      section.open = true;
      focusLineStart(focus);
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
        ['Violet', '#d7c6f3'], ['Red','#ffb5af'], ['Orange','#ffd2a1'], ['Gray','#d2d6dc'], ['Clear', 'transparent']
      ],
      ink: [
        ['Default', 'inherit'],
        ['Blue', '#226cb0'], ['Green', '#307c4c'], ['Red', '#c6504b'], ['Violet', '#8658b3'],
        ['Orange', '#ab641e'], ['Slate', '#697583'], ['Yellow','#b58b00'], ['Pink','#cb528c']
      ]
    };
    let sectionCounter = 0, tableCounter = 0;
    function menuNavigation(panel) {
      const items = ()=>[...panel.querySelectorAll('button:enabled')].filter(b=>!b.hidden);
      for (const choice of panel.querySelectorAll('button')) choice.setAttribute('role','menuitem');
      panel.addEventListener('keydown', event => {
        if (event.key === 'Tab') {
          const trigger = dialogTrigger;
          closeDialog(); trigger?.focus({preventScroll:true});
          return;
        }
        if (event.key==='Escape') {
          event.preventDefault(); event.stopPropagation();
          const trigger=dialogTrigger;
          closeDialog(); trigger?.focus({preventScroll:true}); return;
        }
        const choices=items();
        const index = choices.indexOf(document.activeElement);
        if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key) || index < 0) return;
        event.preventDefault(); event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        choices[next].focus();
      });
      return items();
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
      if (Object.hasOwn(formatGroups,kind)) {
        panel.setAttribute('aria-label',slashCommands.find(([action])=>action===kind)[1]);
        for (const [action,label] of formatGroups[kind]) {
          if (!allowed(action)) continue;
          const b = tool(action,label,label);
          b.onclick = () => { closeDialog(); command(action); };
          panel.append(b);
        }
      } else if (kind === 'more') {
        const context=contextualActions();
        const commands = [...context,...formatBrush,['strike','Strikethrough'],['section','Collapsible section'],
          ['internal-link','Link to note…'],['datetime','Date and time'],['behavior','Editor preferences'],...extraCommands];
        // Desktop controls hidden by the pane width stay reachable in More.
        if (!style.offsetWidth)
          commands.push(['paragraph','Paragraph style…']);
        for (const b of tools.querySelectorAll('.lon-tool')) {
          const action = b.dataset.writerAction;
          if (b.hidden || b.offsetWidth || ['more','table'].includes(action)) continue;
          commands.push([action, b.getAttribute('aria-label')]);
        }
        if (callbacks.localLink) commands.push(['local-link','Link local file or folder…']);
        if (window.notesAPI?.voice && window.LotsMedia) commands.push(['voice','Record voice memo…']);
        if (callbacks.playVideo) commands.push(['video','Video link…']);

        commands.push(['page-break','Page break'],['rtl','Right to left'],['ltr','Left to right'],
          ['heading-link','Copy heading link'],['typewriter',centered?'Turn off typewriter mode':'Typewriter mode'],
          ['read-first',setting(note,'readFirst')?'Turn off read first':'Read first by default'],['strike', 'Strikethrough'],
          ['table', tools.querySelector('[data-writer-action="table"]').title], ['divider', 'Divider'],
          ['section', 'Collapsible section'], ['formula', 'TeX formula (⇧⌘M)'], ['code', 'Code block'],
          ['datetime', 'Date and time'], ['internal-link', 'Link to note…'], ['clear-format', 'Clear formatting']);
        const groups = new Map();
        const quick = new Set([...context.map(([id])=>id),'copy-format','paste-format','strike','section','internal-link','datetime','table']);
        for (const [action,label] of new Map(commands)) {
          if (!allowed(action)) continue;
          const b = tool(action, label, label);
          const source = tools.querySelector('[data-writer-action="' + action + '"]');
          if (source?.disabled) b.disabled = true;
          b.onclick = () => { closeDialog(); command(action); };
          if (!quick.has(action)) {
            const group = ['behavior','typewriter','read-first','speak','silence','templates','arrange'].includes(action) ? 'Tools and preferences' :
              ['image','attach','voice','drawing','video','local-link','page-break','divider','formula','code','dates','times','sizes','template'].includes(action) ? 'Insert' : 'Formatting and editing';
            if (!groups.has(group)) groups.set(group,[]);
            groups.get(group).push(b);
            b.hidden=true;
          }
          panel.append(b);
        }
        for (const [name,items] of groups) {
          const toggle=tool('group',name,name+'  ▸');
          toggle.setAttribute('aria-expanded','false');
          toggle.onclick=()=>{
            const expand=toggle.getAttribute('aria-expanded')!=='true';
            for (const button of panel.querySelectorAll('[data-writer-action=group]')) {
              const open=button===toggle && expand;
              button.setAttribute('aria-expanded',String(open));
              button.textContent=button.title+(open?'  ▾':'  ▸');
              for (const child of groups.get(button.title)) child.hidden=!open;
            }
            toggle.scrollIntoView({block:'nearest'});
            if (expand) panel.scrollTop=toggle.offsetTop-panel.firstElementChild.offsetTop;
          };
          panel.append(toggle,...items);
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
        if (kind==='group-color') panel.setAttribute('aria-label','Background color');
        for (const [label, value] of palettes[kind==='group-color'?'highlight':kind]) {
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
            if (kind==='group-color') {
              const group=currentGroup();
              if (!group || !editable || guarded) return;
              group.style.backgroundColor=value==='transparent'?'':value;
            } else document.execCommand(kind === 'ink' ? 'foreColor' : 'hiliteColor', false, paint);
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
      const choices=menuNavigation(panel);
      placeDialog(panel, kind);
      // Moving focus off the iOS selection dismisses the software keyboard.
      // Its closing animation can move the trigger outside the viewport and
      // dismiss this menu too. Keep focus for touch, but allow keyboard entry.
      if (!callbacks.compactToolbar || !visual.contains(document.activeElement))
        choices[0]?.focus({preventScroll:true});
    }
    // The mobile writer uses a private WebView. Persist only preferences,
    // never text, identifiers, clipboard data or document paths.
    const preferencesKey = 'lots.editor.behavior.v1';
    function readOption(key) {
      if (window.lotsWriterPreferences?.[key] !== undefined) return window.lotsWriterPreferences[key];
      try { return localStorage.getItem(key); } catch { return null; }
    }
    function saveOption(key,value) {
      if (window.lotsWriterPreferences && callbacks.saveOption) {
        window.lotsWriterPreferences[key]=value;
        callbacks.saveOption(key,value);
      } else {
        try { localStorage.setItem(key,value); }
        catch { status.textContent='This preference applies to this session.'; }
      }
    }
    const fields = [
      ['spell','Spell check',['On','Off']],['wrap','Wrap code',['On','Off']],
      ['tags','Tag suggestions',['On','Off']],['markdown','Format Markdown as you type',['On','Off']],
      ['slash','Slash menu',['On','Off']],['sort','Move completed tasks to bottom',['Off','On']],
      ['done','Completed tasks',['Gray and strikethrough','Gray','Strikethrough','None']],
      ['start','New note body',['Normal','H1','H2','H3','H4']],
      ['image','Default image size',['Original','Small','Medium','Large']],
      ['pdf','Display PDFs',['Preview','Title']],['pdfHeight','PDF preview height',['Automatic','300','400','500','600','800','1000','1200','1600','2000']],
      ['bottom','Space below note',['Default','10','50','110','210','310','410','510','600']],
      ['width','Line length',['Default','480','560','640','720','800','960','1120','Full width']],
      ['leading','Line spacing',['Default','1','1.2','1.4','1.5','1.6','1.8','2','2.5']],
      ['paragraph','Paragraph spacing',['Default','0','5','10','15','20','25']]
    ];
    const defaults = Object.fromEntries(fields.map(([key,,options])=>[key,options[0]]));
    let prefs = {...defaults};
    try {
      const stored = JSON.parse(readOption(preferencesKey));
      for (const [key,,options] of fields) if (options.includes(stored?.[key])) prefs[key]=stored[key];
    } catch { /* Ignore obsolete preferences. */ }
    function applyPrefs() {
      visual.spellcheck = prefs.spell==='On';
      visual.dataset.wrap = prefs.wrap;
      visual.dataset.done = prefs.done;
      visual.style.paddingBottom = prefs.bottom==='Default'?'':prefs.bottom+'px';
      visual.style.maxWidth = prefs.width==='Default'?'':prefs.width==='Full width'?'none':prefs.width+'px';
      visual.style.marginInline = prefs.width==='Default'?'':'auto';
      visual.style.lineHeight = prefs.leading==='Default'?'':prefs.leading;
      visual.style.setProperty('--writing-paragraph',prefs.paragraph==='Default'?'':prefs.paragraph+'px');
      visual.style.setProperty('--lon-pdf-height',prefs.pdfHeight==='Automatic'?'none':prefs.pdfHeight+'px');
    }
    applyPrefs();
    function behaviorMenu() {
      closeDialog();
      const panel = plain('form','lon-format-menu lon-behavior');
      dialog=panel;
      panel.setAttribute('aria-label','Editor preferences');
      const controls={};
      for (const [key,title,options] of fields) {
        const label = plain('label','',title);
        const select = plain('select');
        for (const value of options) select.append(new Option(value,value));
        select.value=prefs[key]; select.name=key; controls[key]=select;
        label.append(select); panel.append(label);
      }
      const reset=plain('button','','Reset to defaults'), save=plain('button','','Save');
      reset.type='button';
      reset.onclick=()=>{ for (const [key] of fields) controls[key].value=defaults[key]; };
      panel.append(reset,save);
      panel.onsubmit=event=>{
        event.preventDefault();
        for (const [key] of fields) prefs[key]=controls[key].value;
        applyPrefs(); saveOption(preferencesKey,JSON.stringify(prefs));
        closeDialog(); attachments?.refresh(); restoreSelection();
      };
      editBar.prepend(panel);
      placeDialog(panel,'more');
    }
    const layoutKey = 'lots.editor.toolbar.v1';
    const toolbarItems = [...tools.children].filter(item=>item!==more && !item.matches('.lon-divider,.lon-depth'));
    const itemID = el=>el.dataset.writerAction || 'paragraph';
    const defaultLayout = toolbarItems.map(itemID);
    let layout = defaultLayout.slice();
    function applyLayout(ids) {
      layout = [...new Set([...ids,...defaultLayout])].filter(id=>defaultLayout.includes(id));
      const custom = layout.join() !== defaultLayout.join();
      for (const sep of tools.querySelectorAll('.lon-divider')) sep.hidden = custom;
      for (const item of toolbarItems) item.style.order = custom ? String(layout.indexOf(itemID(item))) : '';
      more.style.order = custom ? String(layout.length) : '';
    }
    try {
      const order = JSON.parse(readOption(layoutKey));
      if (Array.isArray(order)) applyLayout(order);
    } catch { /* Storage may be unavailable in a private WebView. */ }
    function arrangeTools() {
      closeDialog();
      const panel = plain('div','lon-format-menu lon-arrange-tools');
      panel.setAttribute('aria-label','Arrange toolbar');
      dialog = panel;
      editBar.prepend(panel);
      let draft = layout.slice();
      function draw() {
        const top = plain('div');
        const reset = plain('button','','Reset'), done = plain('button','','Done');
        reset.onclick = ()=>{ draft=defaultLayout.slice(); draw(); };
        done.onclick = ()=>{
          applyLayout(draft);
          saveOption(layoutKey,JSON.stringify(layout));
          closeDialog(); restoreSelection();
        };
        top.append(reset,done);
        panel.replaceChildren(top);
        for (const [index,id] of draft.entries()) {
          const row = plain('div');
          const label = toolbarItems.find(el=>itemID(el)===id).getAttribute('aria-label') || 'Paragraph style';
          row.append(plain('span','',label));
          for (const delta of [-1,1]) {
            const b = plain('button','',delta<0?'↑':'↓');
            b.setAttribute('aria-label','Move '+label+(delta<0?' up':' down'));
            b.disabled = !draft[index+delta];
            b.onclick = ()=>{
              draft.splice(index,1);
              draft.splice(index+delta,0,id);
              draw();
              panel.children[index+delta+1].scrollIntoView({block:'nearest'});
            };
            row.append(b);
          }
          panel.append(row);
        }
      }
      draw(); placeDialog(panel,'more');
    }
    function expandTemplateDates(fragment) {
      const expand = templateExpander();
      const walker = document.createTreeWalker(fragment,NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement?.closest('code,pre,[contenteditable=false]')) continue;
        node.data = expand(node.data);
      }
    }
    async function templateMenu() {
      const version = rev, original = note.id;
      const valid = ()=>note?.id===original && version===rev && editable && !guarded;
      const load = ()=>callbacks.templates ? callbacks.templates() : window.LotsTemplates.list();
      const templates = await load();
      if (!valid() || dialog) return;
      const panel = plain('div','lon-format-menu');
      dialog = panel;
      editBar.prepend(panel);
      if (!templates.length) panel.append(plain('span','','Save a note as a template first.'));
      for (const {id,title} of templates) {
        const button = plain('button','',title || 'Untitled');
        button.onmousedown = e=>e.preventDefault();
        button.onclick = async ()=>{
          button.disabled=true;
          try {
            const source = (await load()).find(item=>item.id===id);
            if (!source || !valid() || panel!==dialog) return;
            const renderer = callbacks.renderMarkdown || window.notesAPI?.renderMarkdown;
            const html = source.markupLanguage===2 ? source.body : await renderer(source.body);
            if (!valid() || panel!==dialog) return;
            const lost = new Set();
            const fragment = cleanTree(inertHTML(html),'view',lost);
            if (lost.size || fragment.querySelector('[data-lon-image],[data-lon-resource],[data-lon-href^=":/"]')) {
              status.textContent='Use New from template for files or internal references.';
              closeDialog(); return;
            }
            expandTemplateDates(fragment);
            closeDialog(); insertFragment(fragment);
          } catch { if (valid()) status.textContent='Could not insert this template.'; }
          finally { button.disabled=false; }
        };
        panel.append(button);
      }
      window.addEventListener('lots-privacy-change',closeDialog,{once:true});
      placeDialog(panel,'more');
    }
    // Local WebViews may not expose navigator.clipboard. Keep the operation
    // explicit and offer the system Copy/Paste menu on a real text field.
    function manualClipboard(label, value, insert) {
      if (dialog || !editable || guarded) return;
      const panel = plain('div','lon-formula-dialog lon-clipboard');
      panel.setAttribute('role','dialog');
      panel.setAttribute('aria-label',label);
      dialog = panel;
      const field = plain('textarea');
      field.setAttribute('aria-label',label);
      field.spellcheck = false;
      field.readOnly = !insert;
      field.value = value;
      const done = plain('button','',insert ? 'Cancel' : 'Done');
      done.onclick = ()=>{ closeDialog(); restoreSelection(); };
      panel.append(plain('strong','',label),done,field);
      if (insert) {
        const apply = plain('button','','Insert');
        apply.disabled = true;
        field.oninput = ()=>{ apply.disabled = !field.value; };
        apply.onclick = ()=>{
          const text = field.value;
          closeDialog();
          insert(text).catch(()=>{status.textContent='Could not insert Markdown.';});
        };
        panel.append(apply);
      }
      editBar.prepend(panel);
      window.addEventListener('lots-privacy-change',closeDialog,{once:true});
      placeDialog(panel,'more');
      field.focus({preventScroll:true});
      if (!insert) field.select();
    }
    async function markdownClipboard(action) {
      const generation = rev, range = savedRange?.cloneRange();
      const current = ()=>generation===rev && !guarded && editable && !dialog && range &&
        visual.contains(range.commonAncestorContainer);
      if (!current()) return;
      const clipboard = callbacks.clipboard || navigator.clipboard;
      if (action === 'copy-markdown') {
        const source = range.collapsed ? visual : range.cloneContents();
        const text = window.LotsMarkdown.fromHTML(storedHTML(source));
        try { await clipboard.writeText(text); }
        catch { if (current()) manualClipboard('Copy as Markdown',text); }
        return;
      }
      const insert = async text=>{
        if (!text || !current()) return;
        const renderer = callbacks.renderMarkdown || window.notesAPI?.renderMarkdown;
        const html = await renderer(text);
        if (!current()) return;
        const lost = new Set();
        const fragment = cleanTree(inertHTML(html),'view',lost);
        if (lost.size) {
          status.textContent='Some Markdown content cannot be inserted. Paste as plain text to preserve the source.';
          return;
        }
        if (!savedRange || savedRange.compareBoundaryPoints(Range.START_TO_START,range)!==0 ||
            savedRange.compareBoundaryPoints(Range.END_TO_END,range)!==0 ||
            (document.activeElement===visual && getSelection().rangeCount &&
              (getSelection().getRangeAt(0).compareBoundaryPoints(Range.START_TO_START,range)!==0 ||
               getSelection().getRangeAt(0).compareBoundaryPoints(Range.END_TO_END,range)!==0))) {
          status.textContent='Selection changed. Paste again where you want the text.';
          return;
        }
        savedRange = range;
        insertFragment(fragment);
      };
      let text;
      try { text = await clipboard.readText(); }
      catch { if (current()) manualClipboard('Paste Markdown here','',insert); return; }
      try { await insert(text); }
      catch { if (current()) status.textContent='Could not insert Markdown.'; }
    }
    function activeElementInNote() {
      const node = getSelection()?.anchorNode;
      const el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      return el && visual.contains(el) && !el.closest('[contenteditable=false]') ? el : null;
    }
    function moveLine(direction) {
      const selection = getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      const blocks = 'li,p,div,h1,h2,h3,h4,h5,h6,blockquote,pre,details';
      const block = node => (node.nodeType===Node.ELEMENT_NODE ? node : node.parentElement)?.closest(blocks);
      const first = block(range.startContainer), last = block(range.endContainer);
      if (!first || !last || first===visual || !visual.contains(first) || first.parentNode!==last.parentNode ||
          first.matches('details > summary + div,[data-lon-writing-tail]') || last.hasAttribute('data-lon-writing-tail')) return;
      const other = direction < 0 ? first.previousSibling : last.nextSibling;
      if (!other?.matches?.(blocks+',table') || other.hasAttribute('data-lon-writing-tail')) return;
      // Move the adjacent block around the selection. The selected DOM nodes
      // stay connected, preserving backwards selections and embedded controls.
      const {anchorNode,anchorOffset,focusNode,focusOffset} = selection;
      if (direction < 0) last.after(other);
      else first.before(other);
      selection.setBaseAndExtent(anchorNode,anchorOffset,focusNode,focusOffset);
      (direction < 0 ? first : last).scrollIntoView({block:'nearest'});
      remember(); updateBody();
    }
    // A checkbox belongs to a line, not the list containing it. Keep ordinary
    // lists intact so unchecking the format restores the same bullet or number.
    function setRowTask(row, enabled) {
      const box = checklistBox(row);
      if (enabled && !box) {
        const marker = newChecklistBox();
        row.prepend(marker);
        prepareTaskRow(row,marker);
      } else if (!enabled && box) {
        // On reopen a list-wide flag would synthesize the removed marker.
        row.parentElement.classList.remove('joplin-checklist');
        box.remove();
        row.classList.remove('checked','lon-task-row');
      }
    }
    // WebKit's native indent can create a UL beside its parent LI. Move whole
    // rows instead so nested tasks, formatting and descendants stay together.
    function selectedRows() {
      const selection = getSelection();
      if (!editable || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      function rowAt(node) {
        const el = node.nodeType===1 ? node : node.parentElement;
        if (!visual.contains(el) || el.closest('pre,summary,[contenteditable=false]')) return;
        return listItemAt(el);
      }
      const first = rowAt(range.startContainer), last = rowAt(range.endContainer);
      const list = first?.parentElement;
      if (!list?.matches('ul,ol') || last?.parentElement!==list) return;
      const previous = first.previousElementSibling;
      const parent = list.parentElement;
      return {first,last,list,previous:previous?.matches('li') ? previous : null,
        parent:parent.matches('li') && parent.parentElement.matches('ol,ul') ? parent : null};
    }
    function showDepthButtons() {
      const rows = selectedRows();
      if (rows && indent.hidden) tools.scrollLeft = 0;
      indent.hidden = outdent.hidden = !rows;
      indent.disabled = !rows?.previous;
      outdent.disabled = !rows?.parent;
    }
    function changeDepth(deeper) {
      const rows = selectedRows();
      if (!(deeper ? rows?.previous : rows?.parent)) return;
      const {first,last,list,previous,parent} = rows;
      const selection = getSelection();
      const {anchorNode,anchorOffset,focusNode,focusOffset} = selection;
      function sublist(row) {
        const tail = row.lastElementChild;
        if (tail?.localName===list.localName) return tail;
        const child = document.createElement(list.localName);
        row.append(child);
        return child;
      }
      const moved = document.createDocumentFragment();
      const after = last.nextElementSibling;
      for (let row=first; row!==after;) {
        const next = row.nextElementSibling;
        moved.append(row);
        row = next;
      }
      const destination = deeper ? sublist(previous) : parent.parentElement;
      if (deeper) destination.append(moved);
      else {
        // Keep subsequent siblings below the promoted item in reading order.
        if (after) {
          const tail = sublist(last);
          for (let row=after; row;) {
            const next = row.nextElementSibling;
            tail.append(row);
            row = next;
          }
        }
        parent.after(moved);
        if (!list.children.length) list.remove();
      }
      selection.setBaseAndExtent(anchorNode,anchorOffset,focusNode,focusOffset);
      remember();
      updateBody();
      reflect();
    }

    // Native list toggles can leave the noneditable checkbox outside the
    // new list, or merge a plain row into an adjacent Joplin checklist.
    function convertTaskRows(action) {
      const selected = selectedRows();
      if (!selected) return false;
      const {first,last,list} = selected;
      const rows = [];
      for (let row=first; row; row=row.nextElementSibling) {
        rows.push(row);
        if (row===last) break;
      }
      if (!rows.some(checklistBox)) return false;
      const selection = getSelection();
      const {anchorNode,anchorOffset,focusNode,focusOffset} = selection;
      const kind = action==='numbers' ? 'ol' : 'ul';
      if (list.localName!==kind) {
        const replacement = plain(kind);
        const rest = list.cloneNode(false);
        if (rest.matches('ol')) rest.start = list.start+[...list.children].indexOf(last)+1;
        while (last.nextSibling) rest.append(last.nextSibling);
        list.after(replacement);
        if (rest.children.length) replacement.after(rest);
        replacement.append(...rows);
        if (!list.children.length) list.remove();
      }
      for (const row of rows) if (checklistBox(row)) setRowTask(row,false);
      const limit = (node,offset)=>Math.min(offset,node.length??node.childNodes.length);
      if (visual.contains(anchorNode) && visual.contains(focusNode))
        selection.setBaseAndExtent(anchorNode,limit(anchorNode,anchorOffset),focusNode,limit(focusNode,focusOffset));
      else focusLineStart(first);
      remember(); updateBody(); reflect();
      return true;
    }
    function selectedListTasks(range) {
      const first = listItemAt(range.startContainer), last = listItemAt(range.endContainer);
      const atList = node=>node.matches?.('ul,ol');
      if ((!first && !atList(range.startContainer)) || (!last && !atList(range.endContainer)) ||
          (first===last && !atList(range.commonAncestorContainer))) return false;
      // intersectsNode(li) also matches every ancestor of a selected child.
      // Only include items whose own label intersects the selection.
      const rows = [...visual.querySelectorAll('li')].filter(row => {
        if (!range.intersectsNode(row) || row.closest('pre,summary,[contenteditable=false]')) return false;
        const label = document.createRange();
        label.selectNodeContents(row);
        const nested = row.querySelector(':scope > ul,:scope > ol');
        if (nested) label.setEndBefore(nested);
        return range.compareBoundaryPoints(Range.END_TO_START,label)<0 &&
          range.compareBoundaryPoints(Range.START_TO_END,label)>0;
      });
      if (!rows.length) return false;
      const enable = rows.some(row=>!checklistBox(row));
      for (const row of rows) setRowTask(row,enable);
      remember(); updateBody(); reflect();
      return true;
    }

    // Shift+Return and pasted HTML can put several lines in one list item.
    // Extract the active run only, retaining formatted nodes and nested lists.
    function checklistLine(el, range, row, restore) {
      const block = el.closest('p,div,li,h1,h2,h3,h4,h5,h6,blockquote,td,th');
      if (!block || !visual.contains(block)) return false;
      // WebKit can keep a soft break inside a bold or colored span. Split
      // only the inline wrappers, keeping the original text nodes for the caret.
      const origin = range.startContainer;
      if (origin.nodeType===Node.TEXT_NODE && block!==visual) {
        for (const br of block.querySelectorAll('br')) {
          if (br.parentElement===block || br.closest('[contenteditable=false]')) continue;
          let wrapper=br.parentElement;
          while (wrapper!==block && wrapper.matches('strong,b,em,i,u,s,span,font,sub,sup,mark,code,a'))
            wrapper=wrapper.parentElement;
          if (wrapper!==block) continue;
          while (br.parentElement!==block) {
            const before=br.parentElement, after=before.cloneNode(false);
            after.removeAttribute('id');
            while (br.nextSibling) after.append(br.nextSibling);
            before.after(br);
            if (after.hasChildNodes()) br.after(after);
            if (!before.hasChildNodes()) before.remove();
          }
        }
      }
      const nodes = [...block.childNodes];
      const boundary = n=>n?.matches?.('br,ul,ol,p,div,blockquote,details,pre,table,hr,h1,h2,h3,h4,h5,h6');
      let at = range.startOffset;
      if (origin!==block) {
        at = nodes.findIndex(n=>n.contains(origin));
        if (at<0 || boundary(nodes[at])) return false;
      }
      let start=at, end=at;
      while (start>0 && !boundary(nodes[start-1])) start--;
      while (end<nodes.length && !boundary(nodes[end])) end++;
      const previous = nodes[start-1], next = nodes[end];
      if (!range.collapsed && range.comparePoint(block,end)<0) return false;
      if (row && block===row && !previous) return false;
      if (row && block!==row && block.matches('p,div') && block.parentNode===row &&
          !block.previousSibling && !previous) return false;
      const container = block===visual || block.matches('li,blockquote,td,th,details > summary + div');
      if (!row && !container && !previous && !next) return false;
      if (!container && !previous && end===0 && nodes.length===1) return false;
      const run=nodes.slice(start,end);
      if (run.some(n=>n.matches?.('input') || n.querySelector?.('input'))) return false;
      const list=plain('ul','joplin-checklist'), item=plain('li');
      list.append(item);
      if (container) {
        block.insertBefore(list,nodes[start] || null);
      } else {
        block.after(list);
        if (next) {
          const after=block.cloneNode(false);
          after.removeAttribute('id');
          after.append(...nodes.slice(end+(next.matches('br') ? 1 : 0)));
          if (after.childNodes.length) list.after(after);
        }
      }
      item.append(...run);
      if (previous?.matches('br')) previous.remove();
      if (next?.matches('br')) next.remove();
      if (!container && !block.childNodes.length) block.remove();
      setRowTask(item,true);
      restore(item);
      normalizeTaskCaret();
      return true;
    }
    // UpNote applies list tools to the current line, but inserts an empty
    // quote or code block at the caret when there is no selection.
    function paragraphAction(action) {
      const selection = getSelection();
      if (!selection?.rangeCount || (!selection.isCollapsed && action!=='checklist')) return false;
      const el = activeElementInNote();
      if (!el || el.closest('summary,pre,[contenteditable=false]') ||
          (action!=='checklist' && el.closest('blockquote'))) return false;
      const range = selection.getRangeAt(0);
      if (!range.collapsed) {
        if (selectedListTasks(range)) return true;
        const blocks='p,div,li,h1,h2,h3,h4,h5,h6,blockquote,td,th';
        const owner=node=>(node.nodeType===3 ? node.parentElement : node)?.closest(blocks);
        if (owner(range.startContainer)!==owner(range.endContainer)) return false;
      }
      const originalNode = range.startContainer, offset = range.startOffset;
      const row = el.closest('li');
      const restore = target=>{
        if (target.contains(originalNode)) selection.collapse(originalNode,Math.min(offset,originalNode.length??originalNode.childNodes.length));
        else focusLineStart(target);
        remember(); updateBody(); reflect();
      };
      if (action==='checklist' && checklistLine(el,range,row,restore)) return true;
      if (row && action==='checklist') {
        const existing = checklistBox(row);
        if (!existing || !row.parentElement.matches('ul.joplin-checklist') ||
            row.parentElement.closest('li') || row.querySelector('ul,ol')) {
          setRowTask(row,!existing);
          restore(row);
          normalizeTaskCaret();
          return true;
        }
        const list = row.parentElement;
        const later = list.cloneNode(false);
        if (later.matches('ol')) later.start = list.start+[...list.children].indexOf(row)+1;
        while (row.nextSibling) later.append(row.nextSibling);
        existing.remove();
        const normal = plain('div');
        normal.append(...row.childNodes);
        list.after(normal);
        if (later.children.length) normal.after(later);
        row.remove();
        if (!list.children.length) list.remove();
        restore(normal);
        return true;
      }
      if (row) return false;
      const line = el.closest('div,p,h1,h2,h3,h4,h5,h6');
      if (!line || !visual.contains(line) || line===visual || line.matches('details > summary + div') ||
          line.querySelector('p,div,li,table,details,pre,blockquote,hr,[contenteditable=false]')) return false;
      if (action==='checklist') {
        const list = plain('ul','joplin-checklist'), item = plain('li'), box = newChecklistBox();
        item.append(box,...line.childNodes);
        prepareTaskRow(item,box);
        list.append(item); line.replaceWith(list);
        restore(item);
        if (selection.anchorNode===item) normalizeTaskCaret();
        return true;
      }
      if (line.closest('td,th')) return false;
      const block = plain(action==='quote'?'blockquote':'pre');
      block.append(plain('br'));
      const rest=range.cloneRange();
      rest.setEnd(line,line.childNodes.length);
      const suffix = rest.extractContents();
      line.after(block);
      if (suffix.textContent || suffix.querySelector('img,input')) {
        const next=plain('div');
        next.append(suffix);
        block.after(next);
      } else if (!block.nextSibling) {
        const next=plain('p');
        next.append(plain('br'));
        block.after(next);
      }
      if (!line.textContent && !line.querySelector('img,input')) line.remove();
      focusLineStart(block); updateBody(); reflect();
      return true;
    }
    function groupLines(action) {
      const selection=getSelection();
      if (selection.isCollapsed || !selection.rangeCount) return false;
      const range=selection.getRangeAt(0);
      const block=node=>(node.nodeType===3 ? node.parentElement : node)?.closest('p,div,h1,h2,h3,h4,h5,h6');
      const start=block(range.startContainer), end=block(range.endContainer);
      if (!start || !end || start===end || start===visual || start.parentNode!==end.parentNode ||
          start.closest('li,table,summary,pre,[contenteditable=false]') || !visual.contains(start)) return false;
      const lines=[];
      for (let line=start;line;line=line.nextSibling) {
        if (line.nodeType===3 && !line.textContent.trim()) continue;
        if (!line.matches?.('p,div,h1,h2,h3,h4,h5,h6') ||
            line.querySelector('table,ul,ol,[contenteditable=false],input,details,pre,hr,img,a,[data-lon-image]')) return false;
        lines.push(line);
        if (line===end) break;
      }
      if (lines.at(-1)!==end) return false;
      let target;
      if (action==='quote') {
        target=plain('blockquote');
        start.before(target);
        target.append(...lines);
      } else if (action==='code' || action==='inline-code') {
        // Only flatten an entire multiline selection, never discard the
        // unselected ends of its first and last paragraph.
        const before=range.cloneRange(), after=range.cloneRange();
        before.setStart(start,0); before.setEnd(range.startContainer,range.startOffset);
        after.setStart(range.endContainer,range.endOffset); after.setEnd(end,end.childNodes.length);
        if (before.toString() || after.toString()) return false;
        target=plain(action==='code'?'pre':'code','',lines.map(line=>line.innerText).join('\n'));
        start.before(target);
        for (const line of lines) line.remove();
      } else return false;
      selection.selectAllChildren(target);
      remember(); updateBody(); reflect();
      return true;
    }
    function inlineCode() {
      const el = activeElementInNote();
      if (!el || el.closest('pre')) return;
      const selection = getSelection(), range = selection.getRangeAt(0);
      const current = el.closest('code');
      if (current && current.contains(selection.focusNode)) {
        const end = document.createRange();
        end.setStartAfter(current);
        current.replaceWith(...current.childNodes);
        selection.removeAllRanges(); selection.addRange(end);
      } else {
        if (range.cloneContents().querySelector('p,div,li,ul,ol,input,table,details,pre,[contenteditable=false]')) return;
        const code = plain('code');
        if (!range.collapsed) code.append(range.extractContents());
        else code.append(plain('br'));
        range.insertNode(code);
        selection.collapse(code,code.firstChild?.nodeName === 'BR' ? 0 : code.childNodes.length);
      }
      remember(); updateBody(); reflect();
    }
    function toggleTask() {
      const row = activeElementInNote()?.closest('li');
      if (!row) return;
      const box = checklistBox(row);
      if (box && !box.disabled) box.click();
    }
    function command(action, button) {
      if (!allowed(action)) return;
      if (action === 'undo' || action === 'redo') return step(action);
      if (!editable)
        return;
      markBody();
      if (Object.hasOwn(formatGroups,action) || ['more','paragraph','ink','highlight'].includes(action)) {
        showFormatMenu(action);
        return;
      }
      if (action === 'copy-format') return copyFormatting();
      if (action === 'paste-format') {
        if (!copiedFormat) return;
        remember();
        return applyFont(copiedFormat,true);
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
      if (action==='list-indent' || action==='list-outdent') return changeDepth(action==='list-indent');
      if (action==='indent' && selectedRows()?.previous) return changeDepth(true);
      if (action==='outdent' && selectedRows()?.parent) return changeDepth(false);
      const paint = /^paint-(ink|highlight)-(\d+)$/.exec(action);
      if (paint) {
        const value = palettes[paint[1]][Number(paint[2])]?.[1];
        if (!value) return;
        document.execCommand(paint[1]==='ink'?'foreColor':'hiliteColor',false,value==='inherit'?getComputedStyle(visual).color:value);
        remember(); updateBody(); reflect(); return;
      }
      if (action === 'replace') return replacePanel?.open(true);
      if (action === 'speak') return startReading();
      if (action === 'silence') return stopReading();
      if (action === 'drawing') return drawAttachment();
      if (action === 'behavior') return behaviorMenu();
      if (action === 'arrange') return arrangeTools();
      if (action === 'templates') return templateMenu().catch(()=>{status.textContent='Templates unavailable.';});
      if (action === 'copy-markdown' || action === 'paste-markdown') return markdownClipboard(action);
      if (action === 'line-break') {
        document.execCommand('insertLineBreak');
        remember(); updateBody(); return;
      }
      if (['bullets','numbers'].includes(action) && convertTaskRows(action)) return;
      if (['checklist','quote','code'].includes(action) && paragraphAction(action)) return;
      if (['inline-code','quote','code'].includes(action) && groupLines(action)) return;
      if (action === 'inline-code') return inlineCode();
      if (action === 'move-up' || action === 'move-down') return moveLine(action==='move-up'?-1:1);
      if (action === 'toggle-task') return toggleTask();
      if (action === 'unlink-all') {
        const selection = getSelection();
        const range = selection.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
        for (const link of visual.querySelectorAll('a[data-lon-href]')) {
          if ((!range || range.intersectsNode(link)) && !link.closest('[contenteditable=false],[data-lon-attachment-ui]') && !link.querySelector('img,[data-lon-image]') &&
              !link.dataset.lonHref.startsWith(':/')) link.replaceWith(...link.childNodes);
        }
        remember(); updateBody(); reflect(); return;
      }
      if (action === 'quote' && currentGroup()?.matches('blockquote')) return removeGroup();
      if (action === 'internal-link') {
        chooseNoteLink().catch(error => {
          if (note)
            status.textContent = error?.message || 'Could not open the note picker.';
        });
        return;
      }
      if (action==='copy-block' || action==='cut-block') return copyBlock(action==='cut-block');
      if (action==='group-color') return showFormatMenu('group-color');
      if (action==='continue-list' || action==='restart-list') {
        const list=activeElementInNote()?.closest('li')?.parentElement;
        if (!list?.matches('ol')) return;
        const previous=listAbove(list);
        if (action==='restart-list') list.removeAttribute('start');
        else if (previous) {
          const next=previous.start+previous.querySelectorAll(':scope > li').length;
          if (next>999999) { status.textContent='Number too large.';return; }
          list.start=next;
        } else return;
        remember(); updateBody(); return;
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
          block.dataset.lonAnchor ||= 'section-'+(crypto.randomUUID?.() ||
            Array.from(crypto.getRandomValues(new Uint8Array(16)), byte=>byte.toString(16).padStart(2,'0')).join(''));
          const link=':/'+note.id+'#'+block.dataset.lonAnchor;
          if (callbacks.copyHeading) callbacks.copyHeading(link);
          else if (!navigator.clipboard?.writeText) status.textContent='Could not copy heading link.';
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
      if (action === 'datetime' || /^date-[0-9]$/.test(action)) {
        const date = dateChoices()[action==='datetime' ? 2 : Number(action.slice(5))];
        document.execCommand('insertText', false, date);
        remember();
        updateBody();
        return;
      }
      if (action === 'voice') {
        const source=note.id;
        window.LotsMedia.record(root,source,()=>note?.id===source && !guarded,insertAttachment,status);
        return;
      }
      if (action === 'attach' || action === 'image') {
        callbacks.onAttach?.(action);
        return;
      }
      if (action === 'table' || /^table-([2-9]|10)$/.test(action)) {
        const size = Number(action.split('-')[1]) || 0;
        // A narrow toolbar offers Table inside More. Anchor to the visible
        // launcher when the original button is in overflow.
        const anchor = [button, more].find(b => b && window.LotsPopovers?.visible(b,root));
        if (tableEditor?.showSelectionOptions(anchor)) return;
        const f = document.createDocumentFragment(), table = plain('table');
        const tr = (size ? table.createTBody() : table.createTHead()).insertRow();
        const token = String(++tableCounter);
        table.dataset.lonNewTable = token;
        for (let i = 0; i < (size || 2); i++) {
          const c = plain(size ? 'td' : 'th');
          c.append(plain('br'));
          tr.append(c);
        }
        const body = table.tBodies[0] || table.createTBody();
        for (let i = 0; i < (size ? size-1 : 2); i++) {
          const row = body.insertRow();
          for (let j = 0; j < (size || 2); j++)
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
        superscript:['superscript'], subscript:['subscript'], indent:['indent'], outdent:['outdent'],
        left:['justifyLeft'], right:['justifyRight'], center:['justifyCenter'], justify:['justifyFull'],
        quote:['formatBlock','blockquote'], body:['formatBlock','p'],
        'clear-format': ['removeFormat'],
        code: ['formatBlock', 'pre'],
        bullets: ['insertUnorderedList'],
        numbers: ['insertOrderedList']
      };
      const chosen = /^h[1-6]$/.test(action) ? ['formatBlock',action] : cmds[action];
      if (!chosen)
        return;
      document.execCommand(chosen[0], false, chosen[1] || null);
      remember();
      updateBody();
      reflect();
    }
    function selectionChanged() {
      if (dialog?.dataset.kind==='completion' && !dialog.atCaret()) closeDialog();
      if (nextFont && !atFontCaret()) nextFont = null;
      if (!note || !editable || !visual.contains(document.activeElement)) return;
      if (!changingChecklist && !isComposing) normalizeTaskCaret();
      remember();
      reflect();
    }
    function reflect() {
      if (!editable || !visual.contains(window.getSelection()?.anchorNode))
        return;
      showDepthButtons();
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
      positionBlockMenu();
      if (group) {
        const label = {pre:'Remove code block',blockquote:'Remove quote',details:'Ungroup section'}[group.localName];
        blockMenu.title = {pre:'Code block options',blockquote:'Quote options',details:'Section options'}[group.localName];
        blockMenu.setAttribute('aria-label',blockMenu.title);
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
      if (dialog && !dialog.contains(e.target) && !e.target.closest('.lon-tools,.lon-block-options,.lon-font-sheet'))
        closeDialog();
    });
    title.addEventListener('focus',()=>{indent.hidden = outdent.hidden = true;});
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
      // Mobile keyboards can commit the complete shortcut in one input.
      if (inlineShortcut(event)) return;
      if (event.inputType === 'insertText' && /[ \u00a0]$/.test(event.data) && lineShortcut(event,true)) return;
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
      const row=box.closest('li');
      row?.classList.toggle('checked', box.checked);
      if (row && prefs.sort==='On' && row.parentElement.matches('ol,ul')) {
        const list=row.parentElement;
        if (box.checked) list.append(row);
        else {
          const firstDone=[...list.children].find(item=>item.matches('li.checked'));
          if (firstDone) list.insertBefore(row,firstDone);
        }
      }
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
    visual.addEventListener('contextmenu', e=>{
      if (compact || !editable || e.defaultPrevented || e.target.closest('table,a,button,[contenteditable=false]')) return;
      const selection = getSelection();
      if (!selection?.rangeCount || !visual.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      if (selection.isCollapsed && !e.target.closest('ol,details,blockquote,pre,h1,h2,h3,h4,h5,h6')) return;
      if (selection.isCollapsed && !e.target.contains(selection.anchorNode)) selection.collapse(e.target,0);
      remember();
      const actions=contextualActions();
      if (selection.isCollapsed && !actions.length) return;
      e.preventDefault(); closeDialog();
      const panel = plain('div','lon-format-menu');
      dialog = panel;
      editBar.prepend(panel);
      const choices = selection.isCollapsed ? actions : [...actions,['copy','Copy'],['cut','Cut'],...formatGroups.format,['ink','Text color'],['highlight','Highlight'],
        ['link','Add a link'],['inline-code','Inline code'],['section','Collapsible section'],['clear-format','Remove formatting']];
      if (!selection.isCollapsed && window.LotsMarkdown) choices.splice(1,0,['copy-markdown','Copy as Markdown']);
      if (callbacks.renderMarkdown || window.notesAPI?.renderMarkdown) choices.push(['paste-markdown','Paste from Markdown']);
      if (speech && utterance) choices.push(speaking ? ['silence','Stop speaking'] : ['speak','Start speaking']);
      for (const [action,label] of choices) {
        const button=tool(action,label,label);
        button.onmousedown=event=>event.preventDefault();
        button.onclick=()=>{
          closeDialog(); restoreSelection();
          if (action==='cut' || action==='copy') document.execCommand(action);
          else command(action);
        };
        panel.append(button);
      }
      detachDialog=window.LotsPopovers.attach(panel,scroll,{boundary:root,dismiss:closeDialog,point:{x:e.clientX,y:e.clientY}});
    });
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
      // When WebKit joins two rows it materializes their computed color
      // and strike as inline styles. Strip only our temporary completion
      // decoration before the native edit. Repaint even if it was canceled.
      if (event.type!=='input' && !range.collapsed && row!==listItemAt(range.endContainer) &&
          visual.contains(range.commonAncestorContainer)) {
        const painted = [...visual.querySelectorAll('[data-lon-done]')].filter(el=>range.intersectsNode(el));
        if (painted.length) {
          for (const el of painted) el.removeAttribute('data-lon-done');
          const generation = rev;
          requestAnimationFrame(()=>{ if (generation===rev) paintTaskLabels(visual); });
        }
        return false;
      }
      if (!row || !visual.contains(row) || listItemAt(range.endContainer) !== row ||
          !row.parentElement?.matches('ul,ol')) return false;
      const marker = checklistBox(row);
      if (!marker && !(event.type === 'input' && row.classList.contains('lon-task-row'))) return false;
      if (marker && range.collapsed && event.type!=='input' &&
          (event.inputType==='deleteContentBackward' || event.key==='Backspace')) {
        if (emptyChecklistRow(row) && row.parentElement.parentElement.matches('li')) {
          event.preventDefault();
          markBody(); changeDepth(false); return true;
        }
        if (row.querySelector('ul,ol')) {
          const start=range.cloneRange();
          start.setStartAfter(marker);
          if (!start.toString() && !start.cloneContents().querySelector('br,img,input,hr,table,ul,ol,[contenteditable=false]')) {
            event.preventDefault();
            markBody(); setRowTask(row,false); focusLineStart(row); updateBody(); reflect(); return true;
          }
        }
      }
      // Don't turn a row containing a nested list, attachment or second
      // control into a blank paragraph when its label is deleted.
      if (row.querySelector('ul,ol,table,hr,[data-lon-image],[data-lon-formula],[data-lon-resource],[data-lon-attachment-ui]') ||
          row.querySelectorAll('input').length > (marker ? 1 : 0)) return false;
      // Removing the label leaves an editable empty task. Only a separate
      // Backspace at the row boundary removes its checklist formatting.
      if (event.type==='input') {
        if (marker) return false;
        // Some iOS deletions include the non-editable checkbox even when
        // only the label was selected. Restore it before serializing the row.
        const box = newChecklistBox();
        box.checked = row.classList.contains('checked');
        box.toggleAttribute('checked',box.checked);
        row.prepend(box);
        prepareTaskRow(row,box);
        if (emptyChecklistRow(row)) focusTaskEnd(row);
        else normalizeTaskCaret();
        remember(); updateBody(event); reflect();
        return true;
      }
      if (!range.collapsed && !emptyChecklistRow(row) && range.toString()===row.textContent &&
          (event.key==='Delete' || event.key==='Backspace' || /^deleteContent(Backward|Forward)$/.test(event.inputType))) {
        event.preventDefault();
        markBody();
        row.replaceChildren(marker,plain('br'));
        focusTaskEnd(row);
        updateBody(); reflect();
        return true;
      }
      if (!emptyChecklistRow(row)) {
        if (!range.collapsed ||
            !(event.inputType==='deleteContentBackward' || event.key==='Backspace')) return false;
        const prefix=range.cloneRange();
        prefix.setStart(row,0);
        if (prefix.toString() || prefix.cloneContents().querySelector('br')) return false;
        event.preventDefault();
        remember(); markBody();
        return paragraphAction('checklist');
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
    // Keep the row that owns the label and its children intact. In WebKit
    // splitting at either edge can transfer the marker or children to a blank row.
    function insertSiblingAtEdge(row, box, range) {
      if (!range.collapsed) return false;
      const nested = row.querySelector(':scope > ul,:scope > ol');
      if ((!box && !nested) || emptyChecklistRow(row)) return false;
      const prefix = range.cloneRange(), suffix = range.cloneRange();
      if (box) prefix.setStartAfter(box);
      else prefix.setStart(row,0);
      if (nested) {
        if (range.comparePoint(row,[...row.childNodes].indexOf(nested))<0) return false;
        suffix.setEndBefore(nested);
      } else suffix.setEnd(row,row.childNodes.length);
      const empty = part=>!part.toString() &&
        !part.cloneContents().querySelector('br,img,table,hr,input,[contenteditable=false]');
      const above = empty(prefix);
      if (!above && !empty(suffix)) return false;
      markBody();
      const sibling = plain('li');
      if (box) setRowTask(sibling,true);
      else sibling.append(plain('br'));
      if (above) row.before(sibling);
      else row.after(sibling);
      focusLineStart(sibling);
      normalizeTaskCaret();
      return true;
    }
    // Forward Delete must never consume another row's checkbox or append
    // unchecked content to a completed label. Remove a blank separator if
    // present, otherwise move to the next label without changing either.
    function protectListBoundary(event) {
      if (!editable || !event.cancelable || event.defaultPrevented || changingChecklist ||
          isComposing || event.isComposing || event.target!==visual) return false;
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return false;
      const row = activeElementInNote()?.closest('li');
      if (!row) return false;
      const next = row.nextElementSibling;
      if (!next?.matches('li') || (!checklistBox(row) && !checklistBox(next))) return false;
      const suffix = selection.getRangeAt(0).cloneRange();
      suffix.setEnd(row,row.childNodes.length);
      const rest = suffix.cloneContents();
      if (rest.textContent || rest.querySelector('img,table,ul,ol,hr,input,[contenteditable=false]') ||
          rest.querySelectorAll('br').length>1) return false;
      event.preventDefault();
      if (emptyChecklistRow(row)) {
        markBody(); row.remove(); focusLineStart(next); normalizeTaskCaret(); updateBody();
      } else if (emptyChecklistRow(next) && !checklistBox(next)) {
        markBody(); next.remove(); updateBody();
      } else {
        focusLineStart(next); normalizeTaskCaret();
      }
      remember(); reflect();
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
      if (!row.parentElement?.matches('ul,ol')) return false;
      if (emptyChecklistRow(row) && row.parentElement.parentElement.matches('li')) {
        event.preventDefault();
        markBody(); changeDepth(false); return true;
      }
      if (insertSiblingAtEdge(row,box,range)) {
        event.preventDefault();
        remember(); updateBody(); reflect(); return true;
      }
      if (!box) return false;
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
    function listAbove(list) {
      for (let item=list?.previousElementSibling;item;item=item.previousElementSibling)
        if (item.matches('ol')) return item;
      return null;
    }
    function contextualActions() {
      const node=savedRange?.startContainer;
      const el=node?.nodeType===3 ? node.parentElement : node;
      if (!el || !visual.contains(el)) return [];
      const result=[];
      if (el.closest('h1,h2,h3,h4,h5,h6')) result.push(['heading-link','Copy heading link']);
      const list=el.closest('li')?.parentElement;
      if (list?.matches('ol')) {
        if (listAbove(list)) result.push(['continue-list','Continue from the list above']);
        if (list.start!==1) result.push(['restart-list','Restart at 1']);
      }
      const group=currentGroup();
      if (group) {
        const name={blockquote:'quote',pre:'code block',details:'section'}[group.localName];
        if (name!=='code block') result.push(['group-color','Background color']);
        result.push(['copy-block','Copy '+name],['cut-block','Cut '+name],['ungroup',ungroup.textContent]);
      }
      return result;
    }
    async function copyBlock(cut) {
      const group=currentGroup(), version=rev;
      if (!group) return;
      const source=plain('div');
      source.append(group.cloneNode(true));
      const html=storedHTML(source), text=group.textContent;
      const clipboard=callbacks.clipboard || navigator.clipboard;
      try {
        await clipboard.write([new ClipboardItem({
          'text/html':new Blob([html],{type:'text/html'}),
          'text/plain':new Blob([window.LotsInspector?.paragraphsOf(inertHTML(html)).join('\n') || text],{type:'text/plain'})
        })]);
      } catch {
        if (version===rev && visual.contains(group)) {
          // Keep the original intact if the host requires a native clipboard gesture.
          visual.focus();
          const range=document.createRange();
          range.selectNode(group);
          getSelection().removeAllRanges(); getSelection().addRange(range);
          status.textContent='Use the system '+(cut?'Cut':'Copy')+' command on the selected block.';
        }
        return;
      }
      if (!cut || version!==rev || !editable || guarded || !visual.contains(group)) return;
      source.replaceChildren(group.cloneNode(true));
      if (storedHTML(source)!==html) { status.textContent='Block changed while copying. Original kept.'; return; }
      markBody();
      const after=plain('p');
      after.append(plain('br'));
      group.replaceWith(after);
      focusLineStart(after);
      updateBody(); reflect();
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
      const exit = !event.shiftKey && (event.metaKey || event.ctrlKey);
      event.preventDefault();
      event.stopPropagation();
      insertCodeBreak(pre, exit);
      return true;
    }
    function formatKey(e) {
      if (!editable || e.defaultPrevented || e.isComposing || isComposing || e.target !== visual ||
          e.keyCode === 229 || !activeElementInNote()) return false;
      const el = activeElementInNote();
      let action;
      if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey && !el.closest('table')) {
        if (el.closest('li')) action = e.shiftKey ? 'outdent' : 'indent';
        else if (el.closest('pre') && !e.shiftKey) {
          e.preventDefault(); markBody();
          const range = getSelection().getRangeAt(0).cloneRange();
          range.collapse(true);
          range.setStart(el.closest('pre'),0);
          const column = range.toString().split('\n').at(-1).length;
          document.execCommand('insertText',false,' '.repeat(4-column%4));
          remember(); updateBody(); return true;
        }
      } else if (e.metaKey || e.ctrlKey || (compact && /Android/i.test(navigator.userAgent) && e.altKey && !e.metaKey && !e.ctrlKey &&
          (/^Digit[0-8]$/.test(e.code) || ['KeyX','KeyC','KeyV','KeyD'].includes(e.code)))) {
        const key = e.key.toLowerCase();
        const digit = /^Digit[0-9]$/.test(e.code) ? Number(e.code.slice(-1)) : -1;
        if (e.altKey && ((digit >= 0 && digit <= 8) || e.code==='KeyX')) {
          const index = digit<0 ? 0 : digit;
          const labels = ['Default','Red','Orange','Yellow','Green','Blue','Pink','Violet','Slate'];
          const kind = e.shiftKey ? 'highlight' : 'ink';
          const label = e.shiftKey && index === 0 ? 'Clear' : e.shiftKey && index === 8 ? 'Gray' : labels[index];
          const color = palettes[kind].find(([name])=>name===label)?.[1];
          if (!color) return false;
          e.preventDefault(); e.stopPropagation();
          markBody();
          document.execCommand(e.shiftKey ? 'hiliteColor' : 'foreColor',false,color==='inherit' ? getComputedStyle(visual).color : color);
          remember(); updateBody(); reflect(); return true;
        }
        if (e.altKey) action = e.shiftKey ? {KeyC:'code',KeyD:'date-4'}[e.code] :
          {ArrowUp:'move-up',ArrowDown:'move-down',KeyP:'page-break',KeyC:'copy-markdown',KeyV:'paste-markdown'}[e.code];
        else if (e.shiftKey) action = {x:'strike',l:'left',e:'center',r:'right',j:'justify',u:'quote',
          c:'inline-code',h:'divider',y:'video',d:'date-3',o:'image'}[key] ||
          {Digit9:'toggle-task',Semicolon:'subscript',Quote:'superscript'}[e.code];
        else if (key==='r' && replacePanel) action='replace';
        else if (digit > 0) action = ['body','h1','h2','h3','h4','h5','h6','bullets','numbers','checklist'][digit];
        else action = {t:'table',d:'datetime',o:'attach',']':'indent','[':'outdent','\\':'clear-format'}[key];
      }
      if (!action || !allowed(action) || (action==='image' && !allowed('attach'))) return false;
      e.preventDefault(); e.stopPropagation();
      remember(); command(action); return true;
    }
    function blockBoundary(event) {
      if (!editable || isComposing || event.isComposing || !event.cancelable || event.defaultPrevented ||
          event.target !== visual || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
      const selection = getSelection(), el = activeElementInNote();
      if (!selection?.isCollapsed || !el) return false;
      const block = el.closest('summary,blockquote,pre,td,th,li');
      if (!block) return false;
      const back = event.key === 'Backspace' || event.inputType === 'deleteContentBackward';
      const prefix = selection.getRangeAt(0).cloneRange();
      prefix.setStart(block,0);
      const first = !prefix.toString() && !prefix.cloneContents().querySelector('br,img,input,hr,table,[contenteditable=false]');
      if (back) {
        if (!first || block.matches('td,th')) return false;
        event.preventDefault();
        if (block.matches('summary')) return true;
        remember();
        if (block.matches('li')) command('outdent');
        else removeGroup();
        return true;
      }
      if (block.matches('summary,li')) return false;
      if (first && block.matches('pre,blockquote')) {
        event.preventDefault();
        markBody();
        const line = plain('p');
        line.append(plain('br'));
        block.before(line);
        remember(); block.scrollIntoView({block:'nearest'}); updateBody();
        return true;
      }
      if (block.matches('pre')) return false;
      event.preventDefault();
      markBody();
      document.execCommand('insertLineBreak');
      remember(); updateBody();
      return true;
    }
    function desktopTypingKey(event) {
      if (compact || !editable || guarded || event.defaultPrevented || event.target !== visual ||
          isComposing || event.isComposing || event.keyCode === 229 || event.metaKey ||
          event.ctrlKey || event.altKey || event.shiftKey ||
          event.key !== 'Tab') return false;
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
      return false;
    }
    function inlineShortcut(event) {
      if (prefs.markdown==='Off') return false;
      if (event.inputType !== 'insertText' || !editable || guarded || event.target !== visual ||
          event.isComposing || isComposing || !/[*_`~=$. \u00a0]$/.test(event.data)) return false;
      const selection = getSelection(), node = selection?.anchorNode;
      if (!selection?.isCollapsed || node?.nodeType !== 3 || !visual.contains(node) ||
          node.parentElement.closest('pre,code,a,[contenteditable=false]')) return false;
      const end = selection.anchorOffset;
      const text = node.data.slice(Math.max(0,end-2048),end);
      const symbol = /(\.\.\.|(?:<->|->|<-|--|\|[\^v])[ \u00a0])$/.exec(text);
      if (symbol) {
        const source = symbol[1].trimEnd();
        const value = {'...':'…','<->':'↔','->':'→','<-':'←','--':'—','|^':'↑','|v':'↓'}[source];
        node.replaceData(end-symbol[1].length,source.length,value);
        selection.collapse(node,end-source.length+1);
        updateBody(event); remember(); return true;
      }
      const match = /(?:^|[\s(])(\*\*\*|___|\*\*|__|~~|==|\$\$|`|\*|_|~)([^\s\n](?:[^\n]*?[^\s\n])?)\1$/.exec(text);
      if (!match) return false;
      const [,token,value] = match;
      if (value.startsWith(token[0]) || value.endsWith(token[0]) || value.includes(token)) return false;
      const tag = {'**':'strong',__:'strong','*':'em',_:'em','~~':'s','~':'s','==':'mark','`':'code'}[token];
      let el;
      if (token.length===3) {
        el = plain('em');
        el.append(plain('strong','',value));
      } else if (token === '$$') {
        if (!allowed('formula') || !window.LotsFormula || value.length > window.LotsFormula.limit) return false;
        try { el = window.LotsFormula.node(document,{tex:value,block:false},'view'); } catch { return false; }
      } else el = plain(tag,'',value);
      const right = node.splitText(end);
      node.deleteData(end-value.length-2*token.length,value.length+2*token.length);
      const gap = document.createTextNode('\u00a0');
      right.before(el,gap);
      selection.collapse(gap,1);
      closeDialog();
      updateBody(event);
      remember(); reflect();
      return true;
    }
    function lineShortcut(event, committed = false) {
      if (prefs.markdown==='Off') return false;
      if (!editable || guarded || event.defaultPrevented || event.target !== visual ||
          isComposing || event.isComposing || changingChecklist || changingCode ||
          event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.rangeCount) return false;
      const node = selection.anchorNode;
      if (node.nodeType !== Node.TEXT_NODE || selection.anchorOffset !== node.length || node.length > 42 ||
          !visual.contains(node) || node.parentElement.closest('table,[contenteditable=false],li,pre,code,summary,a,h1,h2,h3,h4,h5,h6')) return false;
      const enter = event.key === 'Enter' || event.inputType === 'insertParagraph';
      const text = node.data.replace(/\u00a0/g,' ');
      if (committed && !text.endsWith(' ')) return false;
      const token = committed ? text.slice(0,-1) : text;
      const fence = /^```([\w+-]{0,32})$/.exec(token);
      if (enter ? !(fence || /^(---|\*\*\*|___)$/.test(token)) :
          !/^(-|#{1,6}|>|\*|\+|\d{1,6}\.|\[[xX]?\])$/.test(token)) return false;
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
      if (block !== visual && block.matches('p,div') && !block.matches('details > summary + div')) {
        if (marker.previousSibling || (marker.nextSibling &&
            (!marker.nextSibling.matches?.('br') || marker.nextSibling.nextSibling))) return false;
        marker = block;
      }
      if (!committed) event.preventDefault();
      markBody();
      closeDialog();
      let target;
      if (enter) {
        if (fence) {
          target = plain('pre');
          if (fence[1]) target.className = 'language-'+fence[1].toLowerCase();
          marker.replaceWith(target);
        } else {
          target = plain('p');
          marker.replaceWith(plain('hr'),target);
        }
      } else if (token.startsWith('#') || token === '>') {
        target = plain(token === '>' ? 'blockquote' : 'h'+token.length);
        marker.replaceWith(target);
      } else {
        const ordered = token.endsWith('.');
        const list = plain(ordered ? 'ol' : 'ul');
        target = plain('li');
        if (ordered) list.start = Number(token.slice(0,-1));
        if (token.startsWith('[')) {
          const box = newChecklistBox();
          box.checked = token.length === 3;
          box.toggleAttribute('checked',box.checked);
          target.append(box);
          prepareTaskRow(target,box);
        }
        list.append(target);
        marker.replaceWith(list);
      }
      if (!target.hasChildNodes()) target.append(plain('br'));
      if (target.querySelector('input')) focusTaskEnd(target);
      else focusLineStart(target);
      updateBody();
      reflect();
      return true;
    }
    visual.addEventListener('keydown', e => {
      if (e.target.closest('[data-lon-attachment-ui]')) return;
      if (formatKey(e)) return;
      if ((e.key === 'Backspace' || e.key === 'Enter') && blockBoundary(e)) return;
      if (e.key === 'Backspace' && sectionBackspace(e)) return;
      if (e.key === 'Delete' && (sectionForwardDelete(e) || protectListBoundary(e))) return;
      if (desktopTypingKey(e)) return;
      if (editable && !isComposing && !e.isComposing && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) normalizeTaskCaret(e.key);
      if (e.key === 'Enter' && (sectionReturn(e) || lineShortcut(e))) return;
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
      menuFormat(action) {
        if (!editable || guarded || isComposing || dialog || !allowed(action) ||
            !visual.contains(document.activeElement) || !visual.contains(getSelection()?.anchorNode)) return;
        remember();
        if (['row-above','row-below','column-left','column-right','delete-column','delete-row','delete-table'].includes(action))
          return tableEditor?.editSelection(action);
        if (action==='expand-all' || action==='collapse-all') {
          markBody();
          for (const section of visual.querySelectorAll('details')) section.open=action==='expand-all';
          updateBody(); return;
        }
        if (action==='ungroup-section') return currentGroup()?.matches('details') && removeGroup();
        if (action==='toggle-section') {
          const section=currentSection();
          if (!section) return command('section');
          markBody(); section.open=!section.open; updateBody(); return;
        }
        command(action);
      },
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
    mount, templateExpander,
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
    revealForFind(section) { revealed.add(section); section.open=true; },
    foldAfterFind(section) { if (revealed.delete(section)) section.open=false; },
    // The visible checklist may include synthesized markers and omit hidden
    // inputs. Map each marker directly to the original inert source element.
    toggleTasks(html,changes) {
      const template = document.createElement('template');
      template.innerHTML = html;
      const sources = new WeakMap();
      const view = cleanTree(template.content,'view',undefined,undefined,sources);
      const boxes = view.querySelectorAll('input[type=checkbox]');
      let changed = false;
      for (const [index,checked] of changes) {
        const box = boxes[index], source = sources.get(box);
        if (!source) throw Error('Checklist changed. Open the note to review it.');
        if (box.checked === checked) continue;
        changed = true;
        if (source.localName === 'input') {
          source.toggleAttribute('checked',checked);
          source.closest('li')?.classList.toggle('checked',checked);
        } else {
          source.classList.toggle('checked',checked);
          if (source.hasAttribute('data-list')) source.setAttribute('data-list',checked?'checked':'unchecked');
          if (source.hasAttribute('data-checked') || source.parentElement?.hasAttribute('data-checked'))
            source.setAttribute('data-checked',String(checked));
        }
      }
      return changed ? template.innerHTML : html;
    },
    previewFragment(html) {
      return cleanTree(inertHTML(html), 'view');
    }
  });
})();
