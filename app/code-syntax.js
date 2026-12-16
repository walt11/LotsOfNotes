// Styling lives in the document's HighlightRegistry, never in the editable HTML.
(() => {
  'use strict';
  const engine = window.hljs;
  if (!engine) return;

  const labels = {xml:'HTML / XML', ini:'INI / TOML', php:'PHP', 'python-repl':'Python REPL'};
  const languages = engine.listLanguages().map(id => [id, labels[id] || engine.getLanguage(id).name])
    .sort((a, b) => a[1].localeCompare(b[1], 'en'));
  const aliases = new Map([['plain','plaintext'], ['nohighlight','plaintext'], ['objective-c','objectivec']]);
  for (const [id] of languages) {
    aliases.set(id, id);
    for (const alias of engine.getLanguage(id).aliases || []) aliases.set(alias, id);
  }

  function language(pre) {
    const match = /(?:^|\s)language-([\w+#-]{1,30})(?=\s|$)/i;
    return (match.exec(pre.className) || match.exec(pre.querySelector('code')?.className || ''))?.[1].toLowerCase() || '';
  }

  // Short snippets frequently tie in language detection. Prefer common code
  // over shell commands such as "let" and "return" in an otherwise bare PRE.
  const candidates = ['javascript','python','json','swift','typescript','sql','xml','css','bash',
    'yaml','java','csharp','cpp','go','rust','kotlin','php','ruby','diff','vbnet'];
  const commandLine = /^[ \t]*(?:\$[ \t]+)?(git|npm|npx|node|yarn|pnpm|brew|pip3?|python3?|ruby|cargo|docker|kubectl|curl|wget|ssh|scp|rsync|sudo|apt|xcrun|xcodebuild|swift|make|bash|zsh|sh)(?=[ \t]+[^\n]|$)/m;
  function detect(text) {
    const sample = text.slice(0, 2048);
    if (/^#!.*\b(?:ba|z)?sh\b/.test(sample) || commandLine.test(sample.split('\n',1)[0])) return 'bash';
    if (/^\s*\[?\s*\{\s*"(?:[^"\\]|\\.)*"\s*:/.test(sample)) return 'json';
    if (/^\s*(?:import (?:SwiftUI|UIKit|Foundation|AppKit)\b|(?:public |private )?func \w+\s*\([^)]*\)\s*(?:->|\{))/m.test(sample)
        && !/^\s*package \w+/m.test(sample)) return 'swift';
    if (/^\s*(?:public (?:final )?class \w+|import java\.)/m.test(sample) && /\b(?:static void main|System\.out\.|java\.)/.test(sample)) return 'java';
    if (/^\s*(?:const|let|var)\s+[\w$]+\s*=/.test(sample)) return 'javascript';
    if (/^\s*(?:def \w+\s*\(.*\)\s*:|from \w+ import |print\(|if __name__|import \w+\s*$)/m.test(sample)) return 'python';
    if (/^\s*<(?:!doctype|[\w-]+[\s/>])/i.test(sample)) return 'xml';
    return engine.highlightAuto(sample, candidates).language || 'javascript';
  }

  const scopes = new Map();
  for (const [color, names] of Object.entries({
    keyword:'keyword meta selector-tag name tag',
    string:'string regexp char addition',
    number:'number literal symbol deletion',
    comment:'comment quote',
    function:'title built_in section selector-class selector-id',
    type:'type class attr attribute property variable params'
  })) {
    for (const name of names.split(' ')) scopes.set(name, color);
  }

  function tokenize(text, hint) {
    const id = aliases.get(hint) || detect(text);
    const tokens = [];
    if (id === 'plaintext') return {id, tokens};
    // The pinned Highlight.js token tree gives UTF-16 offsets without ever
    // parsing or injecting its HTML. Nested scopes override their parent.
    const result = engine.highlight(text, {language:id, ignoreIllegals:true});
    let offset = 0;
    function visit(node, color) {
      if (typeof node === 'string') {
        if (color && node.length) tokens.push([offset, offset + node.length, color]);
        offset += node.length;
        return;
      }
      const next = node.scope ? scopes.get(node.scope.split('.')[0]) : color;
      for (const child of node.children) visit(child, next);
    }
    visit(result._emitter.rootNode);
    // Shell grammars cover builtins but often leave external commands and
    // switches unstyled. Only fill gaps outside strings, comments and escapes.
    if (id === 'bash' || id === 'shell') {
      const additions = [];
      let index = 0;
      for (const m of text.matchAll(/^[ \t]*(?:\$[ \t]+)?([\w./-]+)|[ \t]+(--?[a-zA-Z][\w-]*)/gm)) {
        const end = m.index + m[0].length, start = end - (m[1] || m[2]).length;
        while (index < tokens.length && tokens[index][1] <= start) index++;
        if (tokens[index]?.[0] < end) continue;
        additions.push([start,end,m[1] ? 'function' : 'type']);
      }
      if (additions.length) tokens.push(...additions);
      tokens.sort((a,b)=>a[0]-b[0]);
    }
    return {id, tokens};
  }

  // A block can contain nested markup, multiple text nodes, and real BRs.
  // Map intervals back to those nodes without splitting them or moving the caret.
  function paint(pre, budget) {
    if (budget <= 0) return {ranges:[]};
    const hint = language(pre);
    const runs = [];
    let text = '';
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node; (node = walker.nextNode());) {
      if (node.nodeType === Node.TEXT_NODE) {
        runs.push({node, start:text.length});
        text += node.data.slice(0,65536-text.length);
      } else if (node.localName === 'br') text += '\n';
      if (text.length >= 65536) break;
    }
    if (!text.trim()) return {ranges:[]};
    const {id, tokens} = tokenize(text, hint);
    const ranges = [];
    let i = 0;
    for (const [from, to, kind] of tokens) {
      while (i < runs.length && runs[i].start + runs[i].node.length <= from) i++;
      for (let j = i; j < runs.length && runs[j].start < to; j++) {
        const {node, start} = runs[j];
        const left = Math.max(from - start, 0), right = Math.min(to - start, node.length);
        if (left >= right) continue;
        if (ranges.length >= budget) return {id,ranges};
        const range = new StaticRange({startContainer:node, startOffset:left, endContainer:node, endOffset:right});
        ranges.push([kind, range]);
      }
    }
    return {id, ranges};
  }

  function mount(visual) {
    const registry = window.CSS?.highlights;
    if (!registry || typeof Highlight !== 'function' || typeof Highlight.prototype.add !== 'function' ||
        typeof Highlight.prototype.delete !== 'function' || typeof StaticRange !== 'function') return null;
    const blocks = new Map();
    const dirty = new Set();
    let timer, count = 0;

    function remove(pre) {
      // Several writing surfaces can share one document (and one registry).
      const entry = blocks.get(pre);
      if (!entry) return;
      for (const [kind, range] of entry.ranges) {
        const name = 'lots-code-' + kind;
        const layer = registry.get(name);
        layer?.delete(range);
        if (!layer?.size) registry.delete(name);
      }
      count -= entry.ranges.length;
      blocks.delete(pre);
    }

    function refresh() {
      clearTimeout(timer);
      timer = null;
      for (const pre of blocks.keys()) if (dirty.has(pre) || !visual.contains(pre)) remove(pre);
      dirty.clear();
      for (const pre of visual.querySelectorAll('pre')) {
        if (blocks.has(pre)) continue;
        try {
          const entry = paint(pre, Math.min(4000, 8000 - count));
          blocks.set(pre, entry);
          count += entry.ranges.length;
          for (const [kind, range] of entry.ranges) {
            const name = 'lots-code-' + kind;
            let layer = registry.get(name);
            if (!layer) {
              layer = new Highlight();
              layer.priority = -1; // Keep Find and Replace above syntax colors.
              registry.set(name, layer);
            }
            layer.add(range);
          }
        } catch {
          // A highlighting failure must never interrupt editing or saving.
          remove(pre);
        }
      }
    }

    const observer = new MutationObserver(records => {
      let rescan = false;
      for (const record of records) {
        const el = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
        const pre = el?.closest('pre');
        if (pre) dirty.add(pre);
        if (record.type === 'childList' && !pre) rescan = true;
      }
      if ((rescan || dirty.size) && !timer) timer = setTimeout(refresh, 60);
    });
    function clear() {
      observer.disconnect();
      clearTimeout(timer);
      timer = null;
      dirty.clear();
      for (const pre of blocks.keys()) remove(pre);
    }
    function open() {
      clear();
      refresh();
      observer.observe(visual, {subtree:true, childList:true, characterData:true, attributeFilter:['class']});
    }

    return {open, clear, detected: pre => blocks.get(pre)?.id};
  }

  window.LotsCodeSyntax = Object.freeze({mount, languages, language,
    canonical: hint => aliases.get(hint), tokenize});
})();
