// Safari runs this once when the user shares a page with Lots of Notes.
var ExtensionPreprocessingJS = {
  run: function (request) {
    const blocks = [], parts = [];
    const ignored = 'script,style,noscript,template,nav,aside,footer,form,input,textarea,button,select,iframe,canvas,svg,video,audio,[hidden],[aria-hidden="true"],[contenteditable="true"],[role="navigation"],[role="dialog"]';
    const sections = new Set(['article','main','section','div','header','ol','ul','table','tr','td','dl','dt','dd']);
    const kinds = {p:'p',h1:'h1',h2:'h2',h3:'h3',h4:'h4',h5:'h4',h6:'h4',li:'li',blockquote:'quote',pre:'code'};
    let length = 0, truncated = false;
    function emit(kind, words) {
      const text = kind === 'code' ? words.trimEnd() : words.replace(/\s+/g,' ').trim();
      if (!text) return;
      const remaining = 750000 - length;
      if (remaining <= 0 || blocks.length >= 4000) { truncated = true; return; }
      const value = text.slice(0,remaining);
      if (value.length < text.length) truncated = true;
      blocks.push({kind:kind,text:value}); length += value.length;
    }
    function flush() { if (parts.length) { emit('p',parts.join('')); parts.length=0; } }
    function skipped(el) {
      if (el.matches(ignored)) return true;
      const style = getComputedStyle(el);
      return style.display === 'none' || style.visibility === 'hidden';
    }
    function textInside(el) {
      if (el.nodeType === 3) return el.nodeValue || '';
      if (el.nodeType !== 1 || skipped(el)) return '';
      if (el.localName === 'br') return '\n';
      return Array.from(el.childNodes, textInside).join('');
    }
    function collect(node) {
      if (truncated) return;
      if (node.nodeType === 3) { parts.push(node.nodeValue || ''); return; }
      if (node.nodeType !== 1 || skipped(node)) return;
      const tag = node.localName;
      if (tag === 'br') { flush(); return; }
      const kind = kinds[tag];
      if (kind) { flush(); emit(kind,textInside(node)); return; }
      if (sections.has(tag)) flush();
      for (const child of node.childNodes) collect(child);
      if (sections.has(tag)) flush();
    }
    try {
      if (location.protocol === 'https:' || location.protocol === 'http:') {
        const selection = String(window.getSelection() || '').trim();
        if (selection) for (const line of selection.split(/\n+/)) emit('p',line);
        else collect(document.querySelector('article') || document.querySelector('main,[role="main"]') || document.body);
        flush();
      }
    } catch { truncated = true; } finally {
      request.completionFunction({version:1,title:document.title||'',url:location.href,blocks:blocks,truncated:truncated});
    }
  }
};
