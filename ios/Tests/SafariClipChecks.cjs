'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname,'../ShareExtension/SafariCapture.js'),'utf8');
const txt = nodeValue => ({nodeType:3,nodeValue});
function el(localName, children, hidden = false) {
  return {nodeType:1,localName,childNodes:children,hidden,matches(selector) {
    return selector.split(',').includes(localName) || this.hidden;
  }};
}
const root = el('article',[
  el('h1',[txt('Garden notes')]),el('nav',[txt('Archive links')]),
  el('p',[txt('Plant '),el('strong',[txt('rosemary')]),txt(' now.')]),
  el('form',[el('textarea',[txt('private entered value')])]),
  el('ul',[el('li',[txt('Water it')]),el('li',[txt('Give it sun')])]),
  el('p',[txt('hidden text')],true),el('script',[txt('do not run')]),el('pre',[txt('a\n b')])]);
function read(selection='',source=root,protocol='https:') {
  const context = {document:{title:'Herbs',body:source,querySelector:()=>source},
    location:{protocol,href:'https://example.org/herbs'},window:{getSelection:()=>selection},
    getComputedStyle:()=>({display:'block',visibility:'visible'})};
  vm.runInNewContext(script,context);
  let result;
  context.ExtensionPreprocessingJS.run({completionFunction:value=>{result=JSON.parse(JSON.stringify(value));}});
  return result;
}
const article = read();
assert.equal(article.title,'Herbs');
assert.deepEqual(article.blocks.map(x=>x.kind),['h1','p','li','li','code']);
assert.equal(article.blocks[1].text,'Plant rosemary now.');
assert.equal(article.blocks.at(-1).text,'a\n b');
assert.deepEqual(read('Just this\nselection').blocks.map(x=>x.text),['Just this','selection']);
assert.equal(read('',root,'file:').blocks.length,0);
const long = read('',el('article',[el('p',[txt('q'.repeat(750005))])]));
assert.equal(long.truncated,true);
assert.equal(long.blocks[0].text.length,750000);
console.log('PASS: Safari selected text, article blocks, private controls, local pages and bounded long-page capture.');
