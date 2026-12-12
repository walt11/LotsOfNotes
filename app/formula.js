// Formula source is data. Only MathML rebuilt from our own KaTeX renderer
// enters the writing window, clipboard stream, or export.
(() => {
  'use strict';
  const mathNS = 'http://www.w3.org/1998/Math/MathML';
  const limit = 3000;
  const tags = new Set(('math semantics mrow mi mn mo mtext mspace ms mfrac msqrt mroot mstyle merror ' +
    'mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts ' +
    'mprescripts none mtable mtr mtd mlabeledtr maligngroup malignmark').split(' '));
  const attributes = new Set(('display mathvariant stretchy fence separator form lspace rspace minsize maxsize ' +
    'symmetric largeop movablelimits accent accentunder displaystyle scriptlevel notation width height depth ' +
    'voffset linethickness numalign denomalign rowalign columnalign rowspacing columnspacing columnlines ' +
    'rowlines frame framespacing columnspan rowspan equalrows equalcolumns mathsize mathcolor mathbackground').split(' '));
  const cache = new Map();
  function markup(katex, tex, block) {
    if (typeof tex !== 'string' || !tex.trim()) throw new Error('Enter a formula.');
    if (tex.length > limit) throw new Error('This formula is too long.');
    if (!katex?.renderToString) throw new Error('The formula renderer is unavailable.');
    return katex.renderToString(tex, {
      output:'mathml', displayMode:block === true, trust:false, strict:'error', throwOnError:true,
      maxSize:12, maxExpand:250, macros:{}, globalGroup:false
    });
  }
  function fromNode(el) {
    if (!el || !['div','span'].includes(el.localName)) return null;
    if (el.hasAttribute('data-lon-formula')) return {tex:el.dataset.lonFormula,block:el.dataset.lonDisplay === 'block'};
    if (!el.classList.contains('joplin-editable')) return null;
    const source = [...el.children].find(child =>
      (child.localName === 'span' || child.localName === 'pre') &&
      child.classList.contains('joplin-source') && child.dataset.joplinLanguage === 'katex');
    return source ? {tex:source.textContent,block:el.localName === 'div'} : null;
  }
  function math(owner,spec) {
    const key = (spec.block ? 'B' : 'I') + spec.tex;
    let cleaned = cache.get(key);
    if (!cleaned) {
      const html = window.notesAPI.formulaMarkup(spec.tex,spec.block);
      if (html.length > 300000) throw new Error('This formula is too large to display.');
      const template = document.createElement('template');
      template.innerHTML = html;
      const input = template.content.querySelector('math');
      if (!input) throw new Error('The formula could not be displayed.');
      const inert = document.implementation.createHTMLDocument('');
      let budget = 2400;
      function copy(el) {
        if (!--budget) throw new Error('This formula is too large to display.');
        if (el.nodeType === 3) return inert.createTextNode(el.textContent);
        if (el.namespaceURI !== mathNS || !tags.has(el.localName)) return null;
        const out = inert.createElementNS(mathNS,el.localName);
        for (const {name,value} of el.attributes) {
          if (attributes.has(name) && value.length <= 150 && /^[a-z\d#.,% +\-]*$/i.test(value)) out.setAttribute(name,value);
        }
        for (const child of el.childNodes) {
          const part = copy(child);
          if (part) out.append(part);
        }
        return out;
      }
      cleaned = copy(input);
      if (!cleaned) throw new Error('The formula could not be displayed.');
      cleaned.setAttribute('xmlns',mathNS);
      cleaned.setAttribute('display',spec.block ? 'block' : 'inline');
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      cache.set(key,cleaned);
    }
    return owner.importNode(cleaned,true);
  }
  function node(owner,spec,mode,warnings) {
    const container = owner.createElement(spec.block ? 'div' : 'span');
    let rendered;
    try {rendered = math(owner,spec);}
    catch (error) {
      if (!warnings) throw error;
      warnings.add('unrendered formula');
      rendered = owner.createTextNode('Formula');
    }
    if (mode === 'export') return rendered;
    if (mode === 'store') {
      container.className = 'joplin-editable';
      const source = owner.createElement(spec.block ? 'pre' : 'span');
      source.className = 'joplin-source';
      source.hidden = true;
      source.dataset.joplinLanguage = 'katex';
      source.dataset.joplinSourceOpen = spec.block ? '$$\n' : '$';
      source.dataset.joplinSourceClose = spec.block ? '\n$$\n' : '$';
      source.textContent = spec.tex;
      container.append(source);
    } else {
      container.className = 'lon-formula';
      container.dataset.lonFormula = spec.tex;
      container.dataset.lonDisplay = spec.block ? 'block' : 'inline';
      container.contentEditable = 'false';
      container.tabIndex = 0;
      container.setAttribute('role','group');
      container.setAttribute('aria-label',spec.block ? 'Block formula' : 'Inline formula');
      container.title = 'Edit formula';
    }
    container.append(rendered);
    return container;
  }
  window.addEventListener('lots-privacy-change',() => cache.clear());
  window.LotsFormula = Object.freeze({markup,fromNode,node,limit});
})();
