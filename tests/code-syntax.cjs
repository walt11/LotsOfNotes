const assert = require('node:assert/strict');
global.window = {hljs:require('../app/vendor/highlight.min.js')};
require('../app/code-syntax.js');
const syntax = window.LotsCodeSyntax;

for (const [snippet, expected] of [
  ['git status', 'bash'],
  ['docker compose up -d', 'bash'],
  ['npm install express', 'bash'],
  ['let count = 2;\nreturn count;', 'javascript'],
  ['def hello(name):\n    print(name)', 'python'],
  ['import Foundation\nfunc hello() { print("Hello") }', 'swift'],
  ['SELECT name FROM users WHERE id = 42;', 'sql'],
  ['{"color": "blue", "count": 3}', 'json'],
  ['<div class="card">Hello!</div>', 'xml'],
  ['#!/bin/bash\necho "done"', 'bash'],
  ['services:\n  app:\n    image: latest', 'yaml']
]) {
  const result = syntax.tokenize(snippet);
  assert.equal(result.id, expected);
  assert.ok(result.tokens.length, expected);
}

const code = 'const emoji = "🗒️"; // text\nreturn 42;';
const {tokens} = syntax.tokenize(code, 'js');
assert.deepEqual(tokens.map(([start, end, kind]) => [code.slice(start, end), kind]), [
  ['const','keyword'], ['"🗒️"','string'], ['// text','comment'], ['return','keyword'], ['42','number']
]);
assert.equal(syntax.canonical('c++'), 'cpp');
assert.equal(syntax.canonical('c#'), 'csharp');
assert.equal(syntax.canonical('py'), 'python');
assert.equal(syntax.tokenize(code, 'unknown').id, 'javascript');
assert.deepEqual(syntax.tokenize(code, 'plaintext').tokens, []);
for (const [id, label] of syntax.languages) {
  assert.ok(label);
  assert.equal(syntax.tokenize(code, id).id, id);
}
console.log('Code block syntax detection, aliases, language overrides and Unicode token offsets passed.');
