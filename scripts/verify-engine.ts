import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { GitService } from '../src/main/git/service'
import { redactSecrets } from '../src/main/git/executor'
import { RepoWatcher } from '../src/main/git/watcher'
import { IntegratedTerminalManager } from '../src/main/terminal/manager'
import {
  buildThreeWayMergeModel,
  countRemainingConflictMarkers,
  resolveLinesForChoice
} from '../src/shared/three-way-merge'

const SANDBOX_ROOT = resolve(process.cwd(), '.sandbox')
const SOURCE_DEMO = join(SANDBOX_ROOT, 'demo-app')
const SOURCE_DOCS = join(SANDBOX_ROOT, 'docs-kit')
const SOURCE_MERGE = join(SANDBOX_ROOT, 'merge-lab')
const SOURCE_REMOTE = join(SANDBOX_ROOT, 'remote-demo.git')
const TEST_WORK = join(SANDBOX_ROOT, '_verify-copy')
const TEST_MERGE = join(SANDBOX_ROOT, '_verify-merge')
const TEST_REMOTE = join(SANDBOX_ROOT, '_verify-remote.git')
const TEST_EXTRA = join(SANDBOX_ROOT, '_verify-extra')
const TEST_TRASH = join(SANDBOX_ROOT, '_verify-trash')

async function run(): Promise<void> {
  assert.ok(existsSync(SOURCE_DEMO), 'Sandbox demo-app missing; run pnpm sandbox:create first')
  assert.ok(existsSync(SOURCE_MERGE), 'Sandbox merge-lab missing; run pnpm sandbox:create first')

  // Copy demo-app, merge-lab and remote-demo.git so verification never mutates user sandboxes
  rmSync(TEST_WORK, { recursive: true, force: true })
  rmSync(TEST_MERGE, { recursive: true, force: true })
  rmSync(TEST_REMOTE, { recursive: true, force: true })
  rmSync(TEST_EXTRA, { recursive: true, force: true })
  rmSync(TEST_TRASH, { recursive: true, force: true })
  mkdirSync(TEST_TRASH, { recursive: true })
  cpSync(SOURCE_DEMO, TEST_WORK, { recursive: true })
  cpSync(SOURCE_MERGE, TEST_MERGE, { recursive: true })
  cpSync(SOURCE_REMOTE, TEST_REMOTE, { recursive: true })

  const git = new GitService(undefined, undefined, {
    trashItem: async (absPath: string) => {
      const dest = join(TEST_TRASH, `${Date.now()}-${Math.random().toString(36).slice(2)}-${basename(absPath)}`)
      renameSync(absPath, dest)
    }
  })
  const logs: Array<{ command: string; isWrite: boolean }> = []
  git.executor.subscribeLogs((entry) => {
    if (entry.status !== 'running') {
      logs.push({ command: entry.command, isWrite: entry.isWrite })
    }
  })

  try {
    // 1. Multi-repo summaries & Chinese filenames
    const [sum1, sum2] = await Promise.all([
      git.getRepoSummary(TEST_WORK),
      git.getRepoSummary(SOURCE_DOCS)
    ])
    assert.equal(sum1.exists, true)
    assert.equal(sum1.branch, 'main')
    assert.equal(sum1.ahead, 1)
    assert.equal(sum2.exists, true)

    const status0 = await git.getStatus(TEST_WORK)
    assert.ok(
      status0.unstaged.some((f) => f.path === 'src/模块配置.ts'),
      'Chinese filename must be unescaped'
    )
    assert.ok(
      status0.untracked.some((f) => f.path === 'docs/版本规划草案.md'),
      'Chinese untracked file must be detected'
    )
    assert.ok(status0.staged.some((f) => f.path === 'src/theme.ts'))

    // Verify every read command used --no-optional-locks
    const readLogs = logs.filter((l) => !l.isWrite)
    assert.ok(readLogs.length > 0, 'Expected read command logs')
    for (const rl of readLogs) {
      assert.ok(
        rl.command.includes('--no-optional-locks'),
        `Read command missing --no-optional-locks: ${rl.command}`
      )
    }

    // 2. Image diff preview & untracked diff
    const imgDiff = await git.getFileDiff(TEST_WORK, 'assets/logo.png', { staged: false })
    assert.equal(imgDiff.isImage, true)
    assert.ok(imgDiff.oldImageDataUrl?.startsWith('data:image/png;base64,'))
    assert.ok(imgDiff.newImageDataUrl?.startsWith('data:image/png;base64,'))

    const untrackedDiff = await git.getFileDiff(TEST_WORK, 'docs/版本规划草案.md', {
      staged: false,
      untracked: true
    })
    assert.ok(untrackedDiff.additions > 0)

    // 3. Multi-hunk diff, single-line stage, hunk stage, single-line unstage, single-line discard
    const engineDiff0 = await git.getFileDiff(TEST_WORK, 'src/engine.ts', { staged: false })
    assert.ok(engineDiff0.hunks.length >= 2, `Expected >=2 hunks, got ${engineDiff0.hunks.length}`)

    // Stage single added line from hunk 0
    const firstAddLine = engineDiff0.hunks[0].lines.find((l) => l.type === 'add')
    assert.ok(firstAddLine, 'Expected added line in hunk 0')
    await git.applyPatchAction({
      repoPath: TEST_WORK,
      filePath: 'src/engine.ts',
      staged: false,
      action: 'stage',
      hunkIndex: 0,
      lineIds: [firstAddLine.id]
    })

    const engineStaged1 = await git.getFileDiff(TEST_WORK, 'src/engine.ts', { staged: true })
    assert.equal(engineStaged1.additions, 1, 'Exactly 1 line should be staged')

    // Unstage that single staged line back
    const stagedAddLine = engineStaged1.hunks[0].lines.find((l) => l.type === 'add')
    assert.ok(stagedAddLine)
    await git.applyPatchAction({
      repoPath: TEST_WORK,
      filePath: 'src/engine.ts',
      staged: true,
      action: 'unstage',
      hunkIndex: 0,
      lineIds: [stagedAddLine.id]
    })
    const engineStagedAfterUnstage = await git.getFileDiff(TEST_WORK, 'src/engine.ts', {
      staged: true
    })
    assert.equal(engineStagedAfterUnstage.hunks.length, 0, 'Staged diff should now be empty')

    // Stage entire hunk 0, then discard hunk 0 from unstaged remaining hunks
    await git.applyPatchAction({
      repoPath: TEST_WORK,
      filePath: 'src/engine.ts',
      staged: false,
      action: 'stage',
      hunkIndex: 0
    })
    const engineStagedHunk = await git.getFileDiff(TEST_WORK, 'src/engine.ts', { staged: true })
    assert.ok(engineStagedHunk.hunks.length === 1 && engineStagedHunk.additions >= 2)

    const engineUnstagedRem = await git.getFileDiff(TEST_WORK, 'src/engine.ts', { staged: false })
    const remCountBefore = engineUnstagedRem.hunks.length
    await git.applyPatchAction({
      repoPath: TEST_WORK,
      filePath: 'src/engine.ts',
      staged: false,
      action: 'discard',
      hunkIndex: 0
    })
    const engineUnstagedAfterDiscard = await git.getFileDiff(TEST_WORK, 'src/engine.ts', {
      staged: false
    })
    assert.equal(engineUnstagedAfterDiscard.hunks.length, remCountBefore - 1)

    // 4. Commit & Amend
    await git.commit(TEST_WORK, { subject: 'test: 局部暂存后提交验证', body: '正文详情' })
    const lastMsg = await git.getLastCommitMessage(TEST_WORK)
    assert.equal(lastMsg.subject, 'test: 局部暂存后提交验证')
    assert.equal(lastMsg.body, '正文详情')

    await git.commit(TEST_WORK, { subject: 'test: Amend 修改提交信息成功', amend: true })
    const amendedMsg = await git.getLastCommitMessage(TEST_WORK)
    assert.equal(amendedMsg.subject, 'test: Amend 修改提交信息成功')

    // Clean remaining worktree changes via stash push, inspect, apply, drop
    await git.stashPush(TEST_WORK, { message: '自测储藏验证', includeUntracked: true })
    const refsAfterStash = await git.getRefs(TEST_WORK)
    assert.ok(refsAfterStash.stashes[0].message.includes('自测储藏验证'))
    const stashDetail = await git.getStashDetail(TEST_WORK, 'stash@{0}')
    assert.ok(stashDetail.files.length >= 1)
    await git.stashApply(TEST_WORK, 'stash@{0}')
    await git.stashDrop(TEST_WORK, 'stash@{0}')

    // Discard working tree changes cleanly
    const stBeforeClean = await git.getStatus(TEST_WORK)
    await git.discardFiles(
      TEST_WORK,
      [
        ...stBeforeClean.unstaged.map((f) => ({ path: f.path, untracked: false })),
        ...stBeforeClean.untracked.map((f) => ({ path: f.path, untracked: true }))
      ]
    )
    const stClean = await git.getStatus(TEST_WORK)
    assert.equal(stClean.totalChanges, 0)

    // 5. Commit Graph DAG, search, commit detail & diff
    const graphAll = await git.getCommitGraph(TEST_WORK, { scope: 'all' })
    assert.ok(graphAll.length >= 6)
    const mergeNode = graphAll.find((n) => n.parents.length >= 2)
    assert.ok(mergeNode, 'Expected merge commit with 2 parents in graph')
    assert.equal(mergeNode.edgesToParents.length, 2)

    const searchRes = await git.getCommitGraph(TEST_WORK, { scope: 'all', search: '中文文件名' })
    assert.ok(searchRes.length >= 1)

    const detail = await git.getCommitDetail(TEST_WORK, searchRes[0].hash)
    assert.ok(detail.files.length >= 1)
    const commitFileDiff = await git.getCommitFileDiff(TEST_WORK, detail.hash, detail.files[0].path)
    assert.ok(commitFileDiff.hunks.length >= 1)

    // 6. Branch create, checkout, cherry-pick, revert, tag, reset soft/mixed/hard, delete branch
    await git.createBranch(TEST_WORK, 'verify/temp-branch', 'main', true)
    const stOnBranch = await git.getStatus(TEST_WORK)
    assert.equal(stOnBranch.branch, 'verify/temp-branch')

    const hotfixCommits = await git.getCommitGraph(TEST_WORK, {
      scope: 'all',
      search: 'core.quotepath'
    })
    assert.ok(hotfixCommits.length === 1)
    await git.cherryPick(TEST_WORK, hotfixCommits[0].hash)
    const afterCp = await git.getLastCommitMessage(TEST_WORK)
    assert.ok(afterCp.subject.includes('core.quotepath'))

    const cpHead = (await git.getStatus(TEST_WORK)).headOid!
    await git.createTag(TEST_WORK, 'v9.9.9-test', cpHead, '测试标签')
    const refsWithTag = await git.getRefs(TEST_WORK)
    assert.ok(refsWithTag.tags.some((t) => t.name === 'v9.9.9-test'))
    await git.deleteTag(TEST_WORK, 'v9.9.9-test')

    await git.revertCommit(TEST_WORK, cpHead)
    const afterRevert = await git.getLastCommitMessage(TEST_WORK)
    assert.ok(afterRevert.subject.startsWith('Revert'))

    // Reset soft -> mixed -> hard
    await git.resetToCommit(TEST_WORK, 'HEAD~1', 'soft')
    assert.ok((await git.getStatus(TEST_WORK)).staged.length >= 1)
    await git.resetToCommit(TEST_WORK, 'HEAD', 'mixed')
    assert.equal((await git.getStatus(TEST_WORK)).staged.length, 0)
    await git.resetToCommit(TEST_WORK, 'main', 'hard')
    assert.equal((await git.getStatus(TEST_WORK)).totalChanges, 0)

    await git.checkout(TEST_WORK, 'main')
    await git.deleteBranch(TEST_WORK, 'verify/temp-branch', false)

    // 7. Remote management, tag push/delete-remote, remote branch delete
    await git.setRemoteUrl(TEST_WORK, 'origin', TEST_REMOTE)
    await git.addRemote(TEST_WORK, 'upstream', TEST_REMOTE)
    const refsWithRemotes = await git.getRefs(TEST_WORK)
    assert.ok(refsWithRemotes.remoteDetails.some((r) => r.name === 'upstream'))
    await git.removeRemote(TEST_WORK, 'upstream')
    await git.fetch(TEST_WORK)

    await git.createTag(TEST_WORK, 'v1.0.0-verify', 'HEAD', '验证推送标签')
    await git.pushTag(TEST_WORK, 'v1.0.0-verify', 'origin')
    await git.pushAllTags(TEST_WORK, 'origin')
    await git.deleteRemoteTag(TEST_WORK, 'v1.0.0-verify', 'origin')
    await git.deleteTag(TEST_WORK, 'v1.0.0-verify')

    // 8. Branch rename, rebase, remote branch delete
    await git.createBranch(TEST_WORK, 'verify/old-name', 'main', true)
    await git.renameBranch(TEST_WORK, 'verify/old-name', 'verify/new-name')
    assert.equal((await git.getStatus(TEST_WORK)).branch, 'verify/new-name')
    await git.push(TEST_WORK, { setUpstream: true })
    await git.deleteRemoteBranch(TEST_WORK, 'origin', 'verify/new-name')

    await git.checkout(TEST_WORK, 'hotfix/chinese-path')
    await git.rebase(TEST_WORK, 'main')
    await git.checkout(TEST_WORK, 'main')
    await git.deleteBranch(TEST_WORK, 'verify/new-name', true)

    // 9. Stash --keep-index, untracked preview in stash, stashBranch, stashClear
    writeFileSync(join(TEST_WORK, 'staged-keep.txt'), 'staged content\n', 'utf-8')
    await git.stageFiles(TEST_WORK, ['staged-keep.txt'])
    writeFileSync(join(TEST_WORK, 'untracked-stash.txt'), 'hello stash untracked\n', 'utf-8')
    await git.stashPush(TEST_WORK, {
      message: '含未跟踪与保留暂存区',
      includeUntracked: true,
      keepIndex: true
    })
    assert.ok((await git.getStatus(TEST_WORK)).staged.some((f) => f.path === 'staged-keep.txt'))
    const stashUntrackedDetail = await git.getStashDetail(TEST_WORK, 'stash@{0}')
    assert.ok(
      stashUntrackedDetail.files.some((f) => f.path === 'untracked-stash.txt'),
      'Untracked file must be visible in stash detail'
    )
    const stashUntrackedDiff = await git.getStashFileDiff(
      TEST_WORK,
      'stash@{0}',
      'untracked-stash.txt'
    )
    assert.ok(stashUntrackedDiff.additions >= 1)

    await git.unstageFiles(TEST_WORK, ['staged-keep.txt'])
    await git.discardFiles(TEST_WORK, [{ path: 'staged-keep.txt', untracked: true }])
    await git.stashBranch(TEST_WORK, 'verify/from-stash', 'stash@{0}')
    assert.equal((await git.getStatus(TEST_WORK)).branch, 'verify/from-stash')
    await git.discardFiles(TEST_WORK, [{ path: 'untracked-stash.txt', untracked: true }])
    await git.checkout(TEST_WORK, 'main')
    await git.deleteBranch(TEST_WORK, 'verify/from-stash', true)

    await git.stashClear(TEST_WORK)
    assert.equal((await git.getRefs(TEST_WORK)).stashes.length, 0)

    // 10. .gitignore helper
    await git.addToGitignore(TEST_WORK, '', true)
    await git.addToGitignore(TEST_WORK, '///', true)
    assert.equal(existsSync(join(TEST_WORK, '.gitignore')), false)
    await git.addToGitignore(TEST_WORK, '//folder/a[1].txt', true)
    await git.addToGitignore(TEST_WORK, 'folder/a[1].txt', true)
    await git.addToGitignore(TEST_WORK, '*.local-log')
    await git.addToGitignore(TEST_WORK, '*.local-log') // idempotent
    const gi = readFileSync(join(TEST_WORK, '.gitignore'), 'utf-8')
    assert.deepEqual(gi.split(/\r?\n/).filter(Boolean), ['/folder/a\\[1\\].txt', '*.local-log'])
    assert.equal(gi.split('*.local-log').length - 1, 1)
    await git.discardFiles(TEST_WORK, [{ path: '.gitignore', untracked: true }])

    // 11. Merge conflict resolution (ours) & merge-abort
    await git.createBranch(TEST_WORK, 'verify/conflict-a', 'main', true)
    writeFileSync(join(TEST_WORK, 'README.md'), '# Conflict Branch A\n', 'utf-8')
    await git.stageFiles(TEST_WORK, ['README.md'])
    await git.commit(TEST_WORK, { subject: 'conflict a' })

    await git.createBranch(TEST_WORK, 'verify/conflict-b', 'main', true)
    writeFileSync(join(TEST_WORK, 'README.md'), '# Conflict Branch B\n', 'utf-8')
    await git.stageFiles(TEST_WORK, ['README.md'])
    await git.commit(TEST_WORK, { subject: 'conflict b' })

    let mergeFailed = false
    try {
      await git.merge(TEST_WORK, 'verify/conflict-a')
    } catch {
      mergeFailed = true
    }
    assert.equal(mergeFailed, true, 'Expected merge conflict')
    const conflictStatus = await git.getStatus(TEST_WORK)
    assert.equal(conflictStatus.isMerging, true)
    assert.ok(conflictStatus.conflicted.some((f) => f.path === 'README.md'))
    writeFileSync(join(TEST_WORK, 'stage-all-ordinary.txt'), 'ordinary change\n', 'utf-8')
    await git.stageAll(TEST_WORK)
    const afterStageAll = await git.getStatus(TEST_WORK)
    assert.ok(afterStageAll.conflicted.some((f) => f.path === 'README.md'))
    assert.ok(afterStageAll.staged.some((f) => f.path === 'stage-all-ordinary.txt'))
    await git.resolveConflict(TEST_WORK, 'README.md', 'ours')
    assert.equal((await git.getStatus(TEST_WORK)).conflicted.length, 0)
    await git.workflowControl(TEST_WORK, 'merge-abort')
    assert.equal((await git.getStatus(TEST_WORK)).isMerging, false)
    await git.checkout(TEST_WORK, 'main')
    await git.deleteBranch(TEST_WORK, 'verify/conflict-a', true)
    await git.deleteBranch(TEST_WORK, 'verify/conflict-b', true)

    // 12. Reflog & File History
    const reflog = await git.getReflog(TEST_WORK, 50)
    assert.ok(reflog.length >= 5)
    const fileHistory = await git.getFileHistory(TEST_WORK, 'src/theme.ts', 50)
    assert.ok(fileHistory.length >= 1)

    // 13. Worktree add / list / remove / prune
    const wtPath = join(TEST_EXTRA, 'wt-branch')
    await git.addWorktree(TEST_WORK, wtPath, 'verify/wt-branch', true)
    const refsWithWt = await git.getRefs(TEST_WORK)
    assert.ok(refsWithWt.worktrees.length >= 2)
    await git.removeWorktree(TEST_WORK, wtPath, true)

    const staleWtPath = join(TEST_EXTRA, 'wt-stale')
    await git.addWorktree(TEST_WORK, staleWtPath, 'verify/wt-stale', true)
    rmSync(staleWtPath, { recursive: true, force: true })
    await git.pruneWorktrees(TEST_WORK)
    const refsAfterPrune = await git.getRefs(TEST_WORK)
    assert.ok(
      !refsAfterPrune.worktrees.some((wt) => resolve(wt.path) === resolve(staleWtPath)),
      'Pruned stale worktree must disappear from worktree list'
    )

    // 14. Clone & Init new repo
    const cloned = await git.cloneRepo(TEST_REMOTE, TEST_EXTRA, 'cloned-demo')
    assert.equal(cloned.exists, true)
    const inited = await git.initRepo(join(TEST_EXTRA, 'fresh-init'), 'main')
    assert.equal(inited.exists, true)

    // 15. Integrated Terminal (real PTY + profile detection)
    const term = new IntegratedTerminalManager()
    const profiles = await term.listProfiles()
    const minProfiles = process.platform === 'win32' ? 2 : 1
    assert.ok(
      profiles.length >= minProfiles,
      `Expected >=${minProfiles} detected shell profiles, got ${profiles.length}`
    )
    let termOut = ''
    let lastTermDataAt = 0
    term.subscribe((ev) => {
      if (ev.kind === 'data') {
        termOut += ev.data
        lastTermDataAt = Date.now()
      }
    })
    const sess = await term.createSession(TEST_WORK, 'auto', { cols: 80, rows: 20 })
    // Wait for the interactive shell to finish startup and settle on its prompt before writing,
    // so early input does not race with zsh/ZLE tty setup on macOS.
    await new Promise<void>((res) => {
      const start = Date.now()
      const check = setInterval(() => {
        const now = Date.now()
        const settled = termOut.length > 0 && now - lastTermDataAt >= 300
        if (settled || now - start >= 5000) {
          clearInterval(check)
          res()
        }
      }, 50)
    })
    term.write(sess.sessionId, 'git --version\r')
    await new Promise<void>((res) => {
      let check: ReturnType<typeof setInterval>
      const deadline = setTimeout(() => {
        clearInterval(check)
        res()
      }, 10000)
      check = setInterval(() => {
        if (termOut.includes('git version')) {
          clearInterval(check)
          clearTimeout(deadline)
          res()
        }
      }, 100)
    })
    term.closeAll()
    assert.ok(termOut.includes('git version'), `PTY git output missing: ${JSON.stringify(termOut)}`)

    // 16. Security & Stability Negative Regression Checks (CG-01..CG-17)
    // 16a. Secret redaction
    const redacted = redactSecrets(
      'git clone https://alice:ghp_1234567890abcdefghijklmnop@github.com/org/repo.git'
    )
    assert.ok(!redacted.includes('ghp_1234567890'), `Secret leaked: ${redacted}`)
    assert.ok(redacted.includes('https://***@'), `Expected userinfo redacted: ${redacted}`)

    // 16b. Wildcard literal pathspec isolation (CG-04)
    const wildRepo = join(TEST_EXTRA, 'wild-repo')
    await git.initRepo(wildRepo, 'main')
    execFileSync('git', ['config', 'user.email', 'verify@example.com'], { cwd: wildRepo })
    execFileSync('git', ['config', 'user.name', 'Verify'], { cwd: wildRepo })
    writeFileSync(join(wildRepo, 'a[1].txt'), 'bracket\n', 'utf-8')
    writeFileSync(join(wildRepo, 'a1.txt'), 'plain\n', 'utf-8')
    await git.stageFiles(wildRepo, ['a[1].txt'])
    const wildSt = await git.getStatus(wildRepo)
    assert.ok(wildSt.staged.some((f) => f.path === 'a[1].txt'))
    assert.ok(!wildSt.staged.some((f) => f.path === 'a1.txt'), 'Literal pathspec must not stage a1.txt')
    await git.unstageFiles(wildRepo, ['a[1].txt'])
    await git.discardFiles(wildRepo, [{ path: 'a[1].txt', untracked: true }])
    assert.equal(existsSync(join(wildRepo, 'a[1].txt')), false)
    assert.equal(existsSync(join(wildRepo, 'a1.txt')), true)

    // 16c. Path escape & brother prefix protection (CG-03)
    const siblingDir = `${wildRepo}-backup`
    mkdirSync(siblingDir, { recursive: true })
    const sentinel = join(siblingDir, 'sentinel.txt')
    writeFileSync(sentinel, 'DO_NOT_DELETE\n', 'utf-8')
    await assert.rejects(
      () => git.discardFiles(wildRepo, [{ path: `../wild-repo-backup/sentinel.txt`, untracked: true }]),
      /PATH_ESCAPE/
    )
    await assert.rejects(
      () => git.discardFiles(wildRepo, [{ path: '.git/config', untracked: true }]),
      /PATH_ESCAPE/
    )
    try {
      const linkPath = join(wildRepo, 'ext-link.txt')
      symlinkSync(sentinel, linkPath)
      // Deleting the symlink itself should NOT delete the external sentinel target
      await git.discardFiles(wildRepo, [{ path: 'ext-link.txt', untracked: true }])
    } catch {
      // Symlink creation may require elevation on some Windows setups
    }
    assert.equal(readFileSync(sentinel, 'utf-8'), 'DO_NOT_DELETE\n', 'External sentinel must remain intact')

    // 16d. Same-named file must NOT be restored on checkout (CG-05)
    writeFileSync(join(wildRepo, 'topic'), 'committed\n', 'utf-8')
    await git.stageFiles(wildRepo, ['topic'])
    await git.commit(wildRepo, { subject: 'init topic file' })
    writeFileSync(join(wildRepo, 'topic'), 'local edit\n', 'utf-8')
    await assert.rejects(() => git.checkout(wildRepo, 'topic'), /BRANCH_NOT_FOUND/)
    assert.equal(readFileSync(join(wildRepo, 'topic'), 'utf-8'), 'local edit\n')

    // 16e. Partial diff contextLines, ignoreWhitespace guard, stale hash & CRLF (CG-01)
    const crlfLines = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join('\r\n') + '\r\n'
    writeFileSync(join(wildRepo, 'crlf.txt'), crlfLines, 'utf-8')
    await git.stageFiles(wildRepo, ['crlf.txt'])
    await git.commit(wildRepo, { subject: 'add crlf file' })
    const crlfEdited = crlfLines
      .replace('line-3\r\n', 'line-3-edited\r\n')
      .replace('line-13\r\n', 'line-13-edited\r\n')
    writeFileSync(join(wildRepo, 'crlf.txt'), crlfEdited, 'utf-8')
    const diffCtx10 = await git.getFileDiff(wildRepo, 'crlf.txt', { staged: false, contextLines: 10 })
    assert.equal(diffCtx10.hunks.length, 1, 'Expected 1 merged hunk at contextLines=10')
    await assert.rejects(
      () =>
        git.applyPatchAction({
          repoPath: wildRepo,
          filePath: 'crlf.txt',
          staged: false,
          action: 'stage',
          hunkIndex: 0,
          ignoreWhitespace: true
        }),
      /PATCH_IGNORE_WS/
    )
    await assert.rejects(
      () =>
        git.applyPatchAction({
          repoPath: wildRepo,
          filePath: 'crlf.txt',
          staged: false,
          action: 'stage',
          hunkIndex: 0,
          contextLines: 10,
          expectedDiffHash: 'deadbeef'
        }),
      /DIFF_STALE/
    )
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'crlf.txt',
      staged: false,
      action: 'stage',
      hunkIndex: 0,
      lineIds: [],
      contextLines: 10
    }).then(
      () => assert.fail('Empty lineIds array must be rejected'),
      () => {}
    )
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'crlf.txt',
      staged: false,
      action: 'stage',
      hunkIndex: 0,
      contextLines: 10,
      expectedDiffHash: diffCtx10.rawDiffHash
    })
    assert.equal((await git.getFileDiff(wildRepo, 'crlf.txt', { staged: true })).additions, 2)
    await git.unstageAll(wildRepo)
    await git.discardFiles(wildRepo, [{ path: 'crlf.txt', untracked: false }])

    // 16f. Rename unstage includes both old & new path (CG-08)
    writeFileSync(join(wildRepo, 'old-name.txt'), 'rename me\n', 'utf-8')
    await git.stageFiles(wildRepo, ['old-name.txt'])
    await git.commit(wildRepo, { subject: 'before rename' })
    execFileSync('git', ['mv', 'old-name.txt', 'new-name.txt'], { cwd: wildRepo })
    await git.unstageFiles(wildRepo, ['old-name.txt', 'new-name.txt'])
    const stAfterRenameUnstage = await git.getStatus(wildRepo)
    assert.equal(stAfterRenameUnstage.staged.length, 0, 'Rename unstage must clear staged state')

    // 16g. Shallow clone root undo protection (CG-06)
    const shallowDir = join(TEST_EXTRA, 'shallow-repo')
    execFileSync('git', ['clone', '--depth=1', `file://${TEST_REMOTE.replace(/\\/g, '/')}`, shallowDir])
    const shallowHead = (await git.getStatus(shallowDir)).headOid!
    await assert.rejects(
      () => git.undoCommit(shallowDir, { targetCommitHash: shallowHead, expectedHeadOid: shallowHead }),
      /SHALLOW_ROOT_UNDO/
    )

    // 16h. unstageAll blocked during merge so MERGE_HEAD is preserved (CG-09)
    const mergeRepo = join(TEST_EXTRA, 'merge-guard')
    await git.initRepo(mergeRepo, 'main')
    execFileSync('git', ['config', 'user.email', 'verify@example.com'], { cwd: mergeRepo })
    execFileSync('git', ['config', 'user.name', 'Verify'], { cwd: mergeRepo })
    writeFileSync(join(mergeRepo, 'base.txt'), 'base\n', 'utf-8')
    await git.stageFiles(mergeRepo, ['base.txt'])
    await git.commit(mergeRepo, { subject: 'base' })
    await git.createBranch(mergeRepo, 'side', 'main', true)
    writeFileSync(join(mergeRepo, 'side.txt'), 'side\n', 'utf-8')
    await git.stageFiles(mergeRepo, ['side.txt'])
    await git.commit(mergeRepo, { subject: 'side' })
    await git.checkout(mergeRepo, 'main')
    execFileSync('git', ['merge', '--no-commit', '--no-ff', 'side'], { cwd: mergeRepo })
    await assert.rejects(() => git.unstageAll(mergeRepo), /WORKFLOW_IN_PROGRESS/)
    assert.equal((await git.getStatus(mergeRepo)).isMerging, true, 'MERGE_HEAD must remain intact')
    await git.workflowControl(mergeRepo, 'merge-abort')
    const sideOid = (await git.getRefs(mergeRepo)).localBranches.find((branch) => branch.name === 'side')!.fullCommitHash!
    const mainOid = (await git.getStatus(mergeRepo)).headOid!
    execFileSync('git', ['merge', '--no-ff', '--no-edit', 'side'], { cwd: mergeRepo })
    const mergeOid = (await git.getStatus(mergeRepo)).headOid!
    // Merge commits require explicit mainline parent for cherry-pick and revert
    await assert.rejects(() => git.cherryPick(mergeRepo, mergeOid), /MERGE_COMMIT_NEEDS_MAINLINE/)
    await assert.rejects(() => git.revertCommit(mergeRepo, mergeOid), /MERGE_COMMIT_NEEDS_MAINLINE/)
    await git.revertCommit(mergeRepo, mergeOid, { mainline: 1 })
    assert.equal(existsSync(join(mergeRepo, 'side.txt')), false, 'Reverting merge with -m 1 must remove merged file')
    await git.resetToCommit(mergeRepo, mergeOid, 'hard')
    await assert.rejects(
      () => git.undoCommit(mergeRepo, { targetCommitHash: sideOid, expectedHeadOid: mergeOid }),
      /NOT_ANCESTOR/
    )
    await git.undoCommit(mergeRepo, { targetCommitHash: mergeOid, expectedHeadOid: mergeOid })
    assert.equal((await git.getStatus(mergeRepo)).headOid, mainOid)
    // Detached HEAD undo must be rejected with UNDO_DETACHED
    await git.checkout(mergeRepo, mainOid, false, true)
    await assert.rejects(
      () => git.undoCommit(mergeRepo, { targetCommitHash: mainOid, expectedHeadOid: mainOid }),
      /UNDO_DETACHED/
    )

    // 16i. PR checkout conflict guard (CG-02)
    const prRepo = join(TEST_EXTRA, 'pr-guard')
    execFileSync('git', ['clone', TEST_REMOTE, prRepo])
    execFileSync('git', ['config', 'user.email', 'verify@example.com'], { cwd: prRepo })
    execFileSync('git', ['config', 'user.name', 'Verify'], { cwd: prRepo })
    await git.createBranch(prRepo, 'pr-1', 'HEAD', true)
    writeFileSync(join(prRepo, 'local-only.txt'), 'keep me\n', 'utf-8')
    await git.stageFiles(prRepo, ['local-only.txt'])
    await git.commit(prRepo, { subject: 'local unique commit on pr-1' })
    const prRes = await git.checkoutForgePr(prRepo, 'origin', 'refs/heads/main', 'pr-1')
    assert.equal(prRes.status, 'conflict', 'Diverged local pr-1 must not be overwritten')
    assert.ok(existsSync(join(prRepo, 'local-only.txt')))

    // 16j. Reflog entries use event date (%gD)
    const reflogNow = await git.getReflog(prRepo, 5)
    assert.ok(reflogNow.length > 0)
    assert.match(reflogNow[0].date, /^\d{4}-\d{2}-\d{2}T/, `Expected ISO reflog event date, got: ${reflogNow[0].date}`)

    // 16k. Multi-hunk partial patch delta alignment + clone folder escape + short lease OID rejection
    const mhFile = join(wildRepo, 'multi-hunk.txt')
    const mhBase = Array.from({ length: 24 }, (_, i) => `row-${i + 1}`).join('\n') + '\n'
    writeFileSync(mhFile, mhBase, 'utf-8')
    await git.stageFiles(wildRepo, ['multi-hunk.txt'])
    await git.commit(wildRepo, { subject: 'base multi-hunk' })
    const mhEdited = mhBase
      .replace('row-2\n', 'row-2\nadd-a\nadd-b\n')
      .replace('row-20\n', 'row-20\nadd-c\nadd-d\n')
    writeFileSync(mhFile, mhEdited, 'utf-8')
    const mhDiff = await git.getFileDiff(wildRepo, 'multi-hunk.txt', { staged: false, contextLines: 3 })
    assert.equal(mhDiff.hunks.length, 2, 'Expected 2 hunks for multi-hunk partial test')
    const addH0 = mhDiff.hunks[0].lines.find((l) => l.type === 'add')!
    const addH1 = mhDiff.hunks[1].lines.find((l) => l.type === 'add')!
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'multi-hunk.txt',
      staged: false,
      action: 'stage',
      contextLines: 3,
      expectedDiffHash: mhDiff.rawDiffHash,
      selections: [
        { hunkIndex: 0, lineIds: [addH0.id] },
        { hunkIndex: 1, lineIds: [addH1.id] }
      ]
    })
    const mhStaged = await git.getFileDiff(wildRepo, 'multi-hunk.txt', { staged: true })
    assert.equal(mhStaged.additions, 2, 'Expected 2 staged lines across both hunks')
    await git.unstageAll(wildRepo)
    await git.discardFiles(wildRepo, [{ path: 'multi-hunk.txt', untracked: false }])

    await assert.rejects(
      () => git.cloneRepo(TEST_REMOTE, TEST_EXTRA, '../escape-clone'),
      /PATH_ESCAPE/
    )
    await git.checkout(prRepo, 'main')
    const upstreamOid = (await git.getRefs(prRepo)).remoteBranches
      .find((branch) => branch.fullName === 'refs/remotes/origin/main')!.fullCommitHash!
    const staleOid = (await git.getCommitDetail(prRepo, upstreamOid)).parents[0]
    const lease = { localRef: 'refs/heads/main', remote: 'origin', remoteRef: 'refs/heads/main' }
    await assert.rejects(
      () => git.push(prRepo, { forceWithLease: true, lease: { ...lease, expectedOid: 'abc1234' } }),
      /reviewed remote commit/
    )
    writeFileSync(join(prRepo, 'verify-force-push.txt'), 'lease verification\n', 'utf-8')
    await git.stageFiles(prRepo, ['verify-force-push.txt'])
    await git.commit(prRepo, { subject: 'verify force push lease' })
    const localOnlyOid = (await git.getStatus(prRepo)).headOid!
    assert.equal(await git.isCommitInUpstream(prRepo, localOnlyOid), false)
    assert.equal(await git.isCommitInUpstream(prRepo, upstreamOid), true)
    await assert.rejects(
      () => git.push(prRepo, { forceWithLease: true, lease: { ...lease, expectedOid: staleOid } }),
      /stale info/
    )
    await git.push(prRepo, { forceWithLease: true, lease: { ...lease, expectedOid: upstreamOid } })

    // Deleted files use a creation patch in reverse and a deletion patch for full staging.
    renameSync(mhFile, join(TEST_EXTRA, 'deleted-multi-hunk.txt'))
    const deletion = await git.getFileDiff(wildRepo, 'multi-hunk.txt', { staged: false })
    // Full hunk discard of an unstaged deleted file (Issue #1)
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'multi-hunk.txt',
      staged: false,
      action: 'discard',
      hunkIndex: 0,
      expectedDiffHash: deletion.rawDiffHash
    })
    assert.equal(readFileSync(mhFile, 'utf-8').replace(/\r\n/g, '\n'), mhBase)
    assert.equal((await git.getStatus(wildRepo)).staged.length, 0)

    // Single-line discard of an unstaged deleted file
    rmSync(mhFile, { force: true })
    const deletion2 = await git.getFileDiff(wildRepo, 'multi-hunk.txt', { staged: false })
    const firstDeletedLine = deletion2.hunks[0].lines[0].id
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'multi-hunk.txt',
      staged: false,
      action: 'discard',
      hunkIndex: 0,
      lineIds: [firstDeletedLine],
      expectedDiffHash: deletion2.rawDiffHash
    })
    assert.equal(readFileSync(mhFile, 'utf-8').replace(/\r\n/g, '\n'), 'row-1\n')
    assert.equal((await git.getStatus(wildRepo)).staged.length, 0)
    renameSync(mhFile, join(TEST_EXTRA, 'partially-restored.txt'))
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'multi-hunk.txt',
      staged: false,
      action: 'stage',
      hunkIndex: 0
    })
    assert.ok((await git.getStatus(wildRepo)).staged.some((file) =>
      file.path === 'multi-hunk.txt' && file.status === 'deleted'
    ))
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: 'multi-hunk.txt',
      staged: true,
      action: 'unstage',
      hunkIndex: 0
    })
    assert.equal(existsSync(mhFile), false)
    assert.equal((await git.getStatus(wildRepo)).staged.length, 0)
    await git.discardFiles(wildRepo, [{ path: 'multi-hunk.txt', untracked: false }])

    // Partial & full unstage of a staged new file
    const addedPath = 'unstage-new.txt'
    const addedFile = join(wildRepo, addedPath)
    const addedContent = 'line-one\nline-two\n'
    writeFileSync(addedFile, addedContent, 'utf-8')
    await git.stageFiles(wildRepo, [addedPath])
    const addedDiff = await git.getFileDiff(wildRepo, addedPath, { staged: true })
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: addedPath,
      staged: true,
      action: 'unstage',
      hunkIndex: 0,
      lineIds: [addedDiff.hunks[0].lines[0].id],
      expectedDiffHash: addedDiff.rawDiffHash
    })
    const addedPartialDiff = await git.getFileDiff(wildRepo, addedPath, { staged: true })
    assert.equal(addedPartialDiff.additions, 1, 'Partial unstage of new file should leave remaining staged line')
    await git.applyPatchAction({
      repoPath: wildRepo,
      filePath: addedPath,
      staged: true,
      action: 'unstage',
      hunkIndex: 0
    })
    const addedAfterUnstage = await git.getStatus(wildRepo)
    assert.equal(addedAfterUnstage.staged.length, 0)
    assert.ok(addedAfterUnstage.untracked.some((file) => file.path === addedPath))
    assert.equal(readFileSync(addedFile, 'utf-8'), addedContent)
    await git.discardFiles(wildRepo, [{ path: addedPath, untracked: true }])

    // 16l. Rename numstat (-z) in commit detail and stash detail
    const renameSrc = 'rename-numstat-old.txt'
    const renameDst = 'rename-numstat-new.txt'
    const renameBase = 'alpha\nbeta\ngamma\ndelta\nunchanged context for rename detection\n'
    const renameEdited = renameBase.replace('beta\n', 'beta-edited\n') + 'epsilon\n'
    writeFileSync(join(wildRepo, renameSrc), renameBase, 'utf-8')
    await git.stageFiles(wildRepo, [renameSrc])
    await git.commit(wildRepo, { subject: 'add file for rename numstat' })
    execFileSync('git', ['mv', renameSrc, renameDst], { cwd: wildRepo })
    writeFileSync(join(wildRepo, renameDst), renameEdited, 'utf-8')
    await git.stageFiles(wildRepo, [renameDst])
    await git.commit(wildRepo, { subject: 'rename with edits' })
    const renameHead = (await git.getStatus(wildRepo)).headOid!
    const renameCommitDetail = await git.getCommitDetail(wildRepo, renameHead)
    const renamedCommitEntry = renameCommitDetail.files.find((f) => f.path === renameDst)
    assert.ok(renamedCommitEntry, 'Expected renamed file in commit detail')
    assert.equal(renamedCommitEntry.status, 'renamed')
    assert.equal(renamedCommitEntry.oldPath, renameSrc)
    assert.ok(renamedCommitEntry.additions >= 2 && renamedCommitEntry.deletions >= 1)

    const renameStashDst = 'rename-numstat-stash.txt'
    execFileSync('git', ['mv', renameDst, renameStashDst], { cwd: wildRepo })
    writeFileSync(join(wildRepo, renameStashDst), renameEdited + 'zeta\n', 'utf-8')
    await git.stageFiles(wildRepo, [renameStashDst])
    await git.stashPush(wildRepo, { message: 'stash renamed with edit' })
    const renameStashDetail = await git.getStashDetail(wildRepo, 'stash@{0}')
    const renamedStashEntry = renameStashDetail.files.find((f) => f.path === renameStashDst)
    assert.ok(renamedStashEntry, 'Expected renamed file in stash detail')
    assert.equal(renamedStashEntry.status, 'renamed')
    assert.equal(renamedStashEntry.oldPath, renameDst)
    assert.ok(renamedStashEntry.additions >= 1)
    await git.stashDrop(wildRepo, 'stash@{0}')

    // 16m. Same-named branch and tag disambiguation (detached tag checkout & full-ref merge)
    const tagTargetOid = (await git.getStatus(wildRepo)).headOid!
    await git.createTag(wildRepo, 'dup-ref', tagTargetOid, 'tag pointing to older commit')
    await git.createBranch(wildRepo, 'dup-ref', tagTargetOid, true)
    writeFileSync(join(wildRepo, 'dup-branch-only.txt'), 'branch commit\n', 'utf-8')
    await git.stageFiles(wildRepo, ['dup-branch-only.txt'])
    await git.commit(wildRepo, { subject: 'advance dup-ref branch' })
    const dupBranchOid = (await git.getStatus(wildRepo)).headOid!
    assert.notEqual(dupBranchOid, tagTargetOid)
    await git.checkout(wildRepo, 'main')
    const dupTag = (await git.getRefs(wildRepo)).tags.find((t) => t.name === 'dup-ref')!
    assert.equal(dupTag.targetHash, tagTargetOid)
    await git.checkout(wildRepo, dupTag.targetHash, false, true)
    const detachedStatus = await git.getStatus(wildRepo)
    assert.equal(detachedStatus.detached, true, 'Tag checkout must enter detached HEAD')
    assert.equal(detachedStatus.headOid, tagTargetOid)
    await git.checkout(wildRepo, 'main')
    await git.merge(wildRepo, 'refs/heads/dup-ref')
    assert.equal((await git.getStatus(wildRepo)).headOid, dupBranchOid, 'Full ref merge must target branch, not tag')

    // 16n. Batch discard validates untracked state before restoring tracked files
    writeFileSync(join(wildRepo, 'dup-branch-only.txt'), 'keep tracked edit on precheck fail\n', 'utf-8')
    writeFileSync(join(wildRepo, 'became-staged.txt'), 'staged before discard\n', 'utf-8')
    await git.stageFiles(wildRepo, ['became-staged.txt'])
    await assert.rejects(
      () =>
        git.discardFiles(wildRepo, [
          { path: 'dup-branch-only.txt', untracked: false },
          { path: 'became-staged.txt', untracked: true }
        ]),
      /UNTRACKED_STATE_CHANGED/
    )
    assert.equal(
      readFileSync(join(wildRepo, 'dup-branch-only.txt'), 'utf-8'),
      'keep tracked edit on precheck fail\n',
      'Tracked file must remain untouched when untracked precheck fails'
    )
    await git.unstageFiles(wildRepo, ['became-staged.txt'])
    await git.discardFiles(wildRepo, [
      { path: 'dup-branch-only.txt', untracked: false },
      { path: 'became-staged.txt', untracked: true }
    ])

    // 16o. RepoWatcher resolves linked worktree metadata via git rev-parse --git-path
    const wtWatchPath = join(TEST_EXTRA, 'wt-watch')
    await git.addWorktree(wildRepo, wtWatchPath, 'verify/wt-watch', true)
    const watcher = new RepoWatcher(git.executor)
    const seenScopes = new Set<string>()
    const unsubscribe = watcher.subscribe((event) => {
      if (resolve(event.repoPath) === resolve(wtWatchPath)) {
        for (const scope of event.scopes) seenScopes.add(scope)
      }
    })
    try {
      await watcher.watch(wtWatchPath)
      // Wait for REBUILD_DELAY_MS (400ms) + async git rev-parse + chokidar startup
      await new Promise((r) => setTimeout(r, 1000))

      const waitForScope = async (scope: string, timeoutMs = 4000): Promise<boolean> => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          if (seenScopes.has(scope)) return true
          await new Promise((r) => setTimeout(r, 100))
        }
        return seenScopes.has(scope)
      }

      writeFileSync(join(wtWatchPath, 'watch-probe.txt'), 'trigger worktree change\n', 'utf-8')
      assert.equal(await waitForScope('status'), true, 'RepoWatcher must emit status for linked worktree file change')

      // Clear and stage to verify linked worktree `.git` index metadata path triggers `status`
      await new Promise((r) => setTimeout(r, 450))
      seenScopes.clear()
      await git.stageFiles(wtWatchPath, ['watch-probe.txt'])
      assert.equal(await waitForScope('status'), true, 'RepoWatcher must emit status for linked worktree index change')

      await new Promise((r) => setTimeout(r, 450))
      seenScopes.clear()
      await git.stashPush(wtWatchPath, { message: 'trigger shared stash ref/log', includeUntracked: true })
      assert.equal(await waitForScope('stashes'), true, 'RepoWatcher must emit stashes for linked worktree stash change')
      await git.stashDrop(wtWatchPath, 'stash@{0}')
    } finally {
      unsubscribe()
      await watcher.close()
      await git.removeWorktree(wildRepo, wtWatchPath, true)
    }

    // 17. Three-way merge conflict lab (content 3-way, add/add, modify-delete, binary, save & stage)
    const mergeStatus0 = await git.getStatus(TEST_MERGE)
    assert.equal(mergeStatus0.isMerging, true, 'merge-lab must start in active merge state')
    const conflictPaths = mergeStatus0.conflicted.map((f) => f.path)
    assert.ok(conflictPaths.includes('src/scheduler.ts'), 'Expected 3-way content conflict on src/scheduler.ts')
    assert.ok(conflictPaths.includes('docs/发布清单.md'), 'Expected add/add conflict on docs/发布清单.md')
    assert.ok(conflictPaths.includes('src/legacy-adapter.ts'), 'Expected modify/delete conflict on src/legacy-adapter.ts')
    assert.ok(conflictPaths.includes('assets/banner.png'), 'Expected binary conflict on assets/banner.png')

    const schedulerRawDiff = await git.getFileDiff(TEST_MERGE, 'src/scheduler.ts', { staged: false })
    assert.equal(schedulerRawDiff.status, 'unmerged', 'Unmerged raw diff must report unmerged status')
    assert.ok(schedulerRawDiff.hunks.length >= 1, 'Unmerged raw diff must parse conflict hunks')

    const schedulerCtx = await git.getConflictContext(TEST_MERGE, 'src/scheduler.ts')
    assert.equal(schedulerCtx.kind, 'content')
    assert.equal(schedulerCtx.hasBase, true)
    assert.equal(schedulerCtx.hasOurs, true)
    assert.equal(schedulerCtx.hasTheirs, true)
    assert.equal(schedulerCtx.oursLabel, 'main')
    assert.equal(schedulerCtx.theirsLabel, 'feature/three-way-incoming')
    assert.ok(schedulerCtx.workingMtimeMs !== null)

    const schedulerModel = buildThreeWayMergeModel({
      baseContent: schedulerCtx.baseContent,
      oursContent: schedulerCtx.oursContent ?? '',
      theirsContent: schedulerCtx.theirsContent ?? '',
      workingContent: schedulerCtx.workingContent,
      oursLabel: schedulerCtx.oursLabel,
      theirsLabel: schedulerCtx.theirsLabel
    })
    assert.equal(schedulerModel.conflicts.length, 3, `Expected 3 conflict blocks, got ${schedulerModel.conflicts.length}`)
    assert.ok(schedulerModel.regions.some((r) => r.kind === 'ours-only'), 'Expected auto-merged ours-only region')
    assert.ok(schedulerModel.regions.some((r) => r.kind === 'theirs-only'), 'Expected auto-merged theirs-only region')
    assert.equal(countRemainingConflictMarkers(schedulerModel.initialDocText), 3)
    assert.ok(schedulerModel.initialTracked.every((t) => t.from >= 0 && t.choice === 'unresolved'))
    assert.equal(schedulerModel.conflicts[2].oursLines.length, 0, 'Conflict #3 should be deleted on ours')

    const addAddCtx = await git.getConflictContext(TEST_MERGE, 'docs/发布清单.md')
    assert.equal(addAddCtx.kind, 'content')
    assert.equal(addAddCtx.hasBase, false)
    assert.equal(addAddCtx.hasOurs, true)
    assert.equal(addAddCtx.hasTheirs, true)
    const addAddModel = buildThreeWayMergeModel({
      baseContent: addAddCtx.baseContent,
      oursContent: addAddCtx.oursContent ?? '',
      theirsContent: addAddCtx.theirsContent ?? '',
      workingContent: addAddCtx.workingContent,
      oursLabel: addAddCtx.oursLabel,
      theirsLabel: addAddCtx.theirsLabel
    })
    assert.equal(addAddModel.conflicts.length, 1, 'Expected 1 add/add conflict block')

    const modDelCtx = await git.getConflictContext(TEST_MERGE, 'src/legacy-adapter.ts')
    assert.equal(modDelCtx.kind, 'modify-delete')
    assert.equal(modDelCtx.hasOurs, true)
    assert.equal(modDelCtx.hasTheirs, false)

    const binaryCtx = await git.getConflictContext(TEST_MERGE, 'assets/banner.png')
    assert.equal(binaryCtx.kind, 'binary')

    // Verify saveConflictResolution (draft save, stale mtime guard, then stage)
    const resolvedSchedulerLines = schedulerModel.regions.flatMap((region) => {
      if (region.kind === 'conflict') {
        const choice = region.conflictIndex === 0 ? 'ours' : region.conflictIndex === 1 ? 'both-ours-first' : 'theirs'
        return resolveLinesForChoice(region, choice, schedulerCtx.oursLabel, schedulerCtx.theirsLabel)
      }
      return region.kind === 'theirs-only' ? region.theirsLines : region.oursLines
    })
    const resolvedSchedulerText = `${resolvedSchedulerLines.join('\n')}\n`
    assert.equal(countRemainingConflictMarkers(resolvedSchedulerText), 0)

    const draftSave = await git.saveConflictResolution(TEST_MERGE, 'src/scheduler.ts', {
      content: resolvedSchedulerText,
      expectedMtimeMs: schedulerCtx.workingMtimeMs,
      stage: false
    })
    assert.equal(draftSave.staged, false)
    assert.equal(readFileSync(join(TEST_MERGE, 'src/scheduler.ts'), 'utf-8'), resolvedSchedulerText)
    assert.ok(
      (await git.getStatus(TEST_MERGE)).conflicted.some((f) => f.path === 'src/scheduler.ts'),
      'Draft save without stage=true must keep file in conflicted list'
    )

    await assert.rejects(
      () =>
        git.saveConflictResolution(TEST_MERGE, 'src/scheduler.ts', {
          content: resolvedSchedulerText,
          expectedMtimeMs: draftSave.mtimeMs - 5000,
          stage: true
        }),
      /FS_EXTERNAL_CONFLICT/
    )

    const stagedSave = await git.saveConflictResolution(TEST_MERGE, 'src/scheduler.ts', {
      content: resolvedSchedulerText,
      expectedMtimeMs: draftSave.mtimeMs,
      stage: true
    })
    assert.equal(stagedSave.staged, true)
    assert.ok(!(await git.getStatus(TEST_MERGE)).conflicted.some((f) => f.path === 'src/scheduler.ts'))

    // Resolve remaining 3 conflicts and complete merge
    await git.saveConflictResolution(TEST_MERGE, 'docs/发布清单.md', {
      content: '# 发布清单\n\n- 检查版本号与变更日志\n- 验证三方合并冲突视图交互\n- 验证 Windows 打包产物与签名\n',
      expectedMtimeMs: addAddCtx.workingMtimeMs,
      stage: true
    })
    await git.resolveConflict(TEST_MERGE, 'src/legacy-adapter.ts', 'ours')
    await git.resolveConflict(TEST_MERGE, 'assets/banner.png', 'theirs')
    assert.equal((await git.getStatus(TEST_MERGE)).conflicted.length, 0)
    await git.workflowControl(TEST_MERGE, 'merge-continue')
    assert.equal((await git.getStatus(TEST_MERGE)).isMerging, false, 'merge-continue must finish merge cleanly')

    console.log('ALL GIT ENGINE VERIFICATION CHECKS PASSED!')
  } finally {
    await new Promise((r) => setTimeout(r, 250))
    rmSync(TEST_WORK, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_MERGE, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_REMOTE, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_EXTRA, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_TRASH, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
  }
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err)
  process.exit(1)
})
