import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, shell, Tray } from 'electron'
import type { AppSettings } from '@shared/settings-types'
import { resolveWindowBaseColor } from '@shared/themes'
import { GitService } from './git/service'
import { RepoWatcher } from './git/watcher'
import { GitExecutor } from './git/executor'
import { SettingsStore } from './store/settings'
import { IntegratedTerminalManager } from './terminal/manager'
import { AvatarService } from './avatar/service'
import { ForgeService } from './forge/service'
import { ForgeSecretStore } from './forge/secrets'
import { migrateLegacyForgeTokens } from './forge/migrate'
import { RepoFsService } from './fs/service'
import { RepoSearchService } from './fs/search'
import { registerRepoAssetProtocol, registerRepoAssetScheme } from './fs/asset-protocol'
import { UpdaterService } from './updater/service'
import { StorageService } from './storage/service'
import { registerIpcHandlers } from './ipc/register'
import { AiSecretStore } from './ai/secrets'
import { AiChatStore } from './ai/chat-store'
import { AiService } from './ai/service'
import { NetworkProxySecretStore } from './network/secrets'
import { NetworkProxyService } from './network/proxy'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let hasWindowUnsavedState = false
let forceCloseConfirmed = false
let pendingQuitAfterCloseConfirm = false
let pendingInstallUpdateAfterCloseConfirm = false
let renderProcessCrashed = false
let aiService: AiService | undefined
let acpShutdownStarted = false
let acpShutdownFinished = false
let settingsStore: SettingsStore | null = null

const IS_DEV_INSTANCE = !app.isPackaged
const APP_DISPLAY_NAME = IS_DEV_INSTANCE ? 'ClearGit (Dev)' : 'ClearGit'
const APP_USER_MODEL_ID = IS_DEV_INSTANCE ? 'com.cleargit.app.dev' : 'com.cleargit.app'
const DEV_USER_DATA_DIR_NAME = 'ClearGit-Dev'

app.setName('ClearGit')
if (IS_DEV_INSTANCE) {
  const devUserDataPath = join(app.getPath('appData'), DEV_USER_DATA_DIR_NAME)
  mkdirSync(devUserDataPath, { recursive: true })
  app.setPath('userData', devUserDataPath)
  app.setPath('sessionData', devUserDataPath)
}
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID)
}
registerRepoAssetScheme()

const singleInstanceLock = app.requestSingleInstanceLock()

function resolveWindowIcon(): string | undefined {
  if (IS_DEV_INSTANCE) {
    return join(app.getAppPath(), 'resources', 'icon-dev.png')
  }

  const candidates =
    process.platform === 'win32'
      ? [
          join(app.getAppPath(), 'resources', 'icon.ico'),
          join(app.getAppPath(), 'resources', 'icon.png'),
          join(process.resourcesPath, 'icon.ico'),
          join(process.resourcesPath, 'icon.png')
        ]
      : [
          join(app.getAppPath(), 'resources', 'icon.png'),
          join(process.resourcesPath, 'icon.png')
        ]
  for (const iconPath of candidates) {
    if (existsSync(iconPath)) {
      return iconPath
    }
  }
  return undefined
}

function computeSolidBaseBg(settings: AppSettings): string {
  const isDark =
    settings.theme === 'system' ? nativeTheme.shouldUseDarkColors : settings.theme === 'dark'
  return resolveWindowBaseColor(settings, isDark)
}

const MAC_TOOLBAR_HEIGHT = 44
const MAC_TRAFFIC_LIGHT_X = 14
const MAC_TRAFFIC_LIGHT_HEIGHT = 14

function clampZoomFactor(value: number | undefined): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 1
  return Math.min(1.3, Math.max(0.8, Math.round(n * 100) / 100))
}

function computeMacTrafficLightPosition(zoomFactor: number): { x: number; y: number } {
  const scaledHeight = MAC_TOOLBAR_HEIGHT * zoomFactor
  return {
    x: MAC_TRAFFIC_LIGHT_X,
    y: Math.max(8, Math.round((scaledHeight - MAC_TRAFFIC_LIGHT_HEIGHT) / 2))
  }
}

function syncMacTrafficLightPosition(win: BrowserWindow, zoomFactor: number): void {
  if (process.platform !== 'darwin' || win.isDestroyed() || win.isFullScreen()) return
  win.setWindowButtonPosition(computeMacTrafficLightPosition(zoomFactor))
}

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady() && settingsStore) {
      createMainWindow()
    }
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  if (process.platform === 'win32') {
    const wasAlwaysOnTop = mainWindow.isAlwaysOnTop()
    if (!wasAlwaysOnTop) {
      mainWindow.setAlwaysOnTop(true)
    }
    mainWindow.focus()
    if (!wasAlwaysOnTop) {
      mainWindow.setAlwaysOnTop(false)
    }
    if (!mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.invalidate()
    }
  } else {
    mainWindow.focus()
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
    }
  }
}

function destroyTray(): void {
  if (tray) {
    tray.destroy()
    tray = null
  }
}

function syncTray(settings: AppSettings): void {
  if (!settings.closeToTray) {
    destroyTray()
    return
  }
  if (!tray) {
    const iconPath = resolveWindowIcon()
    const image = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
    tray = new Tray(image)
    tray.setToolTip(APP_DISPLAY_NAME)
    tray.on('click', showAndFocusMainWindow)
    tray.on('double-click', showAndFocusMainWindow)
  }
  const isEn = settings.locale === 'en-US'
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: isEn ? `Show ${APP_DISPLAY_NAME}` : `显示 ${APP_DISPLAY_NAME}`,
        click: showAndFocusMainWindow
      },
      { type: 'separator' },
      {
        label: isEn ? `Quit ${APP_DISPLAY_NAME}` : `退出 ${APP_DISPLAY_NAME}`,
        click: () => {
          app.quit()
        }
      }
    ])
  )
}

export function applyWindowBackdrop(win: BrowserWindow | null, settings: AppSettings): void {
  syncTray(settings)
  if (!win || win.isDestroyed()) return
  win.setBackgroundColor(computeSolidBaseBg(settings))
  if (!win.webContents.isDestroyed()) {
    const zoom = clampZoomFactor(settings.zoomFactor)
    win.webContents.setZoomFactor(zoom)
    syncMacTrafficLightPosition(win, zoom)
  }
}

function createMainWindow(): void {
  const settings = settingsStore!.get()
  nativeTheme.themeSource = settings.theme
  const baseBg = computeSolidBaseBg(settings)
  const windowIcon = resolveWindowIcon()

  const isMac = process.platform === 'darwin'
  const initialZoom = clampZoomFactor(settings.zoomFactor)
  mainWindow = new BrowserWindow({
    title: APP_DISPLAY_NAME,
    icon: windowIcon,
    width: 1420,
    height: 900,
    minWidth: 1140,
    minHeight: 680,
    show: false,
    backgroundColor: baseBg,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: computeMacTrafficLightPosition(initialZoom)
        }
      : { frame: false, thickFrame: true }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  if (IS_DEV_INSTANCE) {
    mainWindow.on('page-title-updated', (event) => {
      event.preventDefault()
      mainWindow?.setTitle(APP_DISPLAY_NAME)
    })
  }

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('event:windowMaximized', true)
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('event:windowMaximized', false)
  })
  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send('event:windowFullScreen', true)
  })
  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send('event:windowFullScreen', false)
    if (mainWindow && settingsStore) {
      syncMacTrafficLightPosition(mainWindow, clampZoomFactor(settingsStore.get().zoomFactor))
    }
  })

  if (process.platform === 'win32') {
    let repaintTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleRepaint = () => {
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
      mainWindow.webContents.invalidate()
      if (repaintTimer) clearTimeout(repaintTimer)
      repaintTimer = setTimeout(() => {
        repaintTimer = null
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
          mainWindow.webContents.invalidate()
        }
      }, 32)
    }
    mainWindow.on('resized', scheduleRepaint)
    mainWindow.on('focus', scheduleRepaint)
    mainWindow.on('closed', () => {
      if (repaintTimer) {
        clearTimeout(repaintTimer)
        repaintTimer = null
      }
    })
  }

  mainWindow.on('close', (event) => {
    if (!isQuitting && settingsStore?.get().closeToTray) {
      event.preventDefault()
      void aiService?.disposeAcp()
      syncTray(settingsStore.get())
      mainWindow?.hide()
      return
    }
    if (
      hasWindowUnsavedState &&
      !forceCloseConfirmed &&
      !renderProcessCrashed &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isDestroyed()
    ) {
      event.preventDefault()
      showAndFocusMainWindow()
      mainWindow.webContents.send('event:requestWindowClose')
    }
  })

  mainWindow.webContents.on('render-process-gone', () => {
    renderProcessCrashed = true
    hasWindowUnsavedState = false
    forceCloseConfirmed = false
    pendingQuitAfterCloseConfirm = false
    pendingInstallUpdateAfterCloseConfirm = false
    void aiService?.disposeAcp()
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.webContents.setZoomFactor(clampZoomFactor(settingsStore?.get().zoomFactor))
    mainWindow?.show()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    renderProcessCrashed = false
    hasWindowUnsavedState = false
    forceCloseConfirmed = false
    pendingQuitAfterCloseConfirm = false
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(clampZoomFactor(settingsStore?.get().zoomFactor))
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    const normalizedUrl = devUrl.replace('://localhost:', '://127.0.0.1:')
    let retryCount = 0
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level === 'error') {
        console.error(`[renderer-error] ${event.message} (${event.sourceId}:${event.lineNumber})`)
      }
    })
    mainWindow.webContents.on('did-fail-load', (_event, errorCode) => {
      // Retry transiently if Vite dev server is still binding
      if (errorCode === -102 && retryCount < 8 && mainWindow && !mainWindow.isDestroyed()) {
        retryCount += 1
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            void mainWindow.loadURL(normalizedUrl)
          }
        }, 300)
      }
    })
    void mainWindow.loadURL(normalizedUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

if (!singleInstanceLock) {
  app.quit()
} else {
  const gitExecutor = new GitExecutor()
  const gitService = new GitService(gitExecutor, undefined, {
    trashItem: (targetPath) => shell.trashItem(targetPath)
  })
  const repoWatcher = new RepoWatcher(gitExecutor)
  const terminalManager = new IntegratedTerminalManager()
  const avatarService = new AvatarService()
  const repoFsService = new RepoFsService({
    trashItem: (targetPath) => shell.trashItem(targetPath)
  })
  const repoSearchService = new RepoSearchService(gitExecutor)
  const updaterService = new UpdaterService({
    onBeforeInstall: () => {
      if (
        hasWindowUnsavedState &&
        !forceCloseConfirmed &&
        !renderProcessCrashed &&
        mainWindow &&
        !mainWindow.isDestroyed() &&
        !mainWindow.webContents.isDestroyed()
      ) {
        pendingQuitAfterCloseConfirm = true
        pendingInstallUpdateAfterCloseConfirm = true
        showAndFocusMainWindow()
        mainWindow.webContents.send('event:requestWindowClose')
        return false
      }
      isQuitting = true
      destroyTray()
      return true
    }
  })

  app.on('second-instance', () => {
    showAndFocusMainWindow()
  })

  app.on('before-quit', (event) => {
    if (
      hasWindowUnsavedState &&
      !forceCloseConfirmed &&
      !renderProcessCrashed &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isDestroyed()
    ) {
      event.preventDefault()
      pendingQuitAfterCloseConfirm = true
      showAndFocusMainWindow()
      mainWindow.webContents.send('event:requestWindowClose')
      return
    }
    isQuitting = true
    destroyTray()
    if (!aiService?.needsAcpShutdown() || acpShutdownFinished) return
    event.preventDefault()
    if (acpShutdownStarted) return
    acpShutdownStarted = true
    void aiService.disposeAcp().finally(() => {
      acpShutdownFinished = true
      app.quit()
    })
  })

  app.whenReady().then(async () => {
    if (IS_DEV_INSTANCE && app.dock) {
      const iconPath = resolveWindowIcon()
      if (iconPath) app.dock.setIcon(iconPath)
    }

    settingsStore = new SettingsStore()
    const forgeSecretStore = new ForgeSecretStore()
    migrateLegacyForgeTokens(settingsStore, forgeSecretStore)
    const forgeService = new ForgeService(forgeSecretStore)
    registerRepoAssetProtocol(() => {
      const current = settingsStore?.get()
      if (!current) return []
      const repos = [...current.openRepos]
      if (current.activeRepoPath) repos.push(current.activeRepoPath)
      for (const folder of current.repoFolders ?? []) {
        repos.push(...folder.repos)
      }
      return repos
    })
    const networkProxyService = new NetworkProxyService(settingsStore, new NetworkProxySecretStore())
    await networkProxyService.initialize()
    gitExecutor.setProxyResolver((remoteUrls) => networkProxyService.resolveGitProxyEnv(remoteUrls))
    aiService = new AiService(
      gitService,
      forgeService,
      settingsStore,
      new AiSecretStore(),
      new AiChatStore(),
      repoFsService,
      networkProxyService
    )
    const storageService = new StorageService(avatarService, aiService, updaterService)
    registerIpcHandlers(
      gitService,
      repoWatcher,
      terminalManager,
      avatarService,
      forgeService,
      repoFsService,
      repoSearchService,
      updaterService,
      settingsStore,
      aiService,
      storageService,
      networkProxyService,
      () => mainWindow,
      (nextSettings) => applyWindowBackdrop(mainWindow, nextSettings),
      {
        setUnsavedState: (hasUnsaved) => {
          hasWindowUnsavedState = hasUnsaved
          if (!hasUnsaved) forceCloseConfirmed = false
        },
        confirmClose: () => {
          forceCloseConfirmed = true
          hasWindowUnsavedState = false
          const shouldInstallUpdate = pendingInstallUpdateAfterCloseConfirm
          const shouldQuit = pendingQuitAfterCloseConfirm
          pendingInstallUpdateAfterCloseConfirm = false
          pendingQuitAfterCloseConfirm = false
          if (shouldInstallUpdate) {
            updaterService.installUpdate()
          } else if (shouldQuit) {
            isQuitting = true
            app.quit()
          } else {
            mainWindow?.close()
          }
        },
        cancelClose: () => {
          pendingQuitAfterCloseConfirm = false
          pendingInstallUpdateAfterCloseConfirm = false
        }
      }
    )
    createMainWindow()
    syncTray(settingsStore.get())

    if (settingsStore.get().autoCheckUpdates !== false) {
      setTimeout(() => {
        void updaterService.checkForUpdates({ silent: true })
      }, 5000)
    }

    nativeTheme.on('updated', () => {
      if (settingsStore) {
        applyWindowBackdrop(mainWindow, settingsStore.get())
      }
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    void repoWatcher.close()
    terminalManager.closeAll()
    void aiService?.disposeAcp()
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
