'use strict';
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const vm = require('node:vm');
function loadAssets(archive) {
  const fd = fs.openSync(archive, 'r');
  let bundle;
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    const json = Buffer.alloc(header.readUInt32LE(12));
    fs.readSync(fd, json, 0, json.length, 16);
    const renderer = JSON.parse(json).files['main-html.bundle.js'];
    bundle = Buffer.alloc(renderer.size);
    fs.readSync(fd, bundle, 0, bundle.length, 8 + header.readUInt32LE(4) + Number(renderer.offset));
  } finally {
    fs.closeSync(fd);
  }
  const digest = createHash('sha256').update(bundle).digest('hex');
  if (digest !== '1c9d71338b9ff09705a6a461a05eb094ac08c912f05b65b3344f474226d4152f')
    throw Error('The tutorial test requires the pinned Joplin Desktop 3.7.24.');
  const text = bundle.toString();
  const start = text.indexOf('var dVo=S(');
  const end = text.indexOf(';var hVo=S(', start);
  if (start < 0 || end < 0) throw Error('Bundled Joplin welcome assets could not be located.');
  // Only evaluate the data module. Joplin's install code and Electron never run.
  const expression = text.slice(start + 'var dVo=S('.length, end);
  const getAssets = vm.runInNewContext('(' + expression.slice(0, -1) + ')');
  const output = {exports:{}};
  getAssets(output.exports, output);
  return output.exports.en_GB;
}

const assert = require('node:assert/strict');
const test = require('node:test');
const {randomBytes} = require('node:crypto');
const {isStock} = require('../app/tutorial.js');
const archive = '/Applications/Joplin.app/Contents/Resources/app.asar';

test('exact installed English desktop samples can be hidden without hiding personal edits', {skip: !fs.existsSync(archive)}, () => {
  const {notes} = loadAssets(archive);
  const installed = notes.filter(note => !note.platform || note.platform === 'desktop');
  assert.equal(installed.length, 5);
  const folder = {id:'example-welcome-folder', title:'Welcome!', parentId:''};
  for (const asset of installed) {
    // Reproduce WelcomeUtils.createWelcomeItems, which substitutes a new ID
    // for each supplied path when it installs resources in the profile.
    let body = asset.body;
    for (const file of Object.keys(asset.resources || {}))
      body = body.replaceAll('(' + file + ')', '(:/' + randomBytes(16).toString('hex') + ')');
    const note = {id:'fixture-note', notebookId:folder.id, title:asset.title, body, markupLanguage:1, tags:[]};
    assert.ok(isStock(note, folder), asset.title);
    assert.ok(isStock({...note,body:body.replaceAll('\n','\r\n')}, folder));
    for (const patch of [
      {title:asset.title+' '}, {body:body+' '}, {body:body.replace(/[a-z]/, 'X')},
      {notebookId:'other'}, {markupLanguage:2}, {tags:['Keep']}, {trashed:true},
      {body:body.replace(/\(:\/[0-9a-f]{32}\)/g,'(:/RESOURCE)')},
    ]) {
      if (patch.body === body) continue;
      assert.equal(isStock({...note,...patch}, folder), false, asset.title + ' with an edit');
    }
    assert.equal(isStock(note, {...folder, title:'My Welcome!'}), false);
    assert.equal(isStock(note, {...folder, parentId:'personal-folder'}), false);
  }
});
