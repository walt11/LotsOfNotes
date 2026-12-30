// Runs before the upstream entry point, before Chromium creates any sessions.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app, ipcMain, Menu, BrowserWindow } = require('electron');
const { fileURLToPath } = require('node:url');

function storageRoot() {
  const testHome = process.env.LOTSOFNOTES_TEST_HOME;
  if (!testHome) return path.join(app.getPath('appData'), 'LotsOfNotes');
  const full = fs.realpathSync(testHome);
  const roots = [os.tmpdir(), '/tmp'].map(p => fs.realpathSync(p));
  if (!roots.some(dir => full.startsWith(dir + path.sep)) ||
      !fs.lstatSync(path.join(full, '.lotsofnotes-test-home')).isFile()) {
    throw new Error('A test home must be a marked temporary directory.');
  }
  return full;
}

const root = storageRoot();
const profile = path.join(root, 'profile');
const userData = path.join(root, 'electron');
for (const p of [profile, userData, path.join(root, 'Backups')]) fs.mkdirSync(p, { recursive: true, mode: 0o700 });
// Electron has selected the existing Keychain service by ready. Use the
// public name before constructing native menus or opening windows.
app.once('ready', () => {
  if (app.name === 'Lots of Notes') app.setName('LotsOfNotes');
});
app.setPath('userData', userData);
app.setPath('sessionData', userData);
app.setPath('crashDumps', path.join(userData, 'Crashpad'));
app.setAppLogsPath(path.join(root, 'logs'));

// The renderer obtains these arguments from the main process, so the same
// restriction protects both the database and its single-instance lock.
for (let i = process.argv.length - 1; i > 0; i--) {
  // Electron has already opened the test pipe. Joplin rejects this Chromium switch.
  if (process.env.LOTSOFNOTES_TEST_HOME && process.argv[i] === '--remote-debugging-pipe') {
    process.argv.splice(i, 1);
    continue;
  }
  if (process.argv[i] === '--profile') process.argv.splice(i, 2);
  else if (process.argv[i].startsWith('--profile=')) process.argv.splice(i, 1);
}
process.argv.splice(1, 0, '--profile', profile);

const shellWindows = new WeakSet();
const writingPanes = new Map();
const paneMenus = new WeakMap();
let activeMenu;
let focusedContent;
let workspaceMenu;
const installMenu = Menu.setApplicationMenu.bind(Menu);

function activeShell() {
  return focusedContent && !focusedContent.isDestroyed() && shellWindows.has(focusedContent) &&
    BrowserWindow.getFocusedWindow()?.webContents === focusedContent;
}

function command(label, action, accelerator) {
  return {
    label, accelerator,
    click() {
      // A menu can stay open while focus moves. Neither a stale shell
      // shortcut nor its native fallback belongs to a newly focused window.
      if (activeMenu !== workspaceMenu || !focusedContent ||
          BrowserWindow.getFocusedWindow()?.webContents !== focusedContent) return;
      if (activeShell()) focusedContent.send('lotsofnotes:menu-action', action);
      else if (activeMenu === workspaceMenu && (action === 'undo' || action === 'redo'))
        BrowserWindow.getFocusedWindow()?.webContents[action]();
    },
  };
}

// Native menu roles only see Chromium edits. The focused writer also tracks
// changes such as checkbox clicks and attachment display modes.
function editExtras(send, detached=false) {
  return [{role:'pasteAndMatchStyle',accelerator:'Command+Shift+V'}, {role:'selectAll'},
    {type:'separator'},send('Copy as Markdown','writer:copy-markdown'),send('Paste from Markdown','writer:paste-markdown'),
    ...(detached?[]:[send('Insert Image…','writer:image'),send('Insert File…','writer:attach')]),
    {label:'Emoji & Symbols',click:()=>app.showEmojiPanel()}];
}
function formatMenu(send, detached=false) {
  const item=(label,id)=>send(label,'writer:'+id);
  const group=(label,items)=>({label,submenu:items.map(([name,id])=>item(name,id))});
  return {label:'Format',submenu:[
    group('Paragraph',[['Body','body'],...Array.from({length:6},(_,i)=>['Heading '+(i+1),'h'+(i+1)])]),
    item('Bold','bold'),item('Italic','italic'),item('Underline','underline'),item('Strikethrough','strike'),
    item('Subscript','subscript'),item('Superscript','superscript'),item('Font and Size…','font'),
    item('Text Color…','ink'),item('Highlight…','highlight'),
    group('Alignment',[['Left','left'],['Center','center'],['Right','right'],['Justify','justify']]),
    group('Lists',[['Bullet List','bullets'],['Numbered List','numbers'],['Checklist','checklist'],['Toggle Task','toggle-task'],
      ['Indent','indent'],['Outdent','outdent'],['Move Up','move-up'],['Move Down','move-down']]),
    group('Table',[['Insert Table','table'],['Insert Row Above','row-above'],['Insert Row Below','row-below'],
      ['Insert Column Left','column-left'],['Insert Column Right','column-right'],
      ['Delete Row','delete-row'],['Delete Column','delete-column'],['Delete Table','delete-table']]),
    group('Collapsible Section',[['Create or Toggle','toggle-section'],['Expand All','expand-all'],['Collapse All','collapse-all'],['Ungroup Section','ungroup-section']]),
    item('Quote','quote'),item('Inline Code','inline-code'),item('Code Block','code'),item('Divider','divider'),
    item('Page Break','page-break'),item('Add Link…','link'),
    ...(detached?[]:[item('Embed Video…','video'),item('TeX Formula…','formula')]),
    item('Date and Time','datetime'),item('Date…','dates'),item('Time…','times'),
    item('Remove All Links','unlink-all'),item('Clear Formatting','clear-format')
  ]};
}
function historyItems(send) {
  return [send('Undo', 'undo', 'Command+Z'), send('Redo', 'redo', 'Command+Shift+Z')];
}

const checkUpdates = require('./updates-main.js').install({app, ipcMain, trustedWorkspace, root, writingPanes, shellWindows});
const updateMenu = () => [
  {label:'Check for Updates…', click:checkUpdates},
  ...(checkUpdates?.menu ? [checkUpdates.menu()] : [])
];
function getWorkspaceMenu() {
  if (workspaceMenu) return workspaceMenu;
  workspaceMenu = Menu.buildFromTemplate([
    { label: 'LotsOfNotes', submenu: [
      { role: 'about' }, ...updateMenu(), { type: 'separator' },
      command('Settings…', 'settings', 'Command+,'),
      { type: 'separator' }, { role: 'services' }, { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { role: 'quit' },
    ] },
    { label: 'File', submenu: [
      command('New Note', 'new-note', 'Command+N'),
      command('New Notebook…', 'new-book', 'Command+Shift+N'), { type: 'separator' },
      command('New from Template…', 'from-template'), command('Save as Template…', 'save-template'),
      command('Import Markdown files…', 'import-md'), command('Import Markdown with files and folders…','import-portable'),
      command('Import from another app…','import-other'),
      command('Import from UpNote…', 'import-upnote'),
      command('Install Web Clipper…', 'web-clipper'),
      {label:'Export Note', submenu:[command('Markdown only…','export-md'),command('Markdown with files and folders…','export-portable-note'),command('HTML…','export-html'),command('Plain Text…','export-txt'),command('PDF…','export-pdf')]},
      command('Print or Save PDF…','print','Command+P'), { type: 'separator' },
      command('Save Note', 'save', 'Command+S'), command('Sync Now', 'sync'),
      { type: 'separator' }, { role: 'close' },
    ] },
    { label: 'Edit', submenu: [
      ...historyItems(command), { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, ...editExtras(command),
      { type: 'separator' },
      command('Find in Note…', 'find', 'Command+F'),
      command('Find and Replace…', 'replace', 'Command+R'),
      command('Search Notes…', 'global-search', 'Command+G'),
      command('Search All Accessible Spaces…','search-spaces'),
    ] },
    formatMenu(command),
    { label: 'View', submenu: [
      {label:'Keep Window on Top',type:'checkbox',accelerator:'Command+Shift+K',click(item) {
        const win=BrowserWindow.getFocusedWindow();
        if (win && activeShell()) win.setAlwaysOnTop(item.checked);
      }},
      command('Switch Space…', 'spaces', 'Command+J'),
      command('Lock App', 'app-lock', 'Command+L'),
      command('Note Information', 'info', 'Command+Shift+I'),
      command('Toggle Formatting Bar', 'format-toolbar', 'Command+Shift+A'),
      command('Toggle Focus Mode', 'focus', 'Command+Shift+F'), command('Reset Pane Widths', 'reset-layout'),
      command('Toggle Sidebar', 'sidebar', 'Command+Shift+\\'),
      { type: 'separator' },
      command('Toggle Quick Access', 'star', 'Command+Shift+S'),
      command('Toggle Pinned Note', 'pin', 'Command+Shift+P'),
      { type: 'separator' }, { role: 'togglefullscreen' },
    ] },
    { role: 'windowMenu' },
  ]);
  return workspaceMenu;
}

// The note model drives an offscreen upstream selection. Its menu would send
// commands to that selection. Native menu actions belong to our focused editor.
function ensureWorkspaceMenu() {
  if (!activeMenu) installMenu(activeMenu = getWorkspaceMenu());
}
Menu.setApplicationMenu = () => {
  if (app.isReady()) ensureWorkspaceMenu();
};
app.once('ready', ensureWorkspaceMenu);
function getWriterMenu(owner, child) {
  if (paneMenus.has(child)) return paneMenus.get(child);
  const active = () => !child.isDestroyed() && !owner.isDestroyed() && writingPanes.get(owner) === child &&
    focusedContent === child.webContents && BrowserWindow.getFocusedWindow() === child;
  const send = (label,action,accelerator) => ({label,accelerator,click(){
    if (!active()) return;
    if (action.startsWith('writer:') || ['find', 'replace', 'undo', 'redo'].includes(action)) child.webContents.send('lots:load-editor',{action});
    else if (shellWindows.has(owner)) owner.send('lots:writer-command',action);
  }});
  const menu = Menu.buildFromTemplate([
    {label:'LotsOfNotes',submenu:[{role:'about'},...updateMenu(), {role:'services'}, {role:'hide'}, {role:'quit'}]},
    {label:'File',submenu:[send('Save Note','save','Command+S'), send('Sync Now','sync'), {role:'close'}]},
    {label:'Edit',submenu:[...historyItems(send),{type:'separator'},{role:'cut'},{role:'copy'},
      {role:'paste'},...editExtras(send,true),{type:'separator'},send('Find in Note…','find','Command+F'),
      send('Find and Replace…','replace','Command+R')]},
    formatMenu(send,true),
    {label:'View',submenu:[{label:'Keep Window on Top',type:'checkbox',accelerator:'Command+Shift+K',
      click(item){ if (active()) child.setAlwaysOnTop(item.checked); }},{role:'togglefullscreen'}]},
    {role:'windowMenu'}
  ]);
  paneMenus.set(child,menu);
  return menu;
}
function selectMenu(contents) {
  focusedContent = contents;
  let next = getWorkspaceMenu();
  for (const [owner,child] of writingPanes) {
    if (!child.isDestroyed() && contents === child.webContents) { next = getWriterMenu(owner,child); break; }
  }
  if (next !== activeMenu) installMenu(activeMenu = next);
}
app.on('browser-window-focus', (_event, window) => selectMenu(window.webContents));

// Cache eviction has one owner per profile. Additional workspace windows may
// hold unsaved edits or external file watchers in their own renderer.
ipcMain.on('lotsofnotes:cache-single-workspace', event => {
  const index = path.join(__dirname, '..', 'index.html');
  function isWorkspace(contents) {
    try { return fileURLToPath(contents.getURL()) === index; } catch { return false; }
  }
  event.returnValue = event.senderFrame === event.sender.mainFrame && isWorkspace(event.sender) &&
    BrowserWindow.getAllWindows().filter(win => isWorkspace(win.webContents)).length === 1;
});

ipcMain.on('lotsofnotes:shell-visible', (event, visible) => {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame) return;
  let file;
  try { file = fileURLToPath(frame.url); } catch { return; }
  if (file !== path.join(__dirname, '..', 'index.html')) return;
  if (visible === true) {
    shellWindows.add(event.sender);
    startup?.healthy();
    require('./update-progress.js').finish(root,require('./mac-version.json').build);
  }
  else {
    shellWindows.delete(event.sender);
    videos.get(event.sender)?.destroy();
    event.sender.setIgnoreMenuShortcuts(false);
  }
  if (visible !== true) {
    const child = writingPanes.get(event.sender);
    if (child && !child.isDestroyed()) child.destroy();
  }
  const focused = BrowserWindow.getFocusedWindow();
  if (!focused || focused.webContents === event.sender) selectMenu(event.sender);
});

const simple = new Set(['j', 'l', 'n', 'g', 'f', 'r', ',', 'b', 'i', 's']);
const shifted = new Set(['a', 'i', 'n', 'f', 's', 'p', '\\', '|']);
app.on('web-contents-created', (_event, contents) => {
  contents.on('before-input-event', (_event, input) => {
    if (!shellWindows.has(contents)) return;
    const keys = input.shift ? shifted : simple;
    const custom = input.meta && ['+', '=', '-', '0'].includes(input.key) ||
      input.meta && !input.control && !input.alt && keys.has(input.key.toLowerCase());
    contents.setIgnoreMenuShortcuts(custom);
  });
});
// Resolve device-only opaque links in the main process. Never run a path supplied by note HTML.
function trustedWorkspace(event) {
  try {
    return event.senderFrame && event.senderFrame===event.sender.mainFrame && shellWindows.has(event.sender) &&
      fileURLToPath(event.senderFrame.url)===path.join(__dirname,'..','index.html');
  } catch { return false; }
}
const videos = new WeakMap();
ipcMain.handle?.('lots:pick-local',async event=>{
  if (!trustedWorkspace(event)) return;
  const result=await require('electron').dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
    title:'Link on this Mac only',properties:['openFile','openDirectory']});
  if (result.canceled || !result.filePaths[0] || !trustedWorkspace(event)) return;
  const file=result.filePaths[0], id=require('node:crypto').randomBytes(16).toString('hex');
  const folder=path.join(userData,'local-links');
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  fs.writeFileSync(path.join(folder,id),file,{flag:'wx',mode:0o600});
  return {url:'lotsofnotes://local/'+id,name:path.basename(file)};
});
ipcMain.handle?.('lots:show-local',(event,url)=>{
  if (!trustedWorkspace(event) || typeof url!=='string' || !/^lotsofnotes:\/\/local\/[a-f0-9]{32}$/.test(url)) return;
  let file;
  try { file=fs.readFileSync(path.join(userData,'local-links',url.slice(-32)),'utf8'); } catch {}
  if (!file || !fs.existsSync(file)) throw Error('This link is unavailable on this Mac.');
  require('electron').shell.showItemInFolder(file);
});
ipcMain.on('lots:video',(event,url)=>{
  if (!trustedWorkspace(event) || typeof url!=='string' ||
      !/^https:\/\/(?:www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}|player\.vimeo\.com\/video\/\d{5,15}|geo[.]dailymotion[.]com\/player\/[a-zA-Z0-9_-]{1,64}[.]html[?]video=[a-zA-Z0-9]{1,32})$/.test(url)) return;
  const owner=event.sender;
  videos.get(owner)?.destroy();
  const player=new BrowserWindow({width:760,height:475,parent:BrowserWindow.fromWebContents(owner),
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'lots-video'}});
  videos.set(owner,player);
  const web=player.webContents;
  web.session.setPermissionRequestHandler((_wc,_p,respond)=>respond(false));
  web.session.setPermissionCheckHandler(()=>false);
  const isolated=web.session, blockDownload=event=>event.preventDefault();
  isolated.on('will-download',blockDownload);
  player.once('closed',()=>isolated.removeListener('will-download',blockDownload));
  web.setWindowOpenHandler(()=>({action:'deny'}));
  web.on('will-navigate',event=>event.preventDefault());
  web.on('will-redirect',event=>event.preventDefault());
  player.once('closed',()=>{ if (videos.get(owner)===player) videos.delete(owner); });
  player.loadURL(url,{httpReferrer:'https://net.lotsofnotes.mac-desktop/'}).catch(()=>{ if(!player.isDestroyed()) player.destroy(); });
});
require('./export-main.js').install({ipcMain, shellWindows});
require('./clipper-main.js').install({app, ipcMain, BrowserWindow, shellWindows, indexFile:path.join(__dirname, '..', 'index.html')});
require('./privacy-main.js').install({app, ipcMain, BrowserWindow, profile, indexFile: path.join(__dirname, '..', 'index.html')});
let startup;
if (app.isPackaged && process.versions?.electron) {
  require('./backup-codec.js').install({ipcMain,trustedWorkspace,safeStorage:require('electron').safeStorage});
  startup=require('./reliability.js').startup(root,require('./mac-version.json'),require('electron'));
}
if (!startup?.stop) require('../main.bundle.js');

// One isolated writing window per workspace. Only the opener owns the draft and database.
ipcMain.on('lots:writing-pane',(event,request)=>{
  const owner=event.sender;
  if(!event.senderFrame || event.senderFrame!==owner.mainFrame || (request && !shellWindows.has(owner))) return;
  try {
    if(fileURLToPath(event.senderFrame.url)!==path.join(__dirname,'..','index.html')) return;
  } catch { return; }
  const old=writingPanes.get(owner);
  if(request?.message || request?.action==='writing-settings'){if(old && !old.isDestroyed())old.webContents.send('lots:load-editor',request);return;}
  if(old && !old.isDestroyed())old.destroy();
  if(!request?.id)return;
  const child=new BrowserWindow({width:710,height:750,minWidth:365,minHeight:340,show:false,webPreferences:{
    sandbox:true,nodeIntegration:false,contextIsolation:true,preload:path.join(__dirname,'detached-preload.js')
  }});
  writingPanes.set(owner,child);
  const close=()=>{if(!child.isDestroyed()) child.destroy();};
  owner.once('destroyed',close);
  owner.once('did-start-loading',close);
  child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  child.webContents.on('will-navigate',e=>e.preventDefault());
  child.once('closed',()=>{
    owner.removeListener('destroyed',close);
    owner.removeListener('did-start-loading',close);
    if (writingPanes.get(owner)!==child) return;
    writingPanes.delete(owner);
    if(!owner.isDestroyed())owner.send('lots:editor-closed',request.id);
  });
  child.loadFile(path.join(__dirname,'detached.html')).then(()=>{
    if(child.isDestroyed())return;
    if(owner.isDestroyed() || !shellWindows.has(owner) || writingPanes.get(owner)!==child) return close();
    child.webContents.send('lots:load-editor',request);
    child.show();
  }).catch(close);
});
ipcMain.on('lots:edit',(event,snapshot)=>{
  for(const [owner,child] of writingPanes){
    if(!child.isDestroyed() && event.sender===child.webContents && event.senderFrame===event.sender.mainFrame &&
      !owner.isDestroyed()) owner.send('lots:editor-change',snapshot);
  }
});
