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

const here = 'Notes/Recipes/Dinner.md';
const target = id(42);
assert.equal(format.render('[Recipes](lotsofnotes://notebook/'+target+')',here,{[target]:'Notes/Recipes/'}).body,
  '[Recipes](./)', 'A link to the containing notebook must not become an empty URL');
const example = '~~~md\n[example](:/'+target+')\n~~~~\n';
assert.equal(format.restore(example,1,{[target]:id(43)}),example,'Longer closing fence corrupted a code sample');
console.log('PASS: parent folder links and fenced examples');
const realFile='abcd'.repeat(8);
const actual='![photo](:/'+realFile.toUpperCase()+'#view)';
for (const fence of ['~~~','\x60\x60\x60']) {
  const sample=fence+'md\n[demo](:/'+target+')\n';
  assert.deepEqual(format.references(sample,1),[]);
  assert.deepEqual(format.references(sample+fence+fence+'\n'+actual,1),[realFile]);
}
assert.deepEqual(format.references('<code><img src=":/'+target+'"></code><audio><source src=":/'+realFile+'"></audio>',2),[realFile]);
assert.deepEqual(format.references('Example :/'+target+' and [file](:/'+realFile+')',1),[realFile]);
