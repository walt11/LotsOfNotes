// A macOS URL event delivers a clip without opening a network port or writing an inbox to disk.
'use strict';
const {fileURLToPath} = require('node:url');
const prefix = 'lotsofnotes://clip/#v1.';
const take = 'lotsofnotes:clip-take';
const available = 'lotsofnotes:clip-available';
const lifetime = 5 * 60 * 1000;

// Embedded in the bookmark as well. All three representations of a source
// link carry the same routing parameters and omit known credentials/trackers.
function sourceAddress(value) {
  const address = new URL(value);
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password)
    throw new Error('Invalid web address.');
  address.hash = '';
  for (const key of [...address.searchParams.keys()]) {
    const compact = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (/^(utm|xamz|xgoog)/.test(compact) ||
        /token|password|apikey|secret|signature|session|credential|passcode/.test(compact) ||
        /^(auth|authorization|key|sig|pwd|sso|sid|ticket|jwt|email|private|code|state|fbclid|gclid|dclid|msclkid|mceid|mccid|igshid)$/.test(compact))
      address.searchParams.delete(key);
  }
  if (address.href.length > 2000) address.search = '';
  return address.href.length <= 2000 ? address.href : address.origin + '/';
}

function parseClip(raw) {
  if (typeof raw !== 'string' || raw.length > 30000 || !raw.startsWith(prefix))
    return null;
  const payload = raw.slice(prefix.length);
  if (!/^[\w-]+$/.test(payload))
    return null;
  try {
    const bytes = Buffer.from(payload, 'base64url');
    if (bytes.toString('base64url') !== payload)
      return null;
    const data = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (!data || !['selection', 'article', 'link'].includes(data.kind) || typeof data.title !== 'string' ||
        typeof data.text !== 'string' || typeof data.source !== 'string' || typeof data.truncated !== 'boolean' ||
        data.title.length > 600 || data.source.length > 2200 || Buffer.byteLength(data.text) > 12000)
      return null;
    const source = sourceAddress(data.source);
    const clean = s => s.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '').trim();
    const title = clean(data.title).replace(/\s+/g, ' ').slice(0, 300) || new URL(source).hostname;
    const text = clean(data.text);
    return {kind: text ? data.kind : 'link', title, text, source, truncated: data.truncated};
  } catch {
    return null;
  }
}

function install({app, ipcMain, BrowserWindow, shellWindows, indexFile}) {
  let queue = [], timer;
  function expire() {
    queue = queue.filter(item => Date.now() - item.time < lifetime);
  }
  function accepted(event) {
    const frame = event.senderFrame;
    try {
      return frame && frame === event.sender.mainFrame && shellWindows.has(event.sender) &&
          fileURLToPath(frame.url) === indexFile;
    } catch {
      return false;
    }
  }
  function show() {
    const windows = BrowserWindow.getAllWindows();
    const win = windows.find(w => w.isFocused() && shellWindows.has(w.webContents)) ||
        windows.find(w => shellWindows.has(w.webContents));
    if (!win || win.isDestroyed())
      return;
    if (win.isMinimized())
      win.restore();
    win.show();
    win.focus();
    win.webContents.send(available);
  }
  app.on('open-url', (event, url) => {
    if (typeof url !== 'string' || !/^lotsofnotes:/i.test(url))
      return;
    event.preventDefault();
    // Only the two canonical read-only destinations supported by the iOS app.
    // Reuse the bounded, expiring queue and the trusted main-frame check.
    const route = /^lotsofnotes:\/\/(note|notebook)\/([0-9a-f]{32})$/i.exec(url);
    const automation = /^lotsofnotes:\/\/action\/(new-note|new-notebook|tag|filter)\?([^#]{1,20000})$/.exec(url);
    const clip = automation ? {appLink:'action',id:url} : route ? {appLink:route[1].toLowerCase(), id:route[2].toLowerCase()} : parseClip(url);
    if (!clip)
      return;
    expire();
    if (queue.length >= 3)
      return;
    queue.push({clip, time: Date.now()});
    clearTimeout(timer);
    timer = setTimeout(expire, lifetime + 1);
    timer.unref?.();
    if (app.isReady())
      show();
  });
  ipcMain.handle(take, event => {
    if (!accepted(event))
      throw new Error('Open the Lots of Notes workspace to receive a clip.');
    expire();
    return queue.shift()?.clip || null;
  });
  app.once('will-quit', () => {
    queue = [];
    clearTimeout(timer);
  });
}
module.exports = {
  sourceAddress,
  parseClip,
  install
};
