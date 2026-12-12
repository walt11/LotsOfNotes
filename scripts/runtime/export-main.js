// Print the trusted workspace's note-only print surface through macOS.
'use strict';
function install({ipcMain, shellWindows}) {
  ipcMain.handle('lotsofnotes:note-output', async (event, kind) => {
    const {sender, senderFrame} = event;
    if (!senderFrame || senderFrame !== sender.mainFrame || !shellWindows.has(sender))
      throw new Error('Open the note in Lots of Notes first.');
    if (kind === 'pdf')
      return sender.printToPDF({printBackground:true, preferCSSPageSize:true});
    if (kind !== 'print') throw new Error('Unknown print format.');
    return new Promise((resolve, reject) => {
      sender.print({silent:false, printBackground:true}, (success, reason) => {
        if (success) resolve(true);
        else if (/cancel/i.test(reason)) resolve(false);
        else reject(new Error(reason || 'The print dialog could not complete the job.'));
      });
    });
  });
}
module.exports = {install};
