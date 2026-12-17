const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('hello', {
  userData: () => ipcRenderer.invoke('hello:user-data')
})
