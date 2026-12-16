// Exercise both production catalog codecs, in both directions, without a server.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
global.window = new EventTarget();
require('../app/organization.js');
const {backend,fields,index} = window.LotsOrganization;
const [mode, file] = process.argv.slice(2);
const notebook = '1'.repeat(32), tag = '2'.repeat(32), first = '3'.repeat(32), second = '4'.repeat(32);
const tagKey = 'tag:personal:' + tag;
const rows = [{id:notebook,title:'Example'}];
const core = {
  Setting: {value: ()=>'a'.repeat(32)},
  Folder: {
    all: async()=>rows,
    load: async id=>rows.find(row=>row.id===id),
    save: async row=>{
      if (!row.id) rows.push({...row,id:require('node:crypto').randomBytes(16).toString('hex'),updated_time:Date.now()});
      else Object.assign(await core.Folder.load(row.id),row);
    }
  }
};
const api = backend({ready:Promise.resolve(),getCore:()=>core,readOnly:()=>false});
async function run() {
  if (mode==='write') {
    await api.preference('tree.personal',notebook);
    await api.preference('labels.personal',tag);
    await api.preference('muted.'+tag,'1');
    await api.cover(notebook,'folder-lilac');
    await api.arrange(notebook,[second,first],undefined);
    await api.sort('book:'+notebook,'created:asc');
    await api.sort(tagKey,'title:desc');
    await api.sort('default','updated:asc');
    fs.writeFileSync(file,JSON.stringify(rows.slice(1).map(row=>row.user_data)));
  } else {
    const notebooks = JSON.parse(fs.readFileSync(file,'utf8')).map((user_data,i)=>({
      id:String(i+5).repeat(32),organization:fields({user_data})
    }));
    const {entries}=index({notebooks});
    assert.equal(entries.get('muted.'+tag).d,1);
    assert.equal(entries.get('tree.personal').v,notebook+','+first);
    assert.equal(entries.get('cover.'+notebook).v,'book-cobalt');
    assert.equal(entries.get('sort.book:'+notebook).d,1);
    assert.equal(entries.get('sort.'+tagKey).v,'created:asc');
    assert.equal(entries.get('order.'+notebook).v,[first,second].join(','));
    console.log('PASS: Mac to iOS and back through the native organization catalog and Joplin wire format.');
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
