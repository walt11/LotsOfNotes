// Compare the current version with the local conflict copy. Keep this in sync
// with ConflictComparison.swift. Line numbers in the result are zero-based.
((scope) => {
  'use strict';
  function compare(current, local) {
    const from = Array(current.length).fill(null), to = Array(local.length).fill(null);
    const changes = [];
    const positions = new Map();
    for (let i = 0; i < current.length; ++i) {
      const key = current[i];
      if (!positions.has(key)) positions.set(key, []);
      positions.get(key).push(i);
    }
    // The longest increasing subsequence of matching pairs identifies text
    // that stayed in order. Bound memory when a note repeats the same line.
    const common = local.reduce((count, line) => count + (positions.get(line)?.length || 0), 0);
    const sparse = common <= 160000;
    const anchors = [], retained = new Set(), aligned = new Set();
    const occurrence = new Map();
    for (let i = 0; i < local.length; ++i) {
      const matches = positions.get(local[i]);
      if (!matches) continue;
      // For unusually repetitive notes align equal occurrences by rank.
      const start = sparse ? 0 : occurrence.get(local[i]) || 0;
      const end = sparse ? matches.length : Math.min(start + 1, matches.length);
      if (!sparse) occurrence.set(local[i], end);
      for (let n = end - 1; n >= start; --n) {
        const index = matches[n];
        let lo = 0, hi = anchors.length;
        while (lo < hi) {
          const m = (lo + hi) >>> 1;
          if (anchors[m].index < index) lo = m + 1; else hi = m;
        }
        if (anchors[lo]?.index !== index) {
          anchors[lo] = {index, local:i, previous:anchors[lo - 1]};
        }
      }
    }
    for (let pair = anchors.at(-1); pair; pair = pair.previous) {
      retained.add(pair.local);
      aligned.add(pair.index);
    }
    const next = new Map();
    for (let i = 0; i < local.length; ++i) {
      if (retained.has(i)) continue;
      const line = local[i], matches = positions.get(line) || [];
      let n = next.get(line) || 0;
      while (n < matches.length && aligned.has(matches[n])) ++n;
      const index = matches[n] ?? null;
      next.set(line, n + 1);
      const edit = {kind:index === null ? 'Added' : 'Moved', current:index, local:i};
      changes.push(edit);
      if (index !== null) from[index] = edit;
      to[i] = edit;
    }
    for (let i = 0; i < from.length; ++i) {
      if (!aligned.has(i) && !from[i]) {
        const edit = {kind:'Removed', current:i, local:null};
        changes.push(edit);
        from[i] = edit;
      }
    }
    return {current:from, local:to, changes};
  }
  function changesView(before,after,caption) {
    const lines = row => [row.title || '', ...(row.body || '').replace(/></g,'>\n<').split(/\r?\n/)];
    const left=lines(before), right=lines(after);
    const changes=compare(left,right).changes;
    const box=document.createElement('div');
    box.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;user-select:text;min-width:0';
    const summary=document.createElement('p');
    summary.textContent=changes.length ? changes.length+' source differences · '+caption+' versus current' : 'No text differences';
    box.append(summary);
    let position=0;
    const more=document.createElement('button');
    more.type='button';more.textContent='Show more changes';
    const show=()=>{
      more.remove();
      for(const change of changes.slice(position,position+50)){
        const group=document.createElement('section');
        group.style.cssText='border-top:1px solid #8885;padding:8px 0';
        for(const [index,rows,label,color] of [[change.current,left,'− '+caption,'#ef535026'],[change.local,right,'+ Current','#34c75926']]){
          if(index==null)continue;
          const field=document.createElement('div');
          field.style.cssText='padding:8px;border-radius:6px;margin:3px 0;background:'+color;
          const title=document.createElement('strong');
          title.textContent=label+' · '+(index?'Line '+index:'Title');
          field.append(title,document.createElement('br'),document.createTextNode(rows[index] || '(blank)'));
          group.append(field);
        }
        box.append(group);
      }
      position+=50;
      if(position<changes.length)box.append(more);
    };
    more.onclick=show;show();return box;
  }
  // A missing ancestor or a competing edit is ambiguous. Keep the explicit
  // side-by-side copy option in those cases. Never rewrite either original.
  function mergeIndependent(base, current, local) {
    if (!base?.body || !local || !current || current.markupLanguage!==local.markupLanguage) return null;
    const choose = (before,a,b) => a===b || b===before ? a : a===before ? b : null;
    const title = choose(base.title,current.title,local.title);
    if (title===null) return null;
    const body = choose(base.body,current.body,local.body);
    if (body!==null) return {title,body};
    const rich = local.markupLanguage===2;
    const split = text => {
      if (!rich) return text.split('\n');
      // Only flat paragraphs are independent. Do not splice nested markup.
      const paragraphs=text.match(/<p>[^<>]*<\/p>/g);
      return paragraphs?.join('')===text ? paragraphs : null;
    };
    const original=split(base.body), a=split(current.body), b=split(local.body);
    if (!original || original.length!==a?.length || original.length!==b?.length) return null;
    const merged=[], known=new Set(original);
    for (let i=0;i<original.length;i++) {
      const value=choose(original[i],a[i],b[i]);
      if (value===null || (value!==original[i] && known.has(value))) return null;
      merged.push(value);
    }
    return {title,body:merged.join(rich?'':'\n')};
  }
  scope.LotsConflict = Object.freeze({compare,changesView,mergeIndependent});
})(typeof window !== 'undefined' ? window : module.exports);
