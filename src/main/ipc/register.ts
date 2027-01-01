import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { classifyGitError } from '@shared/error-codes'
import type { IpcResult } from '@shared/ipc'
import type {
  AvatarLookupRequest,
  CommitQueryOptions,
  ConflictResolutionStrategy,
  FetchOptions,
  ForgeCheckoutPrOptions,
  PatchActionRequest,
  PullOptions,
  PushOptions,
  RemoteInfo,
  RepoContentSearchOptions,
  RepoReplaceRequest,
  ResetMode,
  SaveConflictResolutionOptions,
  TerminalProfileId,
  UndoCommitRequest,
  WorkflowControlAction
} from '@shared/git-types'
import type {
  AppSettings,
  GlobalGitIdentity,
  TerminalPreference
} from '@shared/settings-types'
import type {
  ForgeCiListQuery,
  ForgeCiRunAction,
  ForgeCloneSource,
  ForgeCreateIssueInput,
  ForgeListQuery,
  ForgeProviderId,
  ForgeRepoTarget,
  ForgeTestAuthOptions,
  ForgeUpdateItemInput
} from '@shared/forge-types'
import { GitCommandError } from '../git/executor'
import { GitService } from '../git/service'
import { RepoWatcher } from '../git/watcher'
import { SettingsStore } from '../store/settings'
import { IntegratedTerminalManager } from '../terminal/manager'
import { AvatarService } from '../avatar/service'
import { ForgeService } from '../forge/service'
import { RepoFsService } from '../fs/service'
import { RepoSearchService } from '../fs/search'
import { sampleBackdropLuma } from '../window/backdrop-luma'
import { UpdaterService } from '../updater/service'
import { encodeCommitGraph } from '@shared/commit-graph-codec'
import type { AiAssistantSelection, AiAssistantThreads, AiPermissionDecision } from '@shared/ai-types'
import type { AiService } from '../ai/service'
import type { StorageService } from '../storage/service'
import type { NetworkProxyService } from '../network/proxy'
import type { NetworkProxySaveInput, NetworkProxyTestRequest } from '@shared/network-types'

async function wrapIpc<T>(fn: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    const data = await fn()
    return { ok: true, data }
  } catch (err) {
    if (err instanceof GitCommandError) {
      return {
        ok: false,
        error: classifyGitError(err.message, err.command)
      }
    }
    const raw = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      error: classifyGitError(raw)
    }
  }
}

let cachedSystemFonts: string[] | null = null
let pendingSystemFonts: Promise<string[]> | null = null
const SYSTEM_FONT_TIMEOUT_MS = 10_000

function queryInstalledSystemFonts(): Promise<string[]> {
  if (cachedSystemFonts) return Promise.resolve(cachedSystemFonts)
  if (pendingSystemFonts) return pendingSystemFonts

  pendingSystemFonts = new Promise<string[]>((resolveFonts) => {
    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          // WPF enumerates DirectWrite family names (the names Chromium matches in CSS font-family).
          // GDI+ InstalledFontCollection returns per-weight legacy names ("Foo W04", "Foo Light"),
          // truncated to 31 chars, which Chromium cannot resolve.
          '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Add-Type -AssemblyName PresentationCore; $zh=[System.Windows.Markup.XmlLanguage]::GetLanguage("zh-cn"); $en=[System.Windows.Markup.XmlLanguage]::GetLanguage("en-us"); [System.Windows.Media.Fonts]::SystemFontFamilies | ForEach-Object { $n=$_.FamilyNames; if ($n.ContainsKey($zh)) { $n[$zh] } elseif ($n.ContainsKey($en)) { $n[$en] } else { $n.Values | Select-Object -First 1 } } | Sort-Object -Unique'
        ],
        {
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
          encoding: 'utf-8',
          timeout: SYSTEM_FONT_TIMEOUT_MS
        },
        (err, stdout) => {
          if (err || !stdout) {
            resolveFonts([])
            return
          }
          const list = stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => Boolean(s) && !s.startsWith('@'))
          cachedSystemFonts = Array.from(new Set(list))
          resolveFonts(cachedSystemFonts)
        }
      )
      return
    }

    execFile(
      'fc-list',
      [':', 'family'],
      { maxBuffer: 4 * 1024 * 1024, encoding: 'utf-8', timeout: SYSTEM_FONT_TIMEOUT_MS },
      (err, stdout) => {
        if (err || !stdout) {
          resolveFonts([])
          return
        }
        const names = new Set<string>()
        for (const line of stdout.split(/\r?\n/)) {
          for (const part of line.split(',')) {
            const clean = part.trim()
            if (clean) names.add(clean)
          }
        }
        cachedSystemFonts = Array.from(names).sort((a, b) => a.localeCompare(b))
        resolveFonts(cachedSystemFonts)
      }
    )
  }).finally(() => {
    pendingSystemFonts = null
  })
  return pendingSystemFonts
}

function openExternalTerminal(cwd: string, pref: TerminalPreference = 'auto'): void {
  if (process.platform === 'win32') {
    const escapedCwd = cwd.replace(/'/g, "''")
    let args: string[]
    if (pref === 'wt') {
      args = ['/c', 'start', 'wt.exe', '-d', cwd]
    } else if (pref === 'cmd') {
      args = ['/c', 'start', 'cmd.exe', '/K', `cd /d "${cwd}"`]
    } else if (pref === 'git-bash') {
      args = ['/c', 'start', '', 'C:\\Program Files\\Git\\git-bash.exe', `--cd=${cwd}`]
    } else if (pref === 'powershell') {
      args = [
        '/c',
        'start',
        'powershell.exe',
        '-NoExit',
        '-Command',
        `Set-Location -LiteralPath '${escapedCwd}'`
      ]
    } else if (pref === 'wsl') {
      args = ['/c', 'start', 'wsl.exe', '--cd', cwd]
    } else {
      args = [
        '/c',
        'start',
        'pwsh.exe',
        '-NoExit',
        '-Command',
        `Set-Location -LiteralPath '${escapedCwd}'`
      ]
    }
    const child = spawn('cmd.exe', args, {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    })
    child.unref()
  } else if (process.platform === 'darwin') {
    const child = spawn('open', ['-a', 'Terminal', cwd], { detached: true, stdio: 'ignore' })
    child.unref()
  } else {
    const child = spawn('x-terminal-emulator', [], { cwd, detached: true, stdio: 'ignore' })
    child.unref()
  }
}

export function registerIpcHandlers(
  gitService: GitService,
  watcher: RepoWatcher,
  terminalManager: IntegratedTerminalManager,
  avatarService: AvatarService,
  forgeService: ForgeService,
  repoFsService: RepoFsService,
  repoSearchService: RepoSearchService,
  updaterService: UpdaterService,
  settingsStore: SettingsStore,
  aiService: AiService,
  storageService: StorageService,
  networkProxyService: NetworkProxyService,
  getMainWindow: () => BrowserWindow | null,
  onAppearanceUpdated?: (settings: AppSettings) => void,
  windowCloseGuard?: {
    setUnsavedState: (hasUnsaved: boolean) => void
    confirmClose: () => void
    cancelClose: () => void
  }
): void {
  const broadcast = (channel: string, payload: unknown): void => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }

  gitService.executor.subscribeLogs((entry) => broadcast('event:commandLog', entry))
  gitService.scheduler.subscribe((event) => broadcast('event:taskStatus', event))
  watcher.subscribe((event) => broadcast('event:repoChanged', event))
  terminalManager.subscribe((event) => broadcast('event:terminalEvent', event))
  updaterService.subscribe((state) => broadcast('event:updateState', state))
  aiService.subscribe((event) => broadcast('event:aiEvent', event))

  // Window controls
  ipcMain.handle('window:minimize', () => {
    getMainWindow()?.minimize()
  })
  ipcMain.handle('window:toggleMaximize', () => {
    const win = getMainWindow()
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.handle('window:close', () => {
    getMainWindow()?.close()
  })
  ipcMain.handle('window:isMaximized', () => Boolean(getMainWindow()?.isMaximized()))
  ipcMain.handle('window:isFullScreen', () => Boolean(getMainWindow()?.isFullScreen()))
  ipcMain.handle('window:setUnsavedState', (_e, hasUnsaved: boolean) => {
    windowCloseGuard?.setUnsavedState(Boolean(hasUnsaved))
  })
  ipcMain.handle('window:confirmClose', () => {
    windowCloseGuard?.confirmClose()
  })
  ipcMain.handle('window:cancelClose', () => {
    windowCloseGuard?.cancelClose()
  })
  ipcMain.handle('window:sampleBackdropLuma', (event, request: unknown) =>
    sampleBackdropLuma(event.sender, request)
  )

  // App info & auto-updater
  ipcMain.handle('app:getInfo', () => updaterService.getAppInfo())
  ipcMain.handle('updater:getState', () => updaterService.getState())
  ipcMain.handle('updater:check', () => updaterService.checkForUpdates({ silent: false }))
  ipcMain.handle('updater:download', () => wrapIpc(() => updaterService.downloadUpdate()))
  ipcMain.handle('updater:install', () => {
    updaterService.installUpdate()
  })
  ipcMain.handle('storage:getSummary', () => wrapIpc(() => storageService.getSummary()))
  ipcMain.handle('storage:clear', (_e, categories: unknown) =>
    wrapIpc(() => storageService.clear(categories))
  )
  ipcMain.handle('storage:openDataDir', () => wrapIpc(() => storageService.openDataDir()))

  // Settings & repo management
  ipcMain.handle('app:getSettings', () => settingsStore.get())
  ipcMain.handle('app:updateSettings', (_e, partial: Partial<AppSettings>) => {
    const previous = settingsStore.get()
    const next = settingsStore.update(partial)
    if (partial.forge) {
      forgeService.secrets.prune(next.forge.accounts.map((a) => a.id))
    }
    aiService.reconcileAcp(next, previous)
    if (partial.theme) {
      nativeTheme.themeSource = next.theme
    }
    if (
      partial.theme !== undefined ||
      partial.colorTheme !== undefined ||
      partial.customColors !== undefined ||
      partial.layoutMode !== undefined ||
      partial.zoomFactor !== undefined ||
      partial.closeToTray !== undefined ||
      partial.locale !== undefined
    ) {
      onAppearanceUpdated?.(next)
    }
    return next
  })

  ipcMain.handle('git:getGlobalIdentity', () => wrapIpc(() => gitService.getGlobalGitIdentity()))
  ipcMain.handle('git:setGlobalIdentity', (_e, identity: GlobalGitIdentity) =>
    wrapIpc(() => gitService.setGlobalGitIdentity(identity))
  )

  ipcMain.handle('repo:listSummaries', async (_e, paths: string[]) => {
    return Promise.all(paths.map((p) => gitService.getRepoSummary(p)))
  })

  ipcMain.handle('dialog:pickRepoFolder', async () => {
    const win = getMainWindow()
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('repo:validate', (_e, repoPath: string) =>
    wrapIpc(() => gitService.validateRepo(repoPath))
  )

  ipcMain.handle('repo:scan', (_e, targetPath: string, maxDepth?: number) =>
    wrapIpc(() =>
      gitService.scanRepoPath(targetPath, maxDepth ?? settingsStore.get().repoScanDepth ?? 2)
    )
  )

  ipcMain.handle('repo:clone', (_e, url: string, parentDir: string, folderName?: string) =>
    wrapIpc(() => gitService.cloneRepo(url, parentDir, folderName))
  )

  ipcMain.handle(
    'forge:listCloneRepositories',
    (_e, source: ForgeCloneSource, page: number, accountId?: string) =>
      wrapIpc(() =>
        forgeService.listCloneRepositories(source, page, settingsStore.get().forge, accountId)
      )
  )

  ipcMain.handle(
    'forge:cloneRepository',
    (
      _e,
      source: ForgeCloneSource,
      fullName: string,
      expectedUrl: string,
      parentDir: string,
      folderName?: string,
      accountId?: string
    ) =>
      wrapIpc(async () => {
        const { url, auth } = await forgeService.prepareClone(
          source,
          fullName,
          expectedUrl,
          settingsStore.get().forge,
          accountId
        )
        return gitService.cloneRepo(url, parentDir, folderName, auth)
      })
  )

  ipcMain.handle('repo:init', (_e, targetDir: string, initialBranch?: string) =>
    wrapIpc(() => gitService.initRepo(targetDir, initialBranch))
  )

  ipcMain.handle('repo:watch', async (_e, repoPath: string | null) => {
    await watcher.watch(repoPath)
  })

  // System actions
  ipcMain.handle('system:openInTerminal', (_e, repoPath: string) =>
    wrapIpc(async () => {
      openExternalTerminal(repoPath, settingsStore.get().preferredTerminal)
    })
  )

  ipcMain.handle('system:showInExplorer', (_e, targetPath: string) =>
    wrapIpc(async () => {
      shell.showItemInFolder(targetPath)
    })
  )

  ipcMain.handle('system:openFile', (_e, repoPath: string, relativePath: string) =>
    wrapIpc(async () => {
      const errMsg = await shell.openPath(join(repoPath, relativePath))
      if (errMsg) throw new Error(errMsg)
    })
  )

  ipcMain.handle('system:openExternalUrl', (_e, url: string) =>
    wrapIpc(async () => {
      if (!/^https?:\/\//i.test(url)) {
        throw new Error('Only HTTP/HTTPS URLs are supported')
      }
      await shell.openExternal(url)
    })
  )

  ipcMain.handle('system:copyClipboard', (_e, text: string) => {
    clipboard.writeText(text)
  })

  ipcMain.handle('system:readClipboard', () => clipboard.readText())

  ipcMain.handle('system:listFonts', () => queryInstalledSystemFonts())
  ipcMain.handle('avatar:resolve', (_e, requests: AvatarLookupRequest[]) =>
    avatarService.resolveMany(requests)
  )

  ipcMain.handle('logs:get', (_e, repoPath?: string) => gitService.executor.getLogs(repoPath))
  ipcMain.handle('logs:clear', () => gitService.executor.clearLogs())

  // Integrated terminal handlers (real PTY)
  ipcMain.handle('terminal:listProfiles', () => terminalManager.listProfiles())
  ipcMain.handle(
    'terminal:create',
    (
      _e,
      repoPath: string,
      options?: { profileId?: TerminalProfileId; cols?: number; rows?: number }
    ) =>
      wrapIpc(() =>
        terminalManager.createSession(repoPath, settingsStore.get().preferredTerminal, options)
      )
  )
  ipcMain.handle('terminal:write', (_e, sessionId: string, data: string) => {
    terminalManager.write(sessionId, data)
  })
  ipcMain.handle('terminal:resize', (_e, sessionId: string, cols: number, rows: number) => {
    terminalManager.resize(sessionId, cols, rows)
  })
  ipcMain.handle('terminal:kill', (_e, sessionId: string) => {
    terminalManager.kill(sessionId)
  })

  // Git read handlers
  // These four are only issued by the renderer for its active repository: run them as foreground
  // reads, so starting one kills any still-running foreground reads of a repo the user left.
  const foreground = <T,>(repoPath: string, task: () => Promise<T>) =>
    wrapIpc(() => gitService.executor.runForegroundRead(repoPath, task))

  ipcMain.handle('git:getStatus', (_e, repoPath: string) =>
    foreground(repoPath, () => gitService.getStatus(repoPath))
  )

  ipcMain.handle('git:getRefs', (_e, repoPath: string) =>
    foreground(repoPath, () => gitService.getRefs(repoPath))
  )

  ipcMain.handle(
    'git:getFileDiff',
    (
      _e,
      repoPath: string,
      filePath: string,
      options: {
        staged: boolean
        untracked?: boolean
        ignoreWhitespace?: boolean
        contextLines?: number
      }
    ) => foreground(repoPath, () => gitService.getFileDiff(repoPath, filePath, options))
  )

  ipcMain.handle('git:getCommitGraph', (_e, repoPath: string, options: CommitQueryOptions) =>
    foreground(repoPath, async () =>
      encodeCommitGraph(await gitService.getCommitGraph(repoPath, options))
    )
  )

  ipcMain.handle('git:getCommitDetail', (_e, repoPath: string, hash: string) =>
    wrapIpc(() => gitService.getCommitDetail(repoPath, hash))
  )

  ipcMain.handle(
    'git:getCommitFileDiff',
    (
      _e,
      repoPath: string,
      hash: string,
      filePath: string,
      ignoreWhitespace?: boolean,
      contextLines?: number
    ) =>
      wrapIpc(() =>
        gitService.getCommitFileDiff(repoPath, hash, filePath, ignoreWhitespace, contextLines)
      )
  )

  ipcMain.handle('git:getStashDetail', (_e, repoPath: string, stashRef: string) =>
    wrapIpc(() => gitService.getStashDetail(repoPath, stashRef))
  )

  ipcMain.handle(
    'git:getStashFileDiff',
    (
      _e,
      repoPath: string,
      stashRef: string,
      filePath: string,
      ignoreWhitespace?: boolean,
      contextLines?: number
    ) =>
      wrapIpc(() =>
        gitService.getStashFileDiff(repoPath, stashRef, filePath, ignoreWhitespace, contextLines)
      )
  )

  ipcMain.handle('git:getLastCommitMessage', (_e, repoPath: string) =>
    wrapIpc(() => gitService.getLastCommitMessage(repoPath))
  )

  ipcMain.handle('git:getReflog', (_e, repoPath: string, limit?: number) =>
    wrapIpc(() => gitService.getReflog(repoPath, limit))
  )

  ipcMain.handle('git:getFileHistory', (_e, repoPath: string, filePath: string, limit?: number) =>
    wrapIpc(() => gitService.getFileHistory(repoPath, filePath, limit))
  )

  // Git write handlers
  ipcMain.handle('git:stageFiles', (_e, repoPath: string, paths: string[]) =>
    wrapIpc(() => gitService.stageFiles(repoPath, paths))
  )

  ipcMain.handle('git:unstageFiles', (_e, repoPath: string, paths: string[]) =>
    wrapIpc(() => gitService.unstageFiles(repoPath, paths))
  )

  ipcMain.handle('git:stageAll', (_e, repoPath: string) =>
    wrapIpc(() => gitService.stageAll(repoPath))
  )

  ipcMain.handle('git:unstageAll', (_e, repoPath: string) =>
    wrapIpc(() => gitService.unstageAll(repoPath))
  )

  ipcMain.handle(
    'git:discardFiles',
    (
      _e,
      repoPath: string,
      files: Array<{ path: string; untracked?: boolean }>,
      options?: { permanent?: boolean }
    ) => wrapIpc(() => gitService.discardFiles(repoPath, files, options))
  )

  ipcMain.handle('git:applyPatchAction', (_e, req: PatchActionRequest) =>
    wrapIpc(() => gitService.applyPatchAction(req))
  )

  ipcMain.handle(
    'git:commit',
    (
      _e,
      repoPath: string,
      options: { subject: string; body?: string; amend?: boolean; pushAfter?: boolean }
    ) => wrapIpc(() => gitService.commit(repoPath, options))
  )

  ipcMain.handle('git:undoCommit', (_e, repoPath: string, req: UndoCommitRequest) =>
    wrapIpc(() => gitService.undoCommit(repoPath, req))
  )
  ipcMain.handle('git:isCommitInUpstream', (_e, repoPath: string, hash: string) =>
    wrapIpc(() => gitService.isCommitInUpstream(repoPath, hash))
  )

  ipcMain.handle('git:addToGitignore', (_e, repoPath: string, pattern: string, exactPath?: boolean) =>
    wrapIpc(() => gitService.addToGitignore(repoPath, pattern, exactPath))
  )

  ipcMain.handle(
    'git:resolveConflict',
    (_e, repoPath: string, filePath: string, strategy: ConflictResolutionStrategy) =>
      wrapIpc(() => gitService.resolveConflict(repoPath, filePath, strategy))
  )

  ipcMain.handle(
    'git:getConflictContext',
    (_e, repoPath: string, filePath: string) =>
      wrapIpc(() => gitService.getConflictContext(repoPath, filePath))
  )

  ipcMain.handle(
    'git:saveConflictResolution',
    (_e, repoPath: string, filePath: string, options: SaveConflictResolutionOptions) =>
      wrapIpc(() => gitService.saveConflictResolution(repoPath, filePath, options))
  )

  ipcMain.handle('git:checkConflictMarkers', (_e, repoPath: string, filePath: string) =>
    wrapIpc(() => gitService.checkConflictMarkers(repoPath, filePath))
  )

  ipcMain.handle('git:inspectIndexLock', (_e, repoPath: string) =>
    wrapIpc(() => gitService.inspectIndexLock(repoPath))
  )

  ipcMain.handle('git:removeStaleIndexLock', (_e, repoPath: string, expectedMtimeMs: number) =>
    wrapIpc(() => gitService.removeStaleIndexLock(repoPath, expectedMtimeMs))
  )

  ipcMain.handle('git:workflowControl', (_e, repoPath: string, action: WorkflowControlAction) =>
    wrapIpc(() => gitService.workflowControl(repoPath, action))
  )

  ipcMain.handle('git:checkout', (_e, repoPath: string, target: string, isRemoteBranch?: boolean, detach?: boolean) =>
    wrapIpc(() => gitService.checkout(repoPath, target, isRemoteBranch, detach))
  )

  ipcMain.handle(
    'git:createBranch',
    (_e, repoPath: string, name: string, startPoint?: string, checkoutAfter?: boolean) =>
      wrapIpc(() => gitService.createBranch(repoPath, name, startPoint, checkoutAfter))
  )

  ipcMain.handle('git:renameBranch', (_e, repoPath: string, oldName: string, newName: string) =>
    wrapIpc(() => gitService.renameBranch(repoPath, oldName, newName))
  )

  ipcMain.handle('git:deleteBranch', (_e, repoPath: string, name: string, force?: boolean) =>
    wrapIpc(() => gitService.deleteBranch(repoPath, name, force))
  )

  ipcMain.handle(
    'git:deleteRemoteBranch',
    (_e, repoPath: string, remoteName: string, branchName: string) =>
      wrapIpc(() => gitService.deleteRemoteBranch(repoPath, remoteName, branchName))
  )

  ipcMain.handle('git:merge', (_e, repoPath: string, sourceRef: string) =>
    wrapIpc(() => gitService.merge(repoPath, sourceRef))
  )

  ipcMain.handle('git:rebase', (_e, repoPath: string, targetRef: string) =>
    wrapIpc(() => gitService.rebase(repoPath, targetRef))
  )

  ipcMain.handle(
    'git:createTag',
    (_e, repoPath: string, name: string, targetHash: string, message?: string) =>
      wrapIpc(() => gitService.createTag(repoPath, name, targetHash, message))
  )

  ipcMain.handle('git:deleteTag', (_e, repoPath: string, name: string) =>
    wrapIpc(() => gitService.deleteTag(repoPath, name))
  )

  ipcMain.handle('git:pushTag', (_e, repoPath: string, tagName: string, remote?: string) =>
    wrapIpc(() => gitService.pushTag(repoPath, tagName, remote))
  )

  ipcMain.handle('git:pushAllTags', (_e, repoPath: string, remote?: string) =>
    wrapIpc(() => gitService.pushAllTags(repoPath, remote))
  )

  ipcMain.handle('git:deleteRemoteTag', (_e, repoPath: string, tagName: string, remote?: string) =>
    wrapIpc(() => gitService.deleteRemoteTag(repoPath, tagName, remote))
  )

  ipcMain.handle(
    'git:cherryPick',
    (_e, repoPath: string, hash: string, options?: { mainline?: number }) =>
      wrapIpc(() => gitService.cherryPick(repoPath, hash, options))
  )

  ipcMain.handle(
    'git:revertCommit',
    (_e, repoPath: string, hash: string, options?: { mainline?: number }) =>
      wrapIpc(() => gitService.revertCommit(repoPath, hash, options))
  )

  ipcMain.handle('git:resetToCommit', (_e, repoPath: string, hash: string, mode: ResetMode) =>
    wrapIpc(() => gitService.resetToCommit(repoPath, hash, mode))
  )

  ipcMain.handle(
    'git:stashPush',
    (
      _e,
      repoPath: string,
      options: {
        message?: string
        includeUntracked?: boolean
        keepIndex?: boolean
        paths?: string[]
      }
    ) => wrapIpc(() => gitService.stashPush(repoPath, options))
  )

  ipcMain.handle('git:stashApply', (_e, repoPath: string, stashRef: string) =>
    wrapIpc(() => gitService.stashApply(repoPath, stashRef))
  )

  ipcMain.handle('git:stashPop', (_e, repoPath: string, stashRef: string) =>
    wrapIpc(() => gitService.stashPop(repoPath, stashRef))
  )

  ipcMain.handle('git:stashDrop', (_e, repoPath: string, stashRef: string) =>
    wrapIpc(() => gitService.stashDrop(repoPath, stashRef))
  )

  ipcMain.handle('git:stashBranch', (_e, repoPath: string, branchName: string, stashRef: string) =>
    wrapIpc(() => gitService.stashBranch(repoPath, branchName, stashRef))
  )

  ipcMain.handle('git:stashClear', (_e, repoPath: string) =>
    wrapIpc(() => gitService.stashClear(repoPath))
  )

  ipcMain.handle('git:addRemote', (_e, repoPath: string, name: string, url: string) =>
    wrapIpc(() => gitService.addRemote(repoPath, name, url))
  )

  ipcMain.handle('git:setRemoteUrl', (_e, repoPath: string, name: string, url: string) =>
    wrapIpc(() => gitService.setRemoteUrl(repoPath, name, url))
  )

  ipcMain.handle('git:removeRemote', (_e, repoPath: string, name: string) =>
    wrapIpc(() => gitService.removeRemote(repoPath, name))
  )

  ipcMain.handle(
    'git:addWorktree',
    (
      _e,
      repoPath: string,
      targetPath: string,
      branch: string,
      createNewBranch?: boolean,
      startPoint?: string
    ) => wrapIpc(() => gitService.addWorktree(repoPath, targetPath, branch, createNewBranch, startPoint))
  )

  ipcMain.handle('git:removeWorktree', (_e, repoPath: string, worktreePath: string, force?: boolean) =>
    wrapIpc(() => gitService.removeWorktree(repoPath, worktreePath, force))
  )

  ipcMain.handle('git:pruneWorktrees', (_e, repoPath: string) =>
    wrapIpc(() => gitService.pruneWorktrees(repoPath))
  )

  ipcMain.handle('git:fetch', (_e, repoPath: string, remote?: string, options?: FetchOptions) =>
    wrapIpc(() => {
      const currentSettings = settingsStore.get()
      return gitService.fetch(repoPath, remote, {
        prune: options?.prune ?? currentSettings.fetchPrune ?? true
      })
    })
  )

  ipcMain.handle('git:pull', (_e, repoPath: string, options?: PullOptions) =>
    wrapIpc(() => {
      const currentSettings = settingsStore.get()
      return gitService.pull(repoPath, {
        strategy: options?.strategy ?? currentSettings.pullStrategy ?? 'default',
        autoStash: options?.autoStash ?? currentSettings.pullAutoStash ?? false
      })
    })
  )

  ipcMain.handle(
    'git:push',
    (
      _e,
      repoPath: string,
      options?: PushOptions
    ) => wrapIpc(() => gitService.push(repoPath, options))
  )

  // Repository file explorer (read-only)
  ipcMain.handle('fs:readDir', (_e, repoPath: string, relPath?: string) =>
    wrapIpc(() => repoFsService.readDirectory(repoPath, relPath))
  )

  ipcMain.handle('fs:searchFiles', (_e, repoPath: string, query: string) =>
    wrapIpc(() => repoFsService.searchFiles(repoPath, query))
  )

  ipcMain.handle(
    'fs:searchContent',
    (_e, repoPath: string, options: RepoContentSearchOptions) =>
      wrapIpc(() => repoSearchService.searchContent(repoPath, options))
  )

  ipcMain.handle('fs:cancelSearch', (_e, searchId: string) => {
    repoSearchService.cancelSearch(searchId)
  })

  ipcMain.handle(
    'fs:replaceInFiles',
    (_e, repoPath: string, request: RepoReplaceRequest) =>
      wrapIpc(() => repoSearchService.replaceInFiles(repoPath, request))
  )

  ipcMain.handle('fs:readFile', (_e, repoPath: string, relPath: string) =>
    wrapIpc(() => repoFsService.readFileContent(repoPath, relPath))
  )

  ipcMain.handle(
    'fs:writeFile',
    (
      _e,
      repoPath: string,
      relPath: string,
      content: string,
      options?: { expectedMtimeMs?: number; force?: boolean }
    ) => wrapIpc(() => repoFsService.writeFileContent(repoPath, relPath, content, options))
  )

  ipcMain.handle('fs:createFile', (_e, repoPath: string, relPath: string) =>
    wrapIpc(() => repoFsService.createFile(repoPath, relPath))
  )

  ipcMain.handle('fs:createDir', (_e, repoPath: string, relPath: string) =>
    wrapIpc(() => repoFsService.createDirectory(repoPath, relPath))
  )

  ipcMain.handle('fs:renameEntry', (_e, repoPath: string, oldRelPath: string, newRelPath: string) =>
    wrapIpc(() => repoFsService.renameEntry(repoPath, oldRelPath, newRelPath))
  )

  ipcMain.handle('fs:deleteEntry', (_e, repoPath: string, relPath: string) =>
    wrapIpc(() => repoFsService.deleteEntry(repoPath, relPath))
  )

  // Multi-forge (GitHub / Gitee / GitLab / extensible) handlers
  ipcMain.handle('forge:getSecretStatus', () => forgeService.secrets.getStatus())

  ipcMain.handle('forge:setAccountToken', (_e, accountId: string, token: string) =>
    wrapIpc(async () => {
      if (typeof accountId !== 'string' || !accountId.trim() || typeof token !== 'string') {
        throw new Error('FORGE_API_ERROR:Forge:invalid arguments')
      }
      return forgeService.secrets.set(accountId.trim(), token)
    })
  )

  ipcMain.handle('forge:detectRepo', (_e, repoPath: string, remoteDetails?: RemoteInfo[]) =>
    wrapIpc(async () => {
      // The renderer passes the remotes it just fetched with getRefs; only fall back to running the
      // whole ref listing (branches, tags, stashes, worktrees) again when it has none.
      const remotes = Array.isArray(remoteDetails)
        ? remoteDetails
        : (await gitService.getRefs(repoPath)).remoteDetails
      return forgeService.detectFromRemotes(remotes, settingsStore.get().forge, repoPath)
    })
  )

  ipcMain.handle(
    'forge:listProtectedBranchRefs',
    (_e, remotes: RemoteInfo[], repoPath?: string) =>
      wrapIpc(() =>
        forgeService.listProtectedBranchRefs(remotes, settingsStore.get().forge, repoPath)
      )
  )

  ipcMain.handle(
    'forge:testAuth',
    (_e, provider: ForgeProviderId, options?: ForgeTestAuthOptions) =>
      forgeService.testAuth(provider, settingsStore.get().forge, options)
  )

  ipcMain.handle(
    'forge:listPullRequests',
    (_e, target: ForgeRepoTarget, query: ForgeListQuery) =>
      wrapIpc(() => forgeService.listPullRequests(target, query, settingsStore.get().forge))
  )

  ipcMain.handle('forge:getPullRequestDetail', (_e, target: ForgeRepoTarget, number: number) =>
    wrapIpc(() =>
      forgeService.getPullRequestDetail(target, number, settingsStore.get().forge)
    )
  )

  ipcMain.handle('forge:listIssues', (_e, target: ForgeRepoTarget, query: ForgeListQuery) =>
    wrapIpc(() => forgeService.listIssues(target, query, settingsStore.get().forge))
  )

  ipcMain.handle('forge:getIssueDetail', (_e, target: ForgeRepoTarget, number: number) =>
    wrapIpc(() => forgeService.getIssueDetail(target, number, settingsStore.get().forge))
  )

  ipcMain.handle(
    'forge:createIssue',
    (_e, target: ForgeRepoTarget, input: ForgeCreateIssueInput) =>
      wrapIpc(() => forgeService.createIssue(target, input, settingsStore.get().forge))
  )

  ipcMain.handle(
    'forge:createComment',
    (_e, target: ForgeRepoTarget, kind: 'pr' | 'issue', number: number, body: string) =>
      wrapIpc(() =>
        forgeService.createComment(target, kind, number, body, settingsStore.get().forge)
      )
  )

  ipcMain.handle(
    'forge:updateItem',
    (
      _e,
      target: ForgeRepoTarget,
      kind: 'pr' | 'issue',
      number: number,
      input: ForgeUpdateItemInput
    ) =>
      wrapIpc(() =>
        forgeService.updateItem(target, kind, number, input, settingsStore.get().forge)
      )
  )

  ipcMain.handle(
    'forge:updateComment',
    (
      _e,
      target: ForgeRepoTarget,
      kind: 'pr' | 'issue',
      number: number,
      commentId: string,
      body: string
    ) =>
      wrapIpc(() =>
        forgeService.updateComment(
          target,
          kind,
          number,
          commentId,
          body,
          settingsStore.get().forge
        )
      )
  )

  ipcMain.handle(
    'forge:deleteComment',
    (_e, target: ForgeRepoTarget, kind: 'pr' | 'issue', number: number, commentId: string) =>
      wrapIpc(() =>
        forgeService.deleteComment(
          target,
          kind,
          number,
          commentId,
          settingsStore.get().forge
        )
      )
  )

  ipcMain.handle(
    'forge:checkoutPr',
    (
      _e,
      repoPath: string,
      target: ForgeRepoTarget,
      number: number,
      fetchRef: string,
      options?: ForgeCheckoutPrOptions
    ) =>
      wrapIpc(() =>
        gitService.checkoutForgePr(
          repoPath,
          target.remoteName,
          fetchRef,
          options?.localBranch || `pr-${number}`,
          options
        )
      )
  )

  // CI/CD (GitHub Actions / GitLab pipelines)
  ipcMain.handle('forge:listCiRuns', (_e, target: ForgeRepoTarget, query: ForgeCiListQuery) =>
    wrapIpc(() => forgeService.listCiRuns(target, query, settingsStore.get().forge))
  )

  ipcMain.handle('forge:getCiRunDetail', (_e, target: ForgeRepoTarget, runId: string) =>
    wrapIpc(() => forgeService.getCiRunDetail(target, runId, settingsStore.get().forge))
  )

  ipcMain.handle('forge:getCiJobLog', (_e, target: ForgeRepoTarget, jobId: string) =>
    wrapIpc(() => forgeService.getCiJobLog(target, jobId, settingsStore.get().forge))
  )

  ipcMain.handle(
    'forge:runCiAction',
    (_e, target: ForgeRepoTarget, runId: string, ref: string, action: ForgeCiRunAction) =>
      wrapIpc(async () => {
        if (action !== 'rerun' && action !== 'rerun-failed' && action !== 'cancel') {
          throw new Error(`Unknown CI action: ${String(action)}`)
        }
        await forgeService.runCiAction(target, runId, ref, action, settingsStore.get().forge)
      })
  )

  // AI
  ipcMain.handle('ai:getSecretStatus', () => aiService.secrets.getStatus())
  ipcMain.handle('ai:setApiKey', (_e, providerId: string, apiKey: string) =>
    wrapIpc(async () => {
      if (typeof providerId !== 'string' || !providerId || typeof apiKey !== 'string') {
        throw new Error('AI_ERROR:REQUEST_FAILED:invalid arguments')
      }
      aiService.setApiKey(providerId, apiKey)
    })
  )
  ipcMain.handle('ai:testProvider', (_e, providerId: string) =>
    wrapIpc(() => aiService.testProvider(providerId))
  )
  ipcMain.handle('ai:listModels', (_e, providerId: string, refresh?: boolean) =>
    wrapIpc(() => aiService.listModels(providerId, refresh))
  )
  ipcMain.handle('ai:loadAcpOptions', (_e, providerId: string, repoPath: string, threadId?: string, selection?: AiAssistantSelection) =>
    wrapIpc(() => aiService.loadAcpOptions(providerId, repoPath, threadId, selection))
  )
  ipcMain.handle('ai:start', (_e, taskId: string, request: unknown) =>
    wrapIpc(async () => {
      if (typeof taskId !== 'string') throw new Error('AI_ERROR:REQUEST_FAILED:invalid task id')
      // The service validates the request shape per feature
      await aiService.start(taskId, request)
    })
  )
  ipcMain.handle('ai:loadChat', (_e, repoPath: string) =>
    typeof repoPath === 'string' ? aiService.chats.get(repoPath) : { activeThreadId: null, threads: [] }
  )
  ipcMain.handle('ai:deleteAssistantThread', (_e, repoPath: string, threadId: string) =>
    wrapIpc(() => aiService.deleteAssistantThread(repoPath, threadId))
  )
  ipcMain.handle('ai:saveChat', (_e, repoPath: string, threads: AiAssistantThreads) =>
    wrapIpc(async () => {
      if (typeof repoPath !== 'string' || !threads || !Array.isArray(threads.threads)) {
        throw new Error('AI_ERROR:REQUEST_FAILED:invalid arguments')
      }
      aiService.chats.set(repoPath, threads)
    })
  )
  ipcMain.handle('ai:cancel', (_e, taskId: string) => {
    aiService.cancel(taskId)
  })
  ipcMain.handle('ai:respondPermission', (_e, taskId: string, requestId: string, decision: AiPermissionDecision) =>
    wrapIpc(async () => aiService.respondPermission(taskId, requestId, decision))
  )

  // Network proxy
  ipcMain.handle('network:getProxySecretStatus', () => networkProxyService.getSecretStatus())
  ipcMain.handle('network:saveProxy', (_e, input: NetworkProxySaveInput) =>
    wrapIpc(async () => {
      const result = await networkProxyService.saveConfig(input)
      // Recycle running ACP child processes so the next turn inherits the updated proxy env.
      void aiService.disposeAcp()
      return result
    })
  )
  ipcMain.handle('network:testProxy', (_e, request: NetworkProxyTestRequest) =>
    wrapIpc(() => networkProxyService.testProxy(request))
  )
  ipcMain.handle('network:resolveSystemProxy', (_e, targetUrl?: string) =>
    wrapIpc(() => networkProxyService.resolveSystemProxyStatus(targetUrl))
  )
}
