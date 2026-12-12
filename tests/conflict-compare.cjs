'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {compare} = require('../app/conflict-compare.js').LotsConflict;

test('an inserted paragraph does not mark all later text as changed', () => {
  const result = compare(['A','B','C'], ['X','A','B','C']);
  assert.deepEqual(result.changes,[{kind:'Added',current:null,local:0}]);
  assert.equal(result.current.filter(Boolean).length,0);
});
test('duplicates, removals and moves refer to the correct occurrences', () => {
  const original = ['A','B','C'];
  assert.deepEqual(compare(original,['A','B','B','C']).changes,[{kind:'Added',current:null,local:2}]);
  assert.deepEqual(compare(original,['A','C']).changes,[{kind:'Removed',current:1,local:null}]);
  const result = compare(original,['C','A','B']);
  assert.deepEqual(result.changes,[{kind:'Moved',current:2,local:0}]);
  assert.equal(result.current[2],result.local[0]);
  assert.deepEqual(compare(original,original).changes,[]);
});
test('large repeated paragraphs keep a single insertion isolated', () => {
  const text = Array(5000).fill('Repeated line');
  assert.equal(compare(text,['First',...text]).changes.length,1);
  assert.equal(compare(text,[...text,'Repeated line']).changes.length,1);
});
