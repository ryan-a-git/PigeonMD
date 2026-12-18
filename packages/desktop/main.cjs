/**
 * PigeonMD desktop app. Runs the bundled server (dist/index.mjs) in-process
 * on an ephemeral localhost port and points a BrowserWindow at it.
 */
const { app, BrowserWindow, screen, shell } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

// Finder launches apps without the shell PATH used by Git credential helpers.
if (process.platform === 'darwin') {
  process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':')
}

// Native drag regions can swallow pointer events before CSS :hover sees them.
function trackTitleStrip(win) {
  let hovered = false
  let timer
  let settleTimer
  let outside = false
  function setHover(next) {
    if (next === hovered || win.isDestroyed()) return
    hovered = next
    void win.webContents.executeJavaScript(
      `document.documentElement.toggleAttribute('data-title-hover', ${next})`
    ).catch(() => {})
  }
  function update() {
    if (settleTimer || win.isDestroyed()) return
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()
    const y = cursor.y - bounds.y
    const inside = y >= 0 && y < 36 && cursor.x >= bounds.x && cursor.x < bounds.x + bounds.width
    // A cursor sample can precede the matching macOS window move notification.
    if (inside || outside) setHover(inside)
    outside = !inside
  }
  function moving() {
    if (!timer || win.isDestroyed()) return
    // macOS emits repeated move events during a drag. Keep the strip lit until
    // the window and pointer coordinates have settled, including across displays.
    clearTimeout(settleTimer)
    outside = false
    setHover(true)
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      update()
    }, 160)
  }
  function start() {
    if (timer) return
    update()
    timer = setInterval(update, 80)
  }
  function stop() {
    clearTimeout(settleTimer)
    settleTimer = undefined
    outside = false
    clearInterval(timer)
    timer = undefined
    setHover(false)
  }
  win.on('will-move', moving)
  win.on('move', moving)
  win.on('focus', start)
  win.on('blur', stop)
  win.on('closed', stop)
  if (win.isFocused()) start()
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  let server = null

  const distIndex = path.join(process.resourcesPath, 'app-dist', 'index.mjs')

  app.whenReady().then(async () => {
    if (app.isPackaged) {
      const { startServer } = await import(pathToFileURL(distIndex).href)
      server = await startServer({ port: 0 })
    } else {
      app.dock?.setIcon(path.join(__dirname, 'build', 'icon.png'))
    }

    const win = new BrowserWindow({
      width: 1360,
      height: 880,
      backgroundColor: '#fafafa',
      autoHideMenuBar: true,
      title: 'PigeonMD',
      ...(process.platform === 'darwin' && {
        titleBarStyle: 'hidden',
        trafficLightPosition: { x: 16, y: 13 },
      }),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    // external links (skill provenance etc.) go to the real browser
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://127.0.0.1:')) return { action: 'allow' }
      void shell.openExternal(url)
      return { action: 'deny' }
    })
    await win.loadURL(server?.url ?? 'http://localhost:5173')
    if (process.platform === 'darwin') trackTitleStrip(win)
  })

  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    if (server) server.close().catch(() => {})
  })
}
