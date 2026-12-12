'use strict';
(() => {
  const { ipcRenderer } = require('electron');
  let active = false;
  window.lotsSetShellActive = function(visible) {
    active = visible === true;
    ipcRenderer.send('lotsofnotes:shell-visible', active);
  };
  ipcRenderer.on('lotsofnotes:menu-action', (_event, action) => {
    if (active) window.dispatchEvent(new CustomEvent('lots-menu-action', { detail: action }));
  });
})();
