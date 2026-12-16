// Shared, offline conversion for the desktop and iOS exporters. Never mount
// imported HTML, fetch referenced resources, or run code from the note.
(() => {
  'use strict';
  const skip = new Set('script style template iframe object embed form noscript svg math link meta canvas textarea button select'.split(' '));
  const tick = String.fromCharCode(96);
  const escape = text => text.replace(/&(?=#?\w+;)/g,'&amp;').replace(/([\\\x60*_[\]<>~$|])/g,'\\$1')
    .replace(/^( {0,3})(#{1,6}|[-+]|={2,}|-{2,})(?=\s|$)/gm,'$1\\$2')
    .replace(/^( {0,3}\d{1,9})([.)])(?=\s)/gm,'$1\\$2');
  const htmlText = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const block = value => value ? '\n\n'+value+'\n\n' : '';
  function fence(value, minimum) {
    let size = minimum;
    for (const match of value.matchAll(/\x60+/g)) size = Math.max(size, match[0].length+1);
    return tick.repeat(size);
  }
  function wrap(text, mark) {
    const core = text.trim();
    if (!core) return text;
    const at = text.indexOf(core);
    return text.slice(0,at)+mark+core+mark+text.slice(at+core.length);
  }
  function target(value, image) {
    const url = (value || '').trim();
    if (!url || /[\u0000-\u001f\u007f]/.test(url)) return '';
    if (!/^(?:https?:\/\/|:\/[0-9a-f]{32}(?:#[\w.-]+)?$)/i.test(url) &&
        (image || !/^(?:mailto:|#[\w.-]+$|lotsofnotes:\/\/(?:note|notebook)\/[0-9a-f]{32}$)/i.test(url))) return '';
    return url.replace(/[ ()<>\\"]/g, c => '%'+c.charCodeAt(0).toString(16).toUpperCase());
  }
  function fromHTML(source) {
    const template = document.createElement('template');
    template.innerHTML = source;
    // Preserve literal blank lines in code while trimming extra block boundaries.
    const literals = [];
    const token = '\u0000';
    function literal(text) { return token + (literals.push(text)-1) + token; }
    function compact(text) { return text.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g,'\n\n').trim(); }
    function restore(text) { return text.replace(/\u0000(\d+)\u0000/g, (_, index) => literals[index]); }
    function children(el, omit) {
      return Array.from(el.childNodes, child => child === omit ? '' : walk(child)).join('');
    }
    function list(el) {
      let number = Number(el.getAttribute('start') || 1);
      const out = [];
      for (const li of el.children) {
        if (li.localName !== 'li') continue;
        const prefix = el.localName === 'ol' ? (number++)+'. ' : '- ';
        const box = li.querySelector(':scope > input[type="checkbox"]');
        const task = box ? (box.checked ? '[x] ' : '[ ] ') :
          el.classList.contains('joplin-checklist') ? (li.classList.contains('checked')?'[x] ':'[ ] ') : '';
        let value = '';
        for (const node of li.childNodes) {
          if (node === box) continue;
          if (node.localName === 'ul' || node.localName === 'ol') value = value.trimEnd()+'\n'+list(node)+'\n';
          else value += walk(node);
        }
        const text = restore(compact(value)).replace(/\n/g,'\n'+' '.repeat(prefix.length));
        out.push(prefix+task+text);
      }
      return out.join('\n');
    }
    function table(el) {
      const rows = Array.from(el.rows, row => Array.from(row.cells, cell =>
        restore(compact(children(cell))).replace(/(^|[^\\])\|/g,'$1\\|').replace(/ *\n+/g,'<br>')));
      if (!rows.length) return '';
      const columns = rows.reduce((max,row) => Math.max(max,row.length),0);
      if (!columns) return '';
      rows.splice(1,0,Array(columns).fill('---'));
      return rows.map(row => '| '+row.concat(Array(columns-row.length).fill('')).join(' | ')+' |').join('\n');
    }
    function walk(node) {
      if (node.nodeType === 3) return escape(node.nodeValue.replace(/[\r\n\t\u00a0 ]+/g,' '));
      if (node.nodeType !== 1 || skip.has(node.localName) || node.hasAttribute('data-lon-attachment-ui')) return '';
      const tag = node.localName;
      // Mirror the editor's inert media links, including alternate sources.
      // No player or remote image is mounted while converting a note.
      if (tag === 'audio' || tag === 'video') {
        const links = new Map();
        for (const item of [node, ...node.querySelectorAll(':scope > source')]) {
          const url = target(item.getAttribute('src'), true);
          if (!url || links.has(url)) continue;
          const label = item.title || node.title || (tag === 'audio' ? 'Audio' : 'Video');
          links.set(url,'['+escape(label)+']('+url+')');
        }
        return links.size ? [...links.values()].join(' ') : children(node);
      }
      const storedImage = node.getAttribute('data-lon-image');
      if (tag === 'img' || (storedImage && (tag === 'span' || tag === 'a'))) {
        const id = node.getAttribute('data-resource-id');
        const src = storedImage || (/^[a-f0-9]{32}$/i.test(id || '') ? ':/'+id : node.getAttribute('src'));
        const url = target(src, true);
        const label = escape(node.getAttribute('data-lon-alt') ?? node.getAttribute('alt') ?? '');
        return url ? '!['+label+']('+url+')' : label;
      }
      const formula = window.LotsFormula?.fromNode(node) || (node.hasAttribute('data-lon-formula')
        ? {tex:node.dataset.lonFormula,block:node.dataset.lonDisplay === 'block'} : null);
      if (formula) {
        const tex = formula.tex;
        return formula.block ? block(literal('$$\n'+tex+'\n$$')) : literal('$'+tex+'$');
      }
      if (tag === 'br') return '  \n';
      if (tag === 'hr') return block('---');
      if (tag === 'input') return node.type === 'checkbox' ? (node.checked?'[x] ':'[ ] ') : '';
      if (tag === 'pre') {
        // This template is detached, so innerText would lose editor line breaks.
        const copy = node.cloneNode(true);
        for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
        const text = copy.textContent;
        const hint = /(?:^|\s)language-([\w+#-]{1,30})(?=\s|$)/i;
        const language = (hint.exec(node.className) || hint.exec(node.querySelector('code')?.className || ''))?.[1] || '';
        const marker = fence(text,3);
        return block(literal(marker+language+'\n'+text+(text.endsWith('\n')?'':'\n')+marker));
      }
      if (tag === 'code') {
        const value = node.textContent.replace(/\n/g,' ');
        const marker = fence(value,1), pad = /^[\x60 ]|[\x60 ]$/.test(value) ? ' ' : '';
        return marker+pad+value+pad+marker;
      }
      if (tag === 'ol' || tag === 'ul') return block(list(node));
      if (tag === 'table') return block(table(node));
      if (tag === 'details') {
        const summary = node.querySelector(':scope > summary');
        const heading = htmlText(summary?.textContent || '');
        return block('<details'+(node.open?' open':'')+'>\n<summary>'+heading+'</summary>\n\n'+
                     compact(children(node,summary))+'\n\n</details>');
      }
      const text = children(node);
      if (/^h[1-6]$/.test(tag)) return block('#'.repeat(Number(tag[1]))+' '+text.trim());
      if (tag === 'blockquote') return block(restore(compact(text)).split('\n').map(s=>'> '+s).join('\n'));
      if (tag === 'a') {
        const url = target(node.getAttribute('data-lon-href') || node.getAttribute('href'), false);
        return url ? '['+text+']('+url+')' : text;
      }
      if (tag === 'b' || tag === 'strong') return wrap(text,'**');
      if (tag === 'i' || tag === 'em') return wrap(text,'*');
      if (tag === 'del' || tag === 's' || tag === 'strike') return wrap(text,'~~');
      if (['mark','u','sup','sub'].includes(tag)) return '<'+tag+'>'+text+'</'+tag+'>';
      if (tag === 'span') {
        let styled = text;
        if (node.style.fontStyle === 'italic') styled = wrap(styled,'*');
        if (node.style.fontWeight === 'bold' || Number(node.style.fontWeight) >= 600) styled = wrap(styled,'**');
        return styled;
      }
      return /^(p|div|article|section|dt|dd|header|footer|figure|figcaption)$/.test(tag) ? block(text.trim()) : text;
    }
    const value = restore(compact(children(template.content)));
    return value ? value+'\n' : '';
  }
  // Read the text portions of common exports without opening referenced URLs.
  function migration(filename,source) {
    const fallback=filename.replace(/\.[^.]+$/,'');
    function documentFor(title,body) {
      if (typeof body!=='string') throw Error('This export has no readable note text.');
      const label=typeof title==='string' && title.trim() ? title : body.split('\n')[0] || fallback;
      return {title:label.replace(/[\x00-\x1f]/g,' ').trim().slice(0,255)||'Untitled',body};
    }
    if (/\.enex$/i.test(filename)) {
      if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(source)) throw Error('Unsupported XML declarations.');
      const xml=new DOMParser().parseFromString(source.replace(/<!DOCTYPE[^>]*>/i,''),'application/xml');
      if (xml.querySelector('parsererror') || xml.documentElement.localName!=='en-export') throw Error('Invalid Evernote export.');
      return [...xml.querySelectorAll('en-export > note')].map(row=>{
        const content=row.querySelector('content')?.textContent;
        if (!content) throw Error('An Evernote entry has no content.');
        const body=fromHTML(content.replace(/<en-todo\b([^>]*)\/?\s*>/gi,(_,attrs)=>
          /checked=["']true["']/i.test(attrs)?'☑ ':'☐ '));
        return documentFor(row.querySelector('title')?.textContent,body);
      });
    }
    if (/\.json$/i.test(filename)) {
      const json=JSON.parse(source);
      if (Array.isArray(json?.activeNotes)) return json.activeNotes.map(n=>documentFor(n.title,n.content));
      if (json?.isTrashed===true) return [];
      const body=Array.isArray(json?.listContent)?json.listContent.map(n=>'- ['+(n.isChecked?'x':' ')+'] '+n.text).join('\n'):json?.textContent;
      return [documentFor(json?.title,body)];
    }
    return [documentFor(fallback,/\.html?$/i.test(filename)?fromHTML(source):source)];
  }
  window.LotsMarkdown = Object.freeze({fromHTML,migration});
})();
