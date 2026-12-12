'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');

test('the private profile keeps its branded menu across startup, sync updates, and focus changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lots-menu-'));
  try {
    fs.writeFileSync(path.join(root, '.lotsofnotes-test-home'), '');
    const app = Object.assign(new EventEmitter(), {
      setName() {}, setPath() {}, setAppLogsPath() {}, isReady: () => true,
    });
    const ipcMain = new EventEmitter();
    const installed = [];
    const clicked = [];
    const nativeHistory = [];
    const nativeFrame = { url: pathToFileURL('/bundle/index.html').href };
    const contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      getURL: () => nativeFrame.url,
      mainFrame: nativeFrame,
      send: (name, action) => clicked.push([name, action]),
      undo: () => nativeHistory.push('undo'),
      redo: () => nativeHistory.push('redo'),
      setIgnoreMenuShortcuts() {},
    });
    const Menu = {
      setApplicationMenu: menu => installed.push(menu),
      buildFromTemplate: template => template,
    };
    let focusedWindow = { webContents: contents };
    let child;
    class BrowserWindow extends EventEmitter {
      static getFocusedWindow(){return focusedWindow;}
      static getAllWindows(){return windows;}
      constructor() {
        super();
        child=this;
        this.webContents=Object.assign(new EventEmitter(), {
          setWindowOpenHandler(){},send:(channel,payload)=>clicked.push([channel,payload.action])
        });
      }
      isDestroyed(){return !!this.destroyed;}
      destroy(){this.destroyed=true;this.emit('closed');}
      setAlwaysOnTop(checked){this.pinned=checked;}
      async loadFile() {}
      show(){}
    }
    const input = { argv: ['LotsOfNotes', '--profile=/elsewhere', '--profile', '/another/library'], env: { LOTSOFNOTES_TEST_HOME: root } };
    const windows = [focusedWindow];
    const electron = { app, ipcMain, Menu, BrowserWindow };
    const code = fs.readFileSync(path.join(__dirname, '../scripts/runtime/main-entry.js'), 'utf8');
    vm.runInNewContext(code, {
      process: input, __dirname: '/bundle/lots',
      require: name => name === 'electron' ? electron : name === '../main.bundle.js' ? {} : ['./privacy-main.js','./export-main.js','./clipper-main.js'].includes(name) ? {install() {}} : require(name),
    });
    assert.deepEqual(input.argv.slice(1), ['--profile', path.join(fs.realpathSync(root), 'profile')]);
    const event = { sender: contents, senderFrame: nativeFrame };
    windows.push({webContents:{getURL:() => 'about:blank'}});
    ipcMain.emit('lotsofnotes:cache-single-workspace',event);
    assert.equal(event.returnValue,true, 'Non-workspace windows permit cleanup');
    windows.push({webContents:{getURL:() => nativeFrame.url+'#secondary'}});
    ipcMain.emit('lotsofnotes:cache-single-workspace',event);
    assert.equal(event.returnValue,false, 'An additional workspace suspends cleanup');
    windows.pop();
    const subframe = {sender:contents,senderFrame:{url:'about:blank'}};
    ipcMain.emit('lotsofnotes:cache-single-workspace',subframe);
    assert.equal(subframe.returnValue,false);
    const oldNative = {};
    const updatedNative = {};
    Menu.setApplicationMenu(oldNative);
    assert.equal(installed.length, 1);
    assert.equal(installed[0][0].label, 'Lots of Notes');
    app.emit('ready');
    ipcMain.emit('lotsofnotes:shell-visible', event, true);
    const workspaceMenu = installed.at(-1);
    assert.notEqual(workspaceMenu, oldNative);
    Menu.setApplicationMenu(updatedNative);
    assert.equal(installed.at(-1), workspaceMenu);
    workspaceMenu.find(item => item.label === 'File').submenu[0].click();
    assert.deepEqual(clicked, [['lotsofnotes:menu-action', 'new-note']]);
    const edit = workspaceMenu.find(item => item.label === 'Edit').submenu;
    assert.deepEqual(['Find Next','Find Previous','Search Notes…'].map(label => edit.find(item => item.label === label).accelerator),
      ['Command+G','Command+Shift+G','Command+Alt+F']);
    const history = menu => {
      const edit = menu.find(m => m.label === 'Edit').submenu;
      for (const [name, accelerator] of [['Undo','Command+Z'], ['Redo','Command+Shift+Z']]) {
        const item = edit.find(action => action.label === name);
        assert.equal(item.accelerator, accelerator);
        item.click();
      }
    };
    history(workspaceMenu);
    assert.deepEqual(clicked.splice(1), [['lotsofnotes:menu-action', 'undo'], ['lotsofnotes:menu-action', 'redo']]);
    assert.deepEqual(nativeHistory, []);
    ipcMain.emit('lotsofnotes:shell-visible', { sender: contents, senderFrame: { url: 'about:blank' } }, false);
    assert.equal(installed.at(-1), workspaceMenu);
    ipcMain.emit('lotsofnotes:shell-visible', event, false);
    assert.equal(installed.at(-1), workspaceMenu);
    workspaceMenu.find(item => item.label === 'File').submenu[0].click();
    history(workspaceMenu);
    assert.deepEqual(nativeHistory, ['undo', 'redo']);
    assert.equal(clicked.length, 1);
    ipcMain.emit('lotsofnotes:shell-visible', event, true);
    ipcMain.emit('lots:writing-pane',event,{id:'note'});
    const owner = focusedWindow;
    focusedWindow = child;
    workspaceMenu.find(item => item.label === 'File').submenu[0].click();
    history(workspaceMenu);
    assert.equal(clicked.length,1,'Focus transition cannot deliver a stale menu to the workspace');
    app.emit('browser-window-focus',{},child);
    const writer = installed.at(-1);
    assert.notEqual(writer,workspaceMenu);
    const menu = title => writer.find(m=>m.label===title).submenu;
    assert.ok(!menu('File').some(item=>item.label==='New Note'));
    history(writer);
    assert.deepEqual(clicked.splice(1), [['lots:load-editor', 'undo'], ['lots:load-editor', 'redo']]);
    menu('File')[0].click();
    menu('File')[1].click();
    menu('Edit').find(m=>m.label==='Find in Note…').click();
    menu('View')[0].click({checked:true});
    assert.equal(child.pinned,true);
    assert.deepEqual(clicked.slice(1),[
      ['lots:writer-command','save'], ['lots:writer-command','sync'], ['lots:load-editor','find']
    ]);
    focusedWindow=owner;
    app.emit('browser-window-focus',{},owner);
    assert.equal(installed.at(-1),workspaceMenu);
    menu('File')[0].click();
    history(writer);
    assert.equal(clicked.length,4,'Stale writer commands are ignored');
    const hidden = child;
    ipcMain.emit('lotsofnotes:shell-visible', event, false);
    assert.equal(hidden.isDestroyed(),true,'Hiding the workspace must close its secondary editor');
    ipcMain.emit('lots:writing-pane', {sender:contents,senderFrame:null},{id:'ignored'});
    assert.equal(child,hidden);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
