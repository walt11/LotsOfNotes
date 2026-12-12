'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { linkedId, paragraphsOf, statistics } = require('../app/inspector.js');

function block(tagName, ...children) {
  return {
    tagName, nodeType: 1, hasAttribute: () => false,
    childNodes: children.map(child => typeof child === 'string' ? { nodeType: 3, nodeValue: child } : child),
  };
}

test('word count joins inline formatting, segments Unicode and ignores generated media labels', () => {
  const media = { ...block('SPAN', 'Test image'), hasAttribute: name => name === 'data-lon-image' };
  const viewer = { ...block('SPAN', 'Open file', '1 / 2'), hasAttribute: name => name === 'data-lon-attachment-ui' };
  const root = block('DIV',
    block('P', 'Han', block('STRONG', 'gin'), 'g   gardens.  ', block('EM', ' ', 'Green!')),
    '\n', block('P', 'Café ', '👩‍👩‍👧‍👦', media, viewer), block('P', block('BR')));
  const paragraphs = paragraphsOf(root);
  assert.deepEqual(paragraphs, ['Hanging gardens. Green!', 'Café 👩‍👩‍👧‍👦']);
  assert.deepEqual(statistics(paragraphs), { words: 4, characters: 29, sentences: 3, paragraphs: 2 });
  assert.equal(statistics(['e\u0301']).characters, 1);
  assert.ok(statistics(['日本語の辞書']).words > 1);
});

test('nested blocks, checklist entries and explicit soft line breaks have meaningful boundaries', () => {
  const root = block('DIV',
    block('H2', 'Outline'), block('UL', block('LI', block('INPUT'), 'A', block('BR'), 'B')),
    block('BLOCKQUOTE', block('P', 'A quote')), block('PRE', 'line   one\nline two'));
  assert.deepEqual(paragraphsOf(root), ['Outline', 'A\nB', 'A quote', 'line   one\nline two']);
  assert.deepEqual(statistics([]), { words: 0, characters: 0, sentences: 0, paragraphs: 0 });
});

test('Joplin notebook backlinks resolve exact note IDs with optional heading fragments', () => {
  const id = '0123456789abcdef0123456789abcdef';
  assert.equal(linkedId(':/' + id), id);
  assert.equal(linkedId(':/' + id.toUpperCase() + '#part'), id);
  for (const value of [id, 'https://example.com/:/' + id, ':/' + id + '0', ':/' + id + '?preview=1', '#part'])
    assert.equal(linkedId(value), '');
});
