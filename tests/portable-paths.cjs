'use strict';
const assert = require('node:assert/strict');
require('../app/portable-format.js');
const format = globalThis.LotsPortableFormat;
const id = n => n.toString(16).padStart(32,'0');
const books = Array.from({length:24}, (_, i) => ({
  title:'旅行📖'.repeat(12), id:id(i+1), parent:i ? id(i) : ''
}));
const notes = [40,41].map(n => ({
  id:id(n), title:'Field notes', books:[books.at(-1).id], language:1, tags:[],
  hash:'0'.repeat(64), sourceHash:'0'.repeat(64)
}));
const pkg = {format:'LotsOfNotes/1', books, notes, files:[], external:[]};
const paths = format.paths(pkg);
assert.ok(Object.values(paths).every(p => Buffer.byteLength(p) <= 700), 'Unbounded UTF-8 export path');
assert.notEqual(paths[id(40)], paths[id(41)], 'Note IDs with the same prefix collided');
assert.ok(format.validate(pkg));
assert.equal(books.at(-1).parent,id(23));
const link = format.render('[Next](:/' + id(41) + ')', paths[id(40)], paths);
assert.ok(link.body.includes(encodeURIComponent(paths[id(41)].split('/').at(-1))));
console.log('PASS: deep portable paths, overlapping ID prefixes and relative links');

const selected = books.at(-1);
const preferences = {
  ['order.'+selected.id]: [id(41),id(99),id(41),id(40)].join(','),
  ['pin.'+id(41)]: '1',
  ['star.'+selected.id]: '1',
  ['sort.book:'+selected.id]: 'title:desc',
  ['cover.'+selected.id]: 'folder-ice'
};
format.organize(pkg,key=>preferences[key]);
assert.deepEqual(selected.order,[id(41),id(40)]);
assert.ok(notes[1].pinned && selected.shortcut && format.validate(pkg));
assert.ok(!JSON.stringify(pkg).includes(id(99)));
for(const invalid of [{order:[id(99)]},{order:[id(41),id(41)]},{sort:'bogus'},{cover:'https://example.invalid'}]){
  const tampered=structuredClone(pkg);
  Object.assign(tampered.books.at(-1),invalid);
  assert.throws(()=>format.validate(tampered),/invalid/);
}
console.log('PASS: scoped backup organization, excluded IDs, invalid covers and duplicate order entries');
