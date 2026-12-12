const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  load: month => ipcRenderer.invoke('month:load', month),
  loadParameters: () => ipcRenderer.invoke('parameters:load'),
  saveParameters: data => ipcRenderer.invoke('parameters:save', data),
  save: (month, data) => ipcRenderer.invoke('month:save', month, data),
  previous: month => ipcRenderer.invoke('month:previous', month),
  pickAttachment: () => ipcRenderer.invoke('attachment:pick'),
  saveAttachment: (attachment, asPdf = false) => ipcRenderer.invoke('attachment:save', attachment, asPdf),
  reportsExist: month => ipcRenderer.invoke('reports:exist', month),
  exportReports: (month, data, detailed, replaceReports) => ipcRenderer.invoke('reports:export', month, data, detailed, replaceReports),
  onMenu: callback => ipcRenderer.on('menu:action', (_event, action) => callback(action)),
  receipt: (month, receipt) => ipcRenderer.invoke('receipt:create', month, receipt),
  open: file => ipcRenderer.invoke('file:open', file)
});
