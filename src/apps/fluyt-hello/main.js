const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('node:path')

ipcMain.handle('hello:user-data', () => app.getPath('userData'))

function createWindow() {
  const win = new BrowserWindow({
    width: 640,
    height: 420,
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  })
  win.loadFile(path.join(__dirname, 'index.html'))
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
