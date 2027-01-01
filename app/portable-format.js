// The same pure functions run in JavaScriptCore on iOS and in the Mac renderer.
// This module never evaluates a note, accesses the filesystem, or follows a URL.
(() => {
  'use strict';
  const id = /^[a-f0-9]{32}$/, hash = /^[a-f0-9]{64}$/;
  function requireValue(ok) {
    if (!ok) throw Error('Incomplete or invalid portable package. Select the original, extracted export folder.');
  }
  function safe(s) {
    return typeof s === 'string' && s.length>0 && s.length<256 && !/[\\:\u0000-\u001f\u007f/]/.test(s) && !s.startsWith('.');
  }
  function name(s) {
    return Array.from(s.trim().normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'-').replace(/^\.+/,'')).slice(0,32).join('').trim() || 'Untitled';
  }
  function paths(pkg) {
    const folders=new Map(), paths={}, used=new Set();
    // Only shorten the on-disk layout. The manifest keeps the full tree,
    // original titles and all memberships. Leave space for the staging root
    // and a note filename, even when every character needs four UTF-8 bytes.
    function uniquePath(parent, row, extension) {
      const stem = name(row.title);
      let path = parent + '/' + stem + '-' + row.id.slice(0,12) + extension;
      if (!extension && encodeURI(path).replace(/%../g,'x').length > 480)
        path = 'Notes/Nested/' + stem + '-' + row.id;
      if (used.has(path.toLowerCase())) path = parent + '/' + stem + '-' + row.id + extension;
      requireValue(!used.has(path.toLowerCase()));
      used.add(path.toLowerCase());
      return path;
    }
    for(const b of pkg.books) {
      requireValue(!b.parent || folders.has(b.parent));
      const path=uniquePath(b.parent ? folders.get(b.parent) : 'Notes', b, '');
      folders.set(b.id,path);paths[b.id]=path+'/';
    }
    for(const n of pkg.notes) {
      requireValue(folders.has(n.books[0]));
      n.path=uniquePath(folders.get(n.books[0]), n, '.md');
      paths[n.id]=n.path;
    }
    for(const f of pkg.files) {
      const suffix=/\.[a-zA-Z0-9]{1,20}$/.exec(f.title)?.[0]||'';
      f.path='Assets/'+f.id+'-'+name(f.title.slice(0,f.title.length-suffix.length))+suffix;
      paths[f.id]=f.path;
    }
    return paths;
  }
  function validCover(value) {
    return typeof value==='string' && value.length<=2000000 &&
      /^(?:[a-z-]{1,40}|data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2})$/.test(value);
  }
  // Only carry organization for included records. Never export catalog rows,
  // account preferences, privacy settings or the IDs of excluded notes.
  function organize(pkg,get){
    const pages=new Map(pkg.notes.map(n=>[n.id,new Set(n.books)]));
    for(const n of pkg.notes)if(get('pin.'+n.id)==='1')n.pinned=true;
    for(const r of [...pkg.books,...pkg.notes])if(get('star.'+r.id)==='1')r.shortcut=true;
    for(const b of pkg.books){
      const cover=get('cover.'+b.id), sort=get('sort.book:'+b.id), order=get('order.'+b.id);
      if(validCover(cover))b.cover=cover;
      if(typeof sort==='string'&&/^(updated|created|title):(asc|desc)$/.test(sort))b.sort=sort;
      if(typeof order==='string'){
        const ids=[...new Set(order.split(',').filter(key=>pages.get(key)?.has(b.id)))];
        if(ids.length)b.order=ids;
      }
    }
  }
  function validate(p) {
    const goodID=s=>typeof s==='string' && id.test(s), title=s=>typeof s==='string' && !/[\r\n\u0000]/.test(s) && s.length<=8192;
    const time=t=>Number.isSafeInteger(t)&&t>=0&&t<=253402300799999;
    requireValue(p?.format==='LotsOfNotes/1' && [p.notes,p.books,p.files].every(a=>Array.isArray(a)&&a.length<=50000) && p.notes.length);
    requireValue(Array.isArray(p.external)&&p.external.length<=50000&&p.external.every(goodID));
    if(p.missingFiles!==undefined)requireValue(Number.isSafeInteger(p.missingFiles)&&p.missingFiles>=0);
    if(p.attachmentsIncluded!==undefined)requireValue(typeof p.attachmentsIncluded==='boolean');
    const ids=new Set(), folders=new Set(), files=new Set();
    for(const a of [...p.books,...p.notes,...p.files]){
      requireValue(goodID(a.id)&&!ids.has(a.id)&&title(a.title));
      ids.add(a.id);
    }
    for(const b of p.books) {
      requireValue(b.title.trim() && (b.parent===''||folders.has(b.parent)));
      folders.add(b.id);
    }
    for(const n of p.notes) {
      requireValue(Array.isArray(n.books)&&n.books.length>0&&n.books.every(b=>folders.has(b))&&new Set(n.books).size===n.books.length);
      requireValue(Array.isArray(n.tags)&&n.tags.every(t=>title(t)&&t.trim()&&t.length<=512)&&n.tags.length<=2000);
      requireValue([1,2].includes(n.language)&&hash.test(n.sourceHash)&&hash.test(n.hash));
      // These optional fields extend LotsOfNotes/1. Older exports simply use
      // the import date and have no native Joplin to-do metadata.
      for(const stamp of [n.createdAt,n.editedAt])if(stamp!==undefined)requireValue(time(stamp)&&stamp>0);
      if(n.task!==undefined)requireValue(time(n.task?.due)&&time(n.task?.completed));
    }
    const pages=new Map(p.notes.map(n=>[n.id,new Set(n.books)]));
    for(const n of p.notes) if(n.pinned!==undefined)requireValue(typeof n.pinned==='boolean');
    for(const row of [...p.books,...p.notes])
      if(row.shortcut!==undefined)requireValue(typeof row.shortcut==='boolean');
    for(const b of p.books){
      if(b.order!==undefined)requireValue(Array.isArray(b.order)&&b.order.length<=p.notes.length&&
        new Set(b.order).size===b.order.length&&b.order.every(key=>pages.get(key)?.has(b.id)));
      if(b.sort!==undefined)requireValue(typeof b.sort==='string'&&/^(updated|created|title):(asc|desc)$/.test(b.sort));
      if(b.cover!==undefined)requireValue(validCover(b.cover));
    }
    for(const f of p.files)requireValue(hash.test(f.hash)&&safe(f.title));
    for(const [group,records] of [["Notes/",p.notes],["Assets/",p.files]])for(const r of records){
      requireValue(typeof r.path==='string'&&r.path.length<=900&&r.path.split('/').every(safe));
      requireValue(r.path.startsWith(group));
      const key=r.path.normalize('NFC').toLowerCase();
      requireValue(!files.has(key));files.add(key);
    }
    return true;
  }
  function relative(from,to) {
    const a=from.split('/'),b=to.split('/');a.pop();
    while(a.length && a[0]===b[0]){a.shift();b.shift();}
    return '../'.repeat(a.length)+b.map(v=>encodeURIComponent(v).replace(/'/g,'%27').replace(/\(/g,'%28').replace(/\)/g,'%29')).join('/') || './';
  }
  // Match link destinations without rewriting literal IDs or examples.
  function transform(body,lang,mapper) {
    const html=String.raw`<!--[\s\S]*?-->|<(pre|code|script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>|<(?:a|img|audio|video|source|span)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>`;
    const md=String.raw`|^[ \t]{0,3}(\x60{3,})(?!\x60)[^\n]*\n[\s\S]*?(?:^[ \t]{0,3}\2\x60*[ \t]*$|(?![\s\S]))|^[ \t]{0,3}(~{3,})(?!~)[^\n]*\n[\s\S]*?(?:^[ \t]{0,3}\3~*[ \t]*$|(?![\s\S]))|(\x60+)[^\n]*?\4|(?:\]\(\s*<?|^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*<?)(?::\/|lotsofnotes:\/\/(?:note|notebook)\/)[0-9a-f]{32}(?![0-9a-f])`;
    return body.replace(new RegExp(html+(lang===1?md:''),'gim'),(token,ignored)=>{
      if(ignored||token.startsWith('<!--')||/^\s*(?:\x60|~~~)/.test(token))return token;
      if(token[0]!=='<')return token.replace(/(:\/|lotsofnotes:\/\/(?:note|notebook)\/)([\da-f]{32})$/i,(_,prefix,key)=>mapper(key.toLowerCase(),prefix));
      return token.replace(/(\s+)([\w:-]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g,(whole,space,attr,eq,d,s,u)=>{
        if(!/^(?:href|src|data-resource-id|data-lon-href|data-lon-image)$/i.test(attr))return whole;
        const raw=d??s??u, q=d!=null?'"':s!=null?"'":'';
        const match=/^(:\/|lotsofnotes:\/\/(?:note|notebook)\/)?([\da-f]{32})(#.*)?$/i.exec(raw);
        if(!match || !match[1]&&attr.toLowerCase()!=='data-resource-id')return whole;
        return space+attr+eq+q+mapper(match[2].toLowerCase(),match[1]||'')+(match[3]||'')+q;
      });
    });
  }
  function remapResources(text,language,copies) {
    return transform(text,language,(key,prefix)=>
      prefix+((prefix===':/' || !prefix) && copies.get(key) || key));
  }
  function references(text,language) {
    const ids = new Set();
    transform(text,language,(key,prefix)=>{
      if (prefix === ':/' || !prefix) ids.add(key);
      return prefix+key;
    });
    return [...ids];
  }
  function render(text,from,lookup) {
    const external=new Set();
    const body=transform(text,1,(key,prefix)=>{
      if(!lookup[key]){external.add(key);return prefix+key;}
      return prefix ? relative(from,lookup[key]) : key;
    });
    return {body,external:[...external]};
  }
  function restore(text,language,lookup) {
    // Do not grant a restored note access to another local attachment
    // simply because a package mentioned its identifier.
    return transform(text,language,(key,prefix)=>lookup[key] ? prefix+lookup[key] : '#outside-'+key);
  }
  // A selected file is restored in its own new note. Reuse two source
  // keys only inside this temporary manifest. Imports always assign fresh IDs.
  function subset(pkg,key,assets) {
    if (!key) return pkg;
    const file=pkg.files.find(f=>f.id===key);
    if (file) {
      const book={id:pkg.books[0].id,parent:'',title:'Recovered attachments'};
      const note={...pkg.notes[0],books:[book.id],title:file.title,language:1,tags:[],
        source:'[Open attachment](:/'+file.id+')',shortcut:false,pinned:false};
      delete note.task; delete note.createdAt; delete note.editedAt;
      return {...pkg,books:[book],notes:[note],files:[file]};
    }
    const branch=new Set(), parents=new Map();
    for(const b of pkg.books){
      parents.set(b.id,b.parent);
      if(b.id===key || branch.has(b.parent)) branch.add(b.id);
    }
    const notes=pkg.notes.filter(n=>n.id===key || n.books.some(id=>branch.has(id)));
    if(!notes.length) throw Error('Choose a notebook containing notes.');
    const included=new Set(notes.map(n=>n.id));
    const needed=new Set();
    for(const n of notes) for(let id of n.books)
      while(id && !needed.has(id)){needed.add(id);id=parents.get(id);}
    const books=pkg.books.filter(b=>needed.has(b.id)).map(b=>({...b,order:b.order?.filter(id=>included.has(id))}));
    const ids=assets && new Set(assets);
    return {...pkg,books,notes,files:ids?pkg.files.filter(f=>ids.has(f.id)):pkg.files};
  }
  function calls(method,input) {
    const args=JSON.parse(input);
    const functions={paths,validate,restore,render,subset,references};
    return JSON.stringify(functions[method](...args));
  }
  globalThis.LotsPortableFormat=Object.freeze({paths,validate,restore,render,calls,organize,references,remapResources,subset});
})();

