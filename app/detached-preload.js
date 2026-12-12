const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('writerBridge',{
  receive: handler=>ipcRenderer.on('lots:load-editor',(_,data)=>handler(data)),
  send: data=>ipcRenderer.send('lots:edit',data)
});
