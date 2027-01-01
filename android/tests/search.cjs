const {test} = require('node:test');
const assert = require('node:assert/strict');
const {personalInbox} = require('../web/model');
const source = require('node:fs').readFileSync(require.resolve('../web/mobile'),'utf8');
global.window = {};
require('../../app/saved-searches');
const harness = new Function('LotsSearches','personalInbox',`
    const current={scope:'all',query:''},prefs={space:'personal'};
    const rows=['a','b','c','d'].map((id,i)=>({id,type:1,title:'Café '+id,body:'text',f:{parent_id:'book'+i,updated_time:i}}));
    const books=rows.map((row,i)=>({id:row.f.parent_id,type:2,title:'Inbox',f:{parent_id:i===1?'book0':'',share_id:i===2?'team':''}}));
    const lib={org:{'member.d.book1':''},get:id=>books.find(b=>b.id===id)||rows.find(n=>n.id===id),tags:()=>[],all:()=>rows,visible:()=>true,space:()=>prefs.space};
    ${source.slice(source.indexOf('const secondaryMember ='),source.indexOf('const members ='))}
    const pinned=()=>false, starred=pinned, notes=()=>rows, plain=n=>n.body, links=()=>[], nameOf=x=>x.title;
    ${source.slice(source.indexOf('function sortKey('),source.indexOf('function list('))}
    ${source.slice(source.indexOf('const filters = {'),source.indexOf('function batch('))}
    return {rows,ids:q=>results('all',q).map(n=>n.id), toggle:q=>{current.query=q;searchFilters();return current.query}};
    function menu(_,entries){entries.find(([name])=>name==='Pinned')[1]()}
    function render(){}
`);
const {rows,ids,toggle}=harness(window.LotsSearches,personalInbox);
test('Only single-membership personal Inbox notes match Inbox only',()=>assert.deepEqual(ids('is:uncategorized'),['a']));
test('Search folds accents and matches entire filter tokens',()=>{
    assert.deepEqual(ids('cafe'),['d','c','b','a']);
    assert.deepEqual(ids('is:conflictual'),[]);
});
test('Filter toggles preserve other search words and ignore case',()=>assert.equal(toggle('IS:PINNED Café'),'Café'));
test('Invalid and unavailable saved scopes never expand to all notes or break the sidebar',()=>{
    const resolve = new Function(`
        const identifier=/^[a-f0-9]{32}$/,scopeTitles={all:'All Notes',quick:'Quick Access'};
        const books=()=>[{id:'b'.repeat(32)}];
        const lib={get:()=>({type:2}),visible:()=>true,all:()=>[]};
        ${source.slice(source.indexOf('function savedScope('),source.indexOf('const filters = {'))}
        return savedScope;
    `)();
    for (const value of [false,{},42,[], 'a'.repeat(32),'book:missing','tag:gone'])
        assert.ok(!resolve(value));
    for (const value of [undefined,null,'']) assert.equal(resolve(value),'all');
    assert.equal(resolve('quick'),'quick');
    assert.equal(resolve('b'.repeat(32)),'b'.repeat(32));
});
test('User edit date outranks a later metadata-only sync',()=>{
    rows[0].f.updated_time=50;
    rows[0].f.user_updated_time='1';
    rows[1].f.user_updated_time='0';
    assert.deepEqual(ids(''),['d','c','a','b']);
});
