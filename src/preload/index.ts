import { contextBridge, ipcRenderer } from 'electron'
import type { GitDesktopAPI } from '@shared/ipc'
import type {
  CommandLogEntry,
  RepoChangeEvent,
  TaskStatusEvent,
  TerminalEvent
} from '@shared/git-types'
import type { UpdateStateSnapshot } from '@shared/updater-types'
import type { AiTaskEvent } from '@shared/ai-types'

const api: GitDesktopAPI = {
  platform: process.platform,
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onWindowMaximizedChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, maximized: boolean) => listener(maximized)
    ipcRenderer.on('event:windowMaximized', handler)
    return () => ipcRenderer.removeListener('event:windowMaximized', handler)
  },
  windowIsFullScreen: () => ipcRenderer.invoke('window:isFullScreen'),
  onWindowFullScreenChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, fullScreen: boolean) => listener(fullScreen)
    ipcRenderer.on('event:windowFullScreen', handler)
    return () => ipcRenderer.removeListener('event:windowFullScreen', handler)
  },
  setWindowUnsavedState: (hasUnsaved) => ipcRenderer.invoke('window:setUnsavedState', hasUnsaved),
  confirmWindowClose: () => ipcRenderer.invoke('window:confirmClose'),
  cancelWindowClose: () => ipcRenderer.invoke('window:cancelClose'),
  sampleBackdropLuma: (request) => ipcRenderer.invoke('window:sampleBackdropLuma', request),
  onRequestWindowClose: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('event:requestWindowClose', handler)
    return () => ipcRenderer.removeListener('event:requestWindowClose', handler)
  },

  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  updaterGetState: () => ipcRenderer.invoke('updater:getState'),
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterDownload: () => ipcRenderer.invoke('updater:download'),
  updaterInstall: () => ipcRenderer.invoke('updater:install'),
  storageGetSummary: () => ipcRenderer.invoke('storage:getSummary'),
  storageClear: (categories) => ipcRenderer.invoke('storage:clear', categories),
  storageOpenDataDir: () => ipcRenderer.invoke('storage:openDataDir'),
  getSettings: () => ipcRenderer.invoke('app:getSettings'),
  updateSettings: (partial) => ipcRenderer.invoke('app:updateSettings', partial),
  getGlobalGitIdentity: () => ipcRenderer.invoke('git:getGlobalIdentity'),
  setGlobalGitIdentity: (identity) => ipcRenderer.invoke('git:setGlobalIdentity', identity),
  listRepoSummaries: (paths) => ipcRenderer.invoke('repo:listSummaries', paths),
  pickRepoFolder: () => ipcRenderer.invoke('dialog:pickRepoFolder'),
  validateRepo: (repoPath) => ipcRenderer.invoke('repo:validate', repoPath),
  scanRepoPath: (targetPath, maxDepth) => ipcRenderer.invoke('repo:scan', targetPath, maxDepth),
  cloneRepo: (url, parentDir, folderName) =>
    ipcRenderer.invoke('repo:clone', url, parentDir, folderName),
  initRepo: (targetDir, initialBranch) =>
    ipcRenderer.invoke('repo:init', targetDir, initialBranch),
  watchRepo: (repoPath) => ipcRenderer.invoke('repo:watch', repoPath),

  openInTerminal: (repoPath) => ipcRenderer.invoke('system:openInTerminal', repoPath),
  showInExplorer: (targetPath) => ipcRenderer.invoke('system:showInExplorer', targetPath),
  openFileInSystem: (repoPath, relativePath) =>
    ipcRenderer.invoke('system:openFile', repoPath, relativePath),
  openExternalUrl: (url) => ipcRenderer.invoke('system:openExternalUrl', url),
  copyToClipboard: (text) => ipcRenderer.invoke('system:copyClipboard', text),
  readFromClipboard: () => ipcRenderer.invoke('system:readClipboard'),
  listSystemFonts: () => ipcRenderer.invoke('system:listFonts'),
  resolveAvatars: (requests) => ipcRenderer.invoke('avatar:resolve', requests),
  getCommandLogs: (repoPath) => ipcRenderer.invoke('logs:get', repoPath),
  clearCommandLogs: () => ipcRenderer.invoke('logs:clear'),

  terminalListProfiles: () => ipcRenderer.invoke('terminal:listProfiles'),
  terminalCreate: (repoPath, options) => ipcRenderer.invoke('terminal:create', repoPath, options),
  terminalWrite: (sessionId, data) => ipcRenderer.invoke('terminal:write', sessionId, data),
  terminalResize: (sessionId, cols, rows) =>
    ipcRenderer.invoke('terminal:resize', sessionId, cols, rows),
  terminalKill: (sessionId) => ipcRenderer.invoke('terminal:kill', sessionId),

  getStatus: (repoPath) => ipcRenderer.invoke('git:getStatus', repoPath),
  getRefs: (repoPath) => ipcRenderer.invoke('git:getRefs', repoPath),
  getFileDiff: (repoPath, filePath, options) =>
    ipcRenderer.invoke('git:getFileDiff', repoPath, filePath, options),
  getCommitGraph: (repoPath, options) =>
    ipcRenderer.invoke('git:getCommitGraph', repoPath, options),
  getCommitDetail: (repoPath, hash) =>
    ipcRenderer.invoke('git:getCommitDetail', repoPath, hash),
  getCommitFileDiff: (repoPath, hash, filePath, ignoreWhitespace, contextLines) =>
    ipcRenderer.invoke(
      'git:getCommitFileDiff',
      repoPath,
      hash,
      filePath,
      ignoreWhitespace,
      contextLines
    ),
  getStashDetail: (repoPath, stashRef) =>
    ipcRenderer.invoke('git:getStashDetail', repoPath, stashRef),
  getStashFileDiff: (repoPath, stashRef, filePath, ignoreWhitespace, contextLines) =>
    ipcRenderer.invoke(
      'git:getStashFileDiff',
      repoPath,
      stashRef,
      filePath,
      ignoreWhitespace,
      contextLines
    ),
  getLastCommitMessage: (repoPath) =>
    ipcRenderer.invoke('git:getLastCommitMessage', repoPath),
  getReflog: (repoPath, limit) => ipcRenderer.invoke('git:getReflog', repoPath, limit),
  getFileHistory: (repoPath, filePath, limit) =>
    ipcRenderer.invoke('git:getFileHistory', repoPath, filePath, limit),

  stageFiles: (repoPath, paths) => ipcRenderer.invoke('git:stageFiles', repoPath, paths),
  unstageFiles: (repoPath, paths) => ipcRenderer.invoke('git:unstageFiles', repoPath, paths),
  stageAll: (repoPath) => ipcRenderer.invoke('git:stageAll', repoPath),
  unstageAll: (repoPath) => ipcRenderer.invoke('git:unstageAll', repoPath),
  discardFiles: (repoPath, files, options) =>
    ipcRenderer.invoke('git:discardFiles', repoPath, files, options),
  applyPatchAction: (req) => ipcRenderer.invoke('git:applyPatchAction', req),
  commit: (repoPath, options) => ipcRenderer.invoke('git:commit', repoPath, options),
  undoCommit: (repoPath, req) => ipcRenderer.invoke('git:undoCommit', repoPath, req),
  isCommitInUpstream: (repoPath, hash) => ipcRenderer.invoke('git:isCommitInUpstream', repoPath, hash),
  addToGitignore: (repoPath, pattern, exactPath) =>
    ipcRenderer.invoke('git:addToGitignore', repoPath, pattern, exactPath),
  resolveConflict: (repoPath, filePath, strategy) =>
    ipcRenderer.invoke('git:resolveConflict', repoPath, filePath, strategy),
  getConflictContext: (repoPath, filePath) =>
    ipcRenderer.invoke('git:getConflictContext', repoPath, filePath),
  saveConflictResolution: (repoPath, filePath, options) =>
    ipcRenderer.invoke('git:saveConflictResolution', repoPath, filePath, options),
  checkConflictMarkers: (repoPath, filePath) =>
    ipcRenderer.invoke('git:checkConflictMarkers', repoPath, filePath),
  inspectIndexLock: (repoPath) => ipcRenderer.invoke('git:inspectIndexLock', repoPath),
  removeStaleIndexLock: (repoPath, expectedMtimeMs) =>
    ipcRenderer.invoke('git:removeStaleIndexLock', repoPath, expectedMtimeMs),
  workflowControl: (repoPath, action) =>
    ipcRenderer.invoke('git:workflowControl', repoPath, action),

  checkout: (repoPath, target, isRemoteBranch, detach) =>
    ipcRenderer.invoke('git:checkout', repoPath, target, isRemoteBranch, detach),
  createBranch: (repoPath, name, startPoint, checkoutAfter) =>
    ipcRenderer.invoke('git:createBranch', repoPath, name, startPoint, checkoutAfter),
  renameBranch: (repoPath, oldName, newName) =>
    ipcRenderer.invoke('git:renameBranch', repoPath, oldName, newName),
  deleteBranch: (repoPath, name, force) =>
    ipcRenderer.invoke('git:deleteBranch', repoPath, name, force),
  deleteRemoteBranch: (repoPath, remoteName, branchName) =>
    ipcRenderer.invoke('git:deleteRemoteBranch', repoPath, remoteName, branchName),
  merge: (repoPath, sourceRef) => ipcRenderer.invoke('git:merge', repoPath, sourceRef),
  rebase: (repoPath, targetRef) => ipcRenderer.invoke('git:rebase', repoPath, targetRef),
  createTag: (repoPath, name, targetHash, message) =>
    ipcRenderer.invoke('git:createTag', repoPath, name, targetHash, message),
  deleteTag: (repoPath, name) => ipcRenderer.invoke('git:deleteTag', repoPath, name),
  pushTag: (repoPath, tagName, remote) =>
    ipcRenderer.invoke('git:pushTag', repoPath, tagName, remote),
  pushAllTags: (repoPath, remote) => ipcRenderer.invoke('git:pushAllTags', repoPath, remote),
  deleteRemoteTag: (repoPath, tagName, remote) =>
    ipcRenderer.invoke('git:deleteRemoteTag', repoPath, tagName, remote),
  cherryPick: (repoPath, hash, options) =>
    ipcRenderer.invoke('git:cherryPick', repoPath, hash, options),
  revertCommit: (repoPath, hash, options) =>
    ipcRenderer.invoke('git:revertCommit', repoPath, hash, options),
  resetToCommit: (repoPath, hash, mode) =>
    ipcRenderer.invoke('git:resetToCommit', repoPath, hash, mode),

  stashPush: (repoPath, options) => ipcRenderer.invoke('git:stashPush', repoPath, options),
  stashApply: (repoPath, stashRef) => ipcRenderer.invoke('git:stashApply', repoPath, stashRef),
  stashPop: (repoPath, stashRef) => ipcRenderer.invoke('git:stashPop', repoPath, stashRef),
  stashDrop: (repoPath, stashRef) => ipcRenderer.invoke('git:stashDrop', repoPath, stashRef),
  stashBranch: (repoPath, branchName, stashRef) =>
    ipcRenderer.invoke('git:stashBranch', repoPath, branchName, stashRef),
  stashClear: (repoPath) => ipcRenderer.invoke('git:stashClear', repoPath),

  addRemote: (repoPath, name, url) => ipcRenderer.invoke('git:addRemote', repoPath, name, url),
  setRemoteUrl: (repoPath, name, url) => ipcRenderer.invoke('git:setRemoteUrl', repoPath, name, url),
  removeRemote: (repoPath, name) => ipcRenderer.invoke('git:removeRemote', repoPath, name),
  addWorktree: (repoPath, targetPath, branch, createNewBranch, startPoint) =>
    ipcRenderer.invoke('git:addWorktree', repoPath, targetPath, branch, createNewBranch, startPoint),
  removeWorktree: (repoPath, worktreePath, force) =>
    ipcRenderer.invoke('git:removeWorktree', repoPath, worktreePath, force),
  pruneWorktrees: (repoPath) => ipcRenderer.invoke('git:pruneWorktrees', repoPath),

  fetch: (repoPath, remote, options) => ipcRenderer.invoke('git:fetch', repoPath, remote, options),
  pull: (repoPath, options) => ipcRenderer.invoke('git:pull', repoPath, options),
  push: (repoPath, options) => ipcRenderer.invoke('git:push', repoPath, options),

  fsReadDir: (repoPath, relPath) => ipcRenderer.invoke('fs:readDir', repoPath, relPath),
  fsSearchFiles: (repoPath, query) => ipcRenderer.invoke('fs:searchFiles', repoPath, query),
  fsSearchContent: (repoPath, options) => ipcRenderer.invoke('fs:searchContent', repoPath, options),
  fsCancelSearch: (searchId) => ipcRenderer.invoke('fs:cancelSearch', searchId),
  fsReplaceInFiles: (repoPath, request) =>
    ipcRenderer.invoke('fs:replaceInFiles', repoPath, request),
  fsReadFile: (repoPath, relPath) => ipcRenderer.invoke('fs:readFile', repoPath, relPath),
  fsWriteFile: (repoPath, relPath, content, options) =>
    ipcRenderer.invoke('fs:writeFile', repoPath, relPath, content, options),
  fsCreateFile: (repoPath, relPath) => ipcRenderer.invoke('fs:createFile', repoPath, relPath),
  fsCreateDir: (repoPath, relPath) => ipcRenderer.invoke('fs:createDir', repoPath, relPath),
  fsRenameEntry: (repoPath, oldRelPath, newRelPath) =>
    ipcRenderer.invoke('fs:renameEntry', repoPath, oldRelPath, newRelPath),
  fsDeleteEntry: (repoPath, relPath) => ipcRenderer.invoke('fs:deleteEntry', repoPath, relPath),

  forgeGetSecretStatus: () => ipcRenderer.invoke('forge:getSecretStatus'),
  forgeSetAccountToken: (accountId, token) =>
    ipcRenderer.invoke('forge:setAccountToken', accountId, token),
  forgeDetectRepo: (repoPath, remoteDetails) =>
    ipcRenderer.invoke('forge:detectRepo', repoPath, remoteDetails),
  forgeListProtectedBranchRefs: (remotes, repoPath) =>
    ipcRenderer.invoke('forge:listProtectedBranchRefs', remotes, repoPath),
  forgeTestAuth: (provider, options) => ipcRenderer.invoke('forge:testAuth', provider, options),
  listForgeCloneRepositories: (source, page, accountId) =>
    ipcRenderer.invoke('forge:listCloneRepositories', source, page, accountId),
  cloneForgeRepository: (source, fullName, url, parentDir, folderName, accountId) =>
    ipcRenderer.invoke('forge:cloneRepository', source, fullName, url, parentDir, folderName, accountId),
  forgeListPullRequests: (target, query) =>
    ipcRenderer.invoke('forge:listPullRequests', target, query),
  forgeGetPullRequestDetail: (target, number) =>
    ipcRenderer.invoke('forge:getPullRequestDetail', target, number),
  forgeListIssues: (target, query) => ipcRenderer.invoke('forge:listIssues', target, query),
  forgeGetIssueDetail: (target, number) =>
    ipcRenderer.invoke('forge:getIssueDetail', target, number),
  forgeCreateIssue: (target, input) => ipcRenderer.invoke('forge:createIssue', target, input),
  forgeCreateComment: (target, kind, number, body) =>
    ipcRenderer.invoke('forge:createComment', target, kind, number, body),
  forgeUpdateItem: (target, kind, number, input) =>
    ipcRenderer.invoke('forge:updateItem', target, kind, number, input),
  forgeUpdateComment: (target, kind, number, commentId, body) =>
    ipcRenderer.invoke('forge:updateComment', target, kind, number, commentId, body),
  forgeDeleteComment: (target, kind, number, commentId) =>
    ipcRenderer.invoke('forge:deleteComment', target, kind, number, commentId),
  forgeCheckoutPr: (repoPath, target, number, fetchRef, options) =>
    ipcRenderer.invoke('forge:checkoutPr', repoPath, target, number, fetchRef, options),
  forgeListCiRuns: (target, query) => ipcRenderer.invoke('forge:listCiRuns', target, query),
  forgeGetCiRunDetail: (target, runId) =>
    ipcRenderer.invoke('forge:getCiRunDetail', target, runId),
  forgeGetCiJobLog: (target, jobId) => ipcRenderer.invoke('forge:getCiJobLog', target, jobId),
  forgeRunCiAction: (target, runId, ref, action) =>
    ipcRenderer.invoke('forge:runCiAction', target, runId, ref, action),

  aiGetSecretStatus: () => ipcRenderer.invoke('ai:getSecretStatus'),
  aiSetApiKey: (providerId, apiKey) => ipcRenderer.invoke('ai:setApiKey', providerId, apiKey),
  aiTestProvider: (providerId) => ipcRenderer.invoke('ai:testProvider', providerId),
  aiListModels: (providerId, refresh) => ipcRenderer.invoke('ai:listModels', providerId, refresh),
  aiLoadAcpOptions: (providerId, repoPath, threadId, selection) =>
    ipcRenderer.invoke('ai:loadAcpOptions', providerId, repoPath, threadId, selection),
  aiStart: (taskId, request) => ipcRenderer.invoke('ai:start', taskId, request),
  aiCancel: (taskId) => ipcRenderer.invoke('ai:cancel', taskId),
  aiRespondPermission: (taskId, requestId, decision) => ipcRenderer.invoke('ai:respondPermission', taskId, requestId, decision),
  aiLoadChat: (repoPath) => ipcRenderer.invoke('ai:loadChat', repoPath),
  aiSaveChat: (repoPath, threads) => ipcRenderer.invoke('ai:saveChat', repoPath, threads),
  aiDeleteAssistantThread: (repoPath, threadId) => ipcRenderer.invoke('ai:deleteAssistantThread', repoPath, threadId),

  networkGetProxySecretStatus: () => ipcRenderer.invoke('network:getProxySecretStatus'),
  networkSaveProxy: (input) => ipcRenderer.invoke('network:saveProxy', input),
  networkTestProxy: (request) => ipcRenderer.invoke('network:testProxy', request),
  networkResolveSystemProxy: (targetUrl) => ipcRenderer.invoke('network:resolveSystemProxy', targetUrl),

  onAiEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, event: AiTaskEvent) => listener(event)
    ipcRenderer.on('event:aiEvent', handler)
    return () => ipcRenderer.removeListener('event:aiEvent', handler)
  },
  onCommandLog: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, entry: CommandLogEntry) => listener(entry)
    ipcRenderer.on('event:commandLog', handler)
    return () => ipcRenderer.removeListener('event:commandLog', handler)
  },
  onRepoChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, event: RepoChangeEvent) => listener(event)
    ipcRenderer.on('event:repoChanged', handler)
    return () => ipcRenderer.removeListener('event:repoChanged', handler)
  },
  onTaskStatus: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, event: TaskStatusEvent) => listener(event)
    ipcRenderer.on('event:taskStatus', handler)
    return () => ipcRenderer.removeListener('event:taskStatus', handler)
  },
  onTerminalEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, event: TerminalEvent) => listener(event)
    ipcRenderer.on('event:terminalEvent', handler)
    return () => ipcRenderer.removeListener('event:terminalEvent', handler)
  },
  onUpdateState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateStateSnapshot) =>
      listener(state)
    ipcRenderer.on('event:updateState', handler)
    return () => ipcRenderer.removeListener('event:updateState', handler)
  }
}

contextBridge.exposeInMainWorld('gitDesktop', api)
