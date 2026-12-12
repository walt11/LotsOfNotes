'use strict';
const assert = require('node:assert/strict');
global.window = {};
require('../app/saved-searches.js');
const preferences = window.LotsSearches;
const query = preferences.parse('IS:STARRED is:pinned is:pinned Files');
assert.deepEqual([...query.keys],['is:starred','is:pinned']);
assert.deepEqual(query.words,['files']);
assert.equal(preferences.toggle('IS:STARRED is:pinned report','is:starred'),'is:pinned report');
assert.equal(preferences.marked('Café <b> & cafe',preferences.parse('cafe').words),'<mark>Café</mark> &#60;b&#62; &#38; <mark>cafe</mark>');
assert.equal(preferences.marked('One "two"',[]),'One &#34;two&#34;');
assert.equal(preferences.marked('banana',['ana','nan']),'b<mark>anan</mark>a');
const all = {view:'all', spaceId:'personal'};
const firstBook = {view:'book', book:'one', spaceId:'personal'};
const secondBook = {...firstBook, book:'two'};
const workTag = {view:'tag', tag:'Plans', spaceId:'work'};
const personalTag = {...workTag, spaceId:'personal'};

const prior = {sort:'title', pins:['existing-note'], closed:['shortcuts'], writing:{theme:'dark'}};
assert.deepEqual(preferences.sort(prior, firstBook), {field:'title',direction:'asc'});
assert.deepEqual(preferences.sort({sort:'created'}, workTag), {field:'created',direction:'desc'});
assert.deepEqual(preferences.sort({sort:'invalid'}, all), {field:'updated',direction:'desc'});
preferences.setSort(prior, firstBook, 'created', 'asc');
preferences.setSort(prior, personalTag, 'title', 'desc');
for (const context of [all, secondBook, workTag]) {
  assert.deepEqual(preferences.sort(prior, context), {field:'title',direction:'asc'});
}
preferences.setSort(prior, all, 'updated','asc');
assert.deepEqual(preferences.sort(prior, secondBook), {field:'updated',direction:'asc'});
assert.deepEqual(preferences.sort(prior, firstBook), {field:'created',direction:'asc'});
assert.deepEqual(preferences.sort(prior, workTag), {field:'updated',direction:'asc'});
assert.deepEqual(preferences.sort(prior, personalTag), {field:'title',direction:'desc'});
const restored = JSON.parse(JSON.stringify(prior));
assert.deepEqual(preferences.sort(restored, firstBook), {field:'created',direction:'asc'});
assert.deepEqual(preferences.sort(restored, personalTag), {field:'title',direction:'desc'});
preferences.resetSort(restored, firstBook);
assert.equal(preferences.hasSort(restored, firstBook), false);
assert.deepEqual(preferences.sort(restored, firstBook), preferences.sort(restored, all));
assert.deepEqual(restored.closed,['shortcuts']);
assert.deepEqual(restored.pins,['existing-note']);
assert.deepEqual(restored.writing,{theme:'dark'});
const notes = [
  {id:'one',title:'Apple',createdAt:1,updatedAt:3},
  {id:'two',title:'Cake',createdAt:2,updatedAt:2},
  {id:'three',title:'Banana',createdAt:3,updatedAt:1},
];
const sorted = (field,direction,pins = []) => [...notes]
  .sort(preferences.comparator({field,direction},new Set(pins))).map(n=>n.id);
assert.deepEqual(sorted('title','asc'), ['one','three','two']);
assert.deepEqual(sorted('created','desc'), ['three','two','one']);
assert.deepEqual(sorted('updated','asc'), ['three','two','one']);
assert.deepEqual(sorted('title','desc',['one']), ['one','two','three']);

const bodyOnly = {id:'first-line', title:'', markupLanguage:1, body:'\n# Apricot\nDetails'};
notes.push(bodyOnly);
assert.equal(preferences.noteName(bodyOnly), 'Apricot');
assert.deepEqual(sorted('title','asc'), ['one','first-line','three','two']);
bodyOnly.body = '# Zulu';
assert.deepEqual(sorted('title','desc',['one']), ['one','first-line','two','three']);
assert.equal(bodyOnly.title, '');
bodyOnly.privacyLocked = true;
assert.equal(preferences.noteName(bodyOnly), 'Untitled');
assert.equal(preferences.noteName({...bodyOnly,privacyLocked:false,protected:true}), 'Untitled');

const first = preferences.put(restored,'personal',null,'  Project notes  ','  launch plan  ');
assert.equal(first.name,'Project notes');
assert.equal(first.query,'launch plan');
assert.equal(preferences.match(restored,'personal','LAUNCH PLAN').id, first.id);
assert.equal(preferences.match(restored,'work','launch plan'),null);
const other = preferences.put(restored,'work',null,'Project notes','Launch plan');
assert.notEqual(first.id,other.id);
assert.throws(()=>preferences.put(restored,'personal',null,'Launch','LAUNCH PLAN'),/already saved/);
assert.throws(()=>preferences.put(restored,'personal',null,'PROJECT NOTES','Other query'),/name/);
assert.throws(()=>preferences.put(restored,'work',first.id,'Wrong space','nope'),/no longer/);
const renamed = preferences.put(restored,'personal',first.id,'Project milestones','Milestone');
assert.equal(renamed.id,first.id);
assert.equal(preferences.match(restored,'personal','launch plan'),null);
const reopened = JSON.parse(JSON.stringify(restored));
assert.equal(preferences.saved(reopened,'personal')[0].query,'Milestone');
preferences.remove(reopened,'work',first.id);
assert.equal(preferences.saved(reopened,'personal').length,1);
preferences.remove(reopened,'personal',first.id);
assert.deepEqual(preferences.saved(reopened,'personal'),[]);
assert.equal(preferences.match(reopened,'work','Launch plan').id,other.id);
console.log('PASS: saved search lifecycle, existing local preferences, and independent notebook/tag sort and order across view switches and restart.');
