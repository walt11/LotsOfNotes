// Uses the KaTeX, Markdown parser and synchronizer from the installed Joplin.
'use strict';
const assert = require('node:assert/strict');
let savedId, expectedBody;
async function verifyFormula(core, api) {
  const tex = String.raw`\frac{a_1 + a_2}{\sqrt{x^2 + 1}}`;
  assert.match(api.formulaMarkup(tex,false), /<mfrac>/);
  assert.match(api.formulaMarkup(tex,true), /display="block"/);
  assert.match(api.formulaMarkup(String.raw`\int_0^1 x\,dx`,true), /<mo[^>]*>∫/);
  assert.throws(() => api.formulaMarkup(String.raw`\frac{1`,false), /parse error/i);
  assert.throws(() => api.formulaMarkup('x'.repeat(3001),false), /too long/);
  assert.throws(() => api.formulaMarkup(String.raw`\def\a{\a}\a`,false), /expansions/);
  for (const tex of [String.raw`\href{file:///sample}{x}`,String.raw`\includegraphics{https://example.org/track}`,
      String.raw`\htmlId{sample}{x}`]) {
    try {
      assert.doesNotMatch(api.formulaMarkup(tex,false), /<a\b|<img\b|<mglyph\b|(?:href|src|id)=/);
    } catch (e) {if (e.name !== 'ParseError') throw e;}
  }
  assert.match(api.renderMarkdown('Value $x^2$.'), /data-lon-formula="x\^2"/);
  assert.match(api.renderMarkdown('$$\n' + tex + '\n$$'), /data-lon-display="block"/);
  assert.doesNotMatch(api.renderMarkdown('A `$x^2$` code sample'), /data-lon-formula/);
  const folder = await api.createNotebook('Formula checks');
  expectedBody = '<p>Energy <span class="joplin-editable"><span class="joplin-source" hidden ' +
    'data-joplin-language="katex" data-joplin-source-open="$" data-joplin-source-close="$">E=mc^2</span>' +
    '<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline"><mrow><mi>E</mi><mo>=</mo>' +
    '<mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></mrow></math></span>.</p>';
  savedId = await api.createNote(folder,'Physics',expectedBody);
  assert.equal((await core.Note.load(savedId)).body,expectedBody);
  assert.doesNotMatch(api.textFromHtml(expectedBody),/mc\^2/);
}
async function verifySyncedFormula(core) {
  assert.equal((await core.Note.load(savedId)).body,expectedBody);
  console.log('PASS: bundled KaTeX inline/block math, finite rendering, Joplin Markdown math tokens, and rich formula sync.');
}
module.exports = {verifyFormula,verifySyncedFormula};
