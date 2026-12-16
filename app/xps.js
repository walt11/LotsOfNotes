// Offline fixed-layout preview. Package paths are keys in an in-memory map.
// Never navigate to, import into the DOM, or fetch a URI from an attachment.
(() => {
  'use strict';
  const MiB = 1024 * 1024;
  function check(ok) { if (!ok) throw Error('Unsupported XPS preview'); }
  const decode = bytes => new TextDecoder('utf-8', {fatal:true}).decode(bytes);
  function resolve(base, ref) {
    check(ref && !/[:\\?#]/.test(ref) && !ref.startsWith('//'));
    const path = ref.startsWith('/') ? [] : base.split('/').slice(0,-1);
    for (const part of ref.split('/')) {
      if (part === '..') check(path.pop());
      else if (part && part !== '.') path.push(part);
    }
    return path.join('/');
  }

  // WKWebView does not always expose DecompressionStream. Decode raw DEFLATE
  // into a fixed-size buffer so corrupt input cannot expand past its budget.
  function inflate(input,size) {
    const out = new Uint8Array(size);
    let bit = 0, pos = 0;
    function bits(n) {
      const i = bit >>> 3, shift = bit & 7;
      bit += n;
      check(bit <= input.length*8);
      return ((input[i] | input[i+1]<<8 | input[i+2]<<16) >>> shift) & ((1<<n)-1);
    }
    function huffman(lengths) {
      const tree = [];
      let code = 0;
      for (let n=1; n<=15; n++) {
        code <<= 1;
        lengths.forEach((width,index) => {
          if (width === n) tree[(1<<n)+code++] = index;
        });
        check(code <= 1<<n);
      }
      return () => {
        let key = 1;
        for (let n=1; n<=15; n++) {
          key = (key<<1) | bits(1);
          if (tree[key] !== undefined) return tree[key];
        }
        check(false);
      };
    }
    let last, blocks=0;
    do {
      check(++blocks <= 8192);
      last = bits(1);
      const type = bits(2);
      if (!type) {
        bit = (bit+7)&~7;
        const len = bits(16);
        check((len ^ bits(16)) === 65535 && pos+len <= size);
        for (let n=0; n<len; n++) out[pos++] = bits(8);
        continue;
      }
      let literal, distance;
      if (type === 1) {
        literal = huffman(Array.from({length:288},(_,i)=>i<144?8:i<256?9:i<280?7:8));
        distance = huffman(Array(32).fill(5));
      } else {
        check(type === 2);
        const nl=bits(5)+257, nd=bits(5)+1, nc=bits(4)+4;
        const order=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15], widths=[];
        for (let i=0;i<nc;i++) widths[order[i]]=bits(3);
        const next = huffman(widths), lengths=[];
        while (lengths.length < nl+nd) {
          const n=next();
          if (n<16) lengths.push(n);
          else {
            check(n!==16 || lengths.length);
            const count=n===16?bits(2)+3:n===17?bits(3)+3:bits(7)+11;
            lengths.push(...Array(count).fill(n===16?lengths.at(-1):0));
          }
        }
        check(lengths.length === nl+nd && lengths[256]);
        literal=huffman(lengths.slice(0,nl)); distance=huffman(lengths.slice(nl));
      }
      for (;;) {
        const n=literal();
        if (n===256) break;
        if (n<256) { check(pos<size); out[pos++]=n; continue; }
        check(n<=285);
        const base=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
        const length=base[n-257]+bits(n===285?0:Math.max(0,((n-257)>>2)-1));
        const d=distance(), extra=(d>>1)-1;
        const back=d<4?d+1:((2+(d&1))<<extra)+1+bits(extra);
        check(d<30 && back<=pos && pos+length<=size);
        for (let i=0;i<length;i++) {out[pos]=out[pos-back];pos++;}
      }
    } while (!last);
    check(pos===size);
    return out;
  }

  const crcTable = Uint32Array.from({length:256}, (_,i) => {
    for (let n=0;n<8;n++) i = (i>>>1) ^ ((i&1) ? 0xedb88320 : 0);
    return i;
  });
  function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) crc = (crc>>>8) ^ crcTable[(crc^byte)&255];
    return ~crc >>> 0;
  }
  // Reject oversize embedded bitmaps before allocating a decoded image.
  function imageSize(bytes,png) {
    const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    if (png) {
      check(data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a && data.getUint32(12) === 0x49484452);
      return data.getUint32(16)*data.getUint32(20);
    }
    let i=2;
    while (i<bytes.length) {
      check(bytes[i++] === 255);
      while (bytes[i] === 255) i++;
      const marker=bytes[i++], len=data.getUint16(i);
      check(len>=2 && marker!==0xda);
      if ([0xc0,0xc1,0xc2].includes(marker)) return data.getUint16(i+3)*data.getUint16(i+5);
      i+=len;
    }
    check(false);
  }

  // Read only the requested page and its dependencies. Bound actual inflated
  // bytes independently of the sizes claimed by the ZIP central directory.
  async function archive(source,valid) {
    const size = source.size;
    check(Number.isSafeInteger(size) && size >= 22 && size <= 64 * MiB);
    let readBudget = 64 * MiB, budget = 48 * MiB;
    async function range(offset,length) {
      check(offset >= 0 && length >= 0 && offset+length <= size && (readBudget -= length) >= 0);
      const bytes = new Uint8Array(length);
      for (let at=0; at<length;) {
        check(valid());
        const count = Math.min(length-at,256*1024);
        const chunk = atob(await source.read(offset+at,count));
        check(valid() && chunk.length === count);
        for (let i=0;i<count;i++) bytes[at++] = chunk.charCodeAt(i);
      }
      return bytes;
    }
    // The ZIP end record is within the final 65,557 bytes, even with a comment.
    const tail = Math.max(0,size-65557);
    const suffix = new DataView((await range(tail,size-tail)).buffer);
    let end = suffix.byteLength-22;
    while (end >= 0 && (suffix.getUint32(end,true) !== 0x06054b50 ||
           end+22+suffix.getUint16(end+20,true) !== suffix.byteLength)) end--;
    check(end >= 0);
    const count = suffix.getUint16(end+10,true);
    const directory = suffix.getUint32(end+16,true), length = suffix.getUint32(end+12,true);
    check(count <= 4096 && length <= 6*MiB && directory+length <= tail+end);
    const bytes = await range(directory,length);
    const data = new DataView(bytes.buffer);
    const u16 = i => data.getUint16(i,true), u32 = i => data.getUint32(i,true);
    const entries = new Map();
    let pos = 0;
    for (let n=0;n<count;n++) {
      check(u32(pos) === 0x02014b50 && !(u16(pos+8) & 1));
      const len = u16(pos+28), offset = u32(pos+42);
      const name = decode(bytes.subarray(pos+46,pos+46+len));
      check(len <= 1024 && offset+30 <= directory && !entries.has(name));
      entries.set(name,{offset,compressed:u32(pos+20),crc:u32(pos+16),method:u16(pos+10),size:u32(pos+24)});
      pos += 46 + len + u16(pos+30) + u16(pos+32);
      check(pos <= length);
    }
    async function unpack(entry,limit) {
      check(entry && entry.size <= limit && (budget -= entry.size) >= 0);
      const {offset,compressed,method,size} = entry;
      check((method === 0 || method === 8) && compressed <= limit+65536);
      const header = new DataView((await range(offset,30)).buffer);
      check(header.getUint32(0,true) === 0x04034b50 && header.getUint16(8,true) === method);
      const start = offset + 30 + header.getUint16(26,true) + header.getUint16(28,true);
      check(start+compressed <= directory);
      const raw = await range(start,compressed);
      const result = method === 0 ? raw : inflate(raw,size);
      check(result.length === size && crc32(result) === entry.crc);
      return result;
    }
    // Print spoolers can interleave multiple pieces of an OPC part in the ZIP.
    async function read(name, limit = 32 * MiB) {
      const key = entries.has(name) || entries.has(name+'/[0].piece') ||
        entries.has(name+'/[0].last.piece') ? name : decodeURIComponent(name);
      if (entries.has(key)) return unpack(entries.get(key),limit);
      const pieces = [];
      let size = 0;
      for (let i=0;i<entries.size;i++) {
        const prefix = key+'/['+i+']';
        const final = entries.get(prefix+'.last.piece');
        const chunk = await unpack(final || entries.get(prefix+'.piece'),limit-size);
        pieces.push(chunk);
        size += chunk.length;
        if (final) {
          const merged = new Uint8Array(size);
          let offset=0;
          for (const piece of pieces) { merged.set(piece,offset); offset+=piece.length; }
          return merged;
        }
      }
      check(false);
    }
    async function xml(name, root) {
      const content = await read(name,(root === 'FixedPage' ? 16 : 4) * MiB);
      const encoding = content[0] === 255 ? 'utf-16le' : content[0] === 254 ? 'utf-16be' : 'utf-8';
      const text = new TextDecoder(encoding,{fatal:true}).decode(content);
      check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|www\.w3\.org\/(?:1999\/xhtml|2000\/svg)/i.test(text));
      const node = new DOMParser().parseFromString(text,'application/xml').documentElement;
      check(node.localName === root && !node.querySelector('parsererror'));
      return node;
    }
    return {read,xml,entries};
  }

  const attr = (node,key) => node.getAttribute(key);
  const child = (node,name) => Array.from(node.children).find(el => el.localName === name);
  function number(value) {
    check(value != null && Number.isFinite(+value) && Math.abs(+value) <= 1e7);
    return +value;
  }
  function tuple(value,count) {
    const parts = value.trim().split(/[,\s]+/).map(number);
    check(parts.length === count);
    return parts;
  }
  function color(value) {
    check(/^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value));
    const n = value.length === 9 ? 2 : value.length === 5 ? 1 : 0;
    return '#' + value.slice(1+n) + value.slice(1,1+n);
  }
  function geometry(value) {
    check(value && value.length <= 300000 && /^(?:F[01]\s*)?[Mm]/.test(value.trim()));
    return new Path2D(value.trim().replace(/^F[01]\s*/,''));
  }

  async function render(source,page,side,valid = () => true) {
    const pkg = await archive(source,valid);
    let sequence;
    if (pkg.entries.has('_rels/.rels') || pkg.entries.has('_rels/.rels/[0].piece') || pkg.entries.has('_rels/.rels/[0].last.piece')) {
      const rels = await pkg.xml('_rels/.rels','Relationships');
      const main = Array.from(rels.children).find(el => /\/fixedrepresentation$/i.test(attr(el,'Type')));
      check(main && attr(main,'TargetMode') !== 'External');
      sequence = resolve('',attr(main,'Target'));
    } else sequence = [...pkg.entries.keys()].find(name => /\.fdseq$/i.test(name));
    const root = await pkg.xml(sequence,'FixedDocumentSequence'), pages = [];
    check(root.childElementCount <= 128);
    for (const doc of root.children) {
      if (doc.localName !== 'DocumentReference') continue;
      const name = resolve(sequence,attr(doc,'Source'));
      const fixed = await pkg.xml(name,'FixedDocument');
      for (const item of fixed.children) if (item.localName === 'PageContent') {
        check(pages.length < 10000);
        pages.push(resolve(name,attr(item,'Source')));
      }
    }
    const name = pages[page-1];
    check(name && side >= 128 && side <= 1600);
    const sheet = await pkg.xml(name,'FixedPage');
    const w = number(attr(sheet,'Width')), h = number(attr(sheet,'Height'));
    check(w >= 1 && h >= 1);
    const scale = side / Math.max(w,h), canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(w*scale));
    canvas.height = Math.max(1,Math.round(h*scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.scale(scale,scale);
    const fonts = new Map();
    let remaining = 20000, pixels = 96000000, ink = false;
    async function font(uri) {
      if (!uri) return 'sans-serif';
      const key = resolve(name,uri);
      if (fonts.has(key)) return fonts.get(key)?.family || 'sans-serif';
      check(fonts.size < 32);
      const bytes = (await pkg.read(key,5*MiB)).slice();
      if (/\.odttf$/i.test(key)) {
        const guid = key.split('/').pop().split('.')[0].replace(/-/g,'');
        check(/^[a-f\d]{32}$/i.test(guid) && bytes.length >= 32);
        const mask = guid.match(/../g).reverse().map(pair => parseInt(pair,16));
        for (let i=0; i<32; ++i) bytes[i] ^= mask[i%16];
      }
      const face = new FontFace('xps'+crypto.getRandomValues(new Uint32Array(2)).join(''),bytes);
      try { await face.load(); } catch { fonts.set(key,null); return 'sans-serif'; }
      fonts.set(key,face); document.fonts.add(face);
      return face.family;
    }
    async function picture(brush) {
      const key = resolve(name,attr(brush,'ImageSource'));
      const bytes = await pkg.read(key);
      const png = bytes[0] === 137 && bytes[1] === 80;
      check(png || (bytes[0] === 255 && bytes[1] === 216));
      const area = imageSize(bytes,png);
      // Bound the largest live bitmap separately from the total page workload.
      check(area>0 && area<=24000000 && (pixels -= area) >= 0 && valid());
      const view = tuple(attr(brush,'Viewport'),4), box = tuple(attr(brush,'Viewbox'),4);
      transform(brush,'Transform');
      const image = await createImageBitmap(new Blob([bytes],{type:png?'image/png':'image/jpeg'}));
      try {
        check(valid() && area === image.width * image.height);
        ctx.drawImage(image,...box,...view);
      } finally { image.close(); }
    }
    function glyphRun(node,text,size) {
      const x = number(attr(node,'OriginX')), y = number(attr(node,'OriginY'));
      const indices = attr(node,'Indices');
      if (attr(node,'BidiLevel') % 2) {
        ctx.direction = 'rtl';
        ctx.textAlign = 'right';
        ctx.fillText(text,x,y);
        return;
      }
      // Use explicit hundredths-of-em advances for simple one-to-one runs.
      // Shape whole clusters together when the mapping contains ligatures.
      if (!indices || indices.includes('(') || text.length > 8192) return ctx.fillText(text,x,y);
      const specs = indices.split(';'), chars = Array.from(text);
      if (specs.length < chars.length) return ctx.fillText(text,x,y);
      let pen = x;
      chars.forEach((ch,i) => {
        const [,advance,u,v] = specs[i].split(',');
        ctx.fillText(ch,pen + size*number(u || 0)/100,y - size*number(v || 0)/100);
        pen += advance ? size*number(advance)/100 : ctx.measureText(ch).width;
      });
    }
    function transform(node,key) {
      const property = child(node,node.localName+'.'+key)?.firstElementChild;
      const matrix = property ? attr(property,'Matrix') : attr(node,key);
      if (matrix) ctx.transform(...tuple(matrix,6));
    }
    // Microsoft XPS Document Converter stores reusable outlines in separate
    // package parts. Scope the keys to the owning page or canvas.
    const dictionaries = new WeakMap(), parts = new Map(), outlines = new WeakMap();
    async function loadResources(scope) {
      let dict = child(scope,scope.localName+'.Resources')?.firstElementChild;
      if (!dict) return;
      const source = attr(dict,'Source');
      if (source) {
        const part = resolve(name,source);
        if (!parts.has(part)) parts.set(part,await pkg.xml(part,'ResourceDictionary'));
        dict = parts.get(part);
      }
      check(dict.localName === 'ResourceDictionary' && dict.childElementCount <= 10000);
      dictionaries.set(scope,new Map(Array.from(dict.children,item => [attr(item,'x:Key'),item])));
    }
    function resource(node,value) {
      const ref = /^\{StaticResource\s+([^}]+)\}$/.exec(value);
      if (!ref) return null;
      for (let scope=node.parentElement;scope;scope=scope.parentElement) {
        const item = dictionaries.get(scope)?.get(ref[1]);
        if (item) return item;
      }
      check(false);
    }
    function outline(node,value) {
      const item = resource(node,value);
      if (item && outlines.has(item)) return outlines.get(item);
      if (item) check(item.localName === 'PathGeometry');
      const data = item ? attr(item,'Figures') : value;
      const path = geometry(data);
      const rule = (item ? attr(item,'FillRule') === 'NonZero' : /^\s*F1/.test(data)) ? 'nonzero' : 'evenodd';
      const result = {path,rule};
      if (item) outlines.set(item,result);
      return result;
    }
    function brushFor(node, key) {
      const value = attr(node,key);
      const brush = resource(node,value) || child(node,node.localName+'.'+key)?.firstElementChild;
      if (!brush) return value && color(value);
      if (brush.localName === 'ImageBrush') return brush;
      if (brush.localName === 'SolidColorBrush') return color(attr(brush,'Color'));
      check(brush.localName === 'LinearGradientBrush');
      const gradient = ctx.createLinearGradient(...tuple(attr(brush,'StartPoint'),2),...tuple(attr(brush,'EndPoint'),2));
      const stops = child(brush,'LinearGradientBrush.GradientStops') || brush;
      check(stops.childElementCount <= 256);
      for (const stop of stops.children) if (stop.localName === 'GradientStop')
        gradient.addColorStop(number(attr(stop,'Offset')),color(attr(stop,'Color')));
      return gradient;
    }
    async function paint(node,depth) {
      check(--remaining >= 0 && depth < 64);
      const type = node.localName;
      if (type.endsWith('.Resources')) return;
      ctx.save();
      transform(node,'RenderTransform');
      if (attr(node,'Opacity')) ctx.globalAlpha *= number(attr(node,'Opacity'));
      if (type === 'Canvas' || type === 'FixedPage') await loadResources(node);
      if (attr(node,'Clip')) {
        const clip = outline(node,attr(node,'Clip'));
        ctx.clip(clip.path,clip.rule);
      }
      if (type === 'Canvas' || type === 'FixedPage') {
        for (const item of node.children) {
          if (item.localName !== type+'.RenderTransform') await paint(item,depth+1);
        }
      } else if (type === 'Glyphs') {
        const text = attr(node,'UnicodeString'), size = number(attr(node,'FontRenderingEmSize'));
        check(text && size > 0 && size <= 4096);
        ctx.fillStyle = brushFor(node,'Fill') || '#000';
        const style = attr(node,'StyleSimulations') || '';
        ctx.font = (style.includes('Italic')?'italic ':'') + (style.includes('Bold')?'bold ':'') +
          size + 'px ' + await font(attr(node,'FontUri'));
        glyphRun(node,text.replace(/^\{\}/,''),size);
        ink = true;
      } else if (type === 'Path') {
        const {path,rule} = outline(node,attr(node,'Data'));
        const brush = brushFor(node,'Fill'), stroke = brushFor(node,'Stroke');
        if (brush?.localName === 'ImageBrush') {
          ctx.save(); ctx.clip(path,rule); await picture(brush); ctx.restore(); ink = true;
        } else if (brush) {
          ctx.fillStyle = brush;
          ctx.fill(path,rule); ink = true;
        }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = number(attr(node,'StrokeThickness') || 1);
          ctx.stroke(path); ink = true;
        }
      } else check(false);
      ctx.restore();
    }
    try {
      await paint(sheet,0);
      check(ink || !sheet.childElementCount);
      return {dataUrl:canvas.toDataURL('image/png'),page,pageCount:pages.length};
    } finally {
      for (const face of fonts.values()) if (face) document.fonts.delete(face);
      canvas.width = canvas.height = 0;
    }
  }
  window.LotsXPS = Object.freeze({render});
})();
