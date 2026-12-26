import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { GitService } from '../src/main/git/service'
import { redactSecrets } from '../src/main/git/executor'
import { IntegratedTerminalManager } from '../src/main/terminal/manager'

const SANDBOX_ROOT = resolve(process.cwd(), '.sandbox')
const SOURCE_DEMO = join(SANDBOX_ROOT, 'demo-app')
const SOURCE_DOCS = join(SANDBOX_ROOT, 'docs-kit')
const SOURCE_REMOTE = join(SANDBOX_ROOT, 'remote-demo.git')
const TEST_WORK = join(SANDBOX_ROOT, '_verify-copy')
const TEST_REMOTE = join(SANDBOX_ROOT, '_verify-remote.git')
const TEST_EXTRA = join(SANDBOX_ROOT, '_verify-extra')
const TEST_TRASH = join(SANDBOX_ROOT, '_verify-trash')

async function run(): Promise<void> {
  assert.ok(existsSync(SOURCE_DEMO), 'Sandbox demo-app missing; run pnpm sandbox:create first')

  // Copy demo-app and remote-demo.git so verification never mutates user sandboxes
  rmSync(TEST_WORK, { recursive: true, force: true })
  rmSync(TEST_REMOTE, { recursive: true, force: true })
  rmSync(TEST_EXTRA, { recursive: true, force: true })
  rmSync(TEST_TRASH, { recursive: true, force: true })
  mkdirSync(TEST_TRASH, { recursive: true })
  cpSync(SOURCE_DEMO, TEST_WORK, { recursive: true })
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
    await git.addToGitignore(TEST_WORK, '*.local-log')
    await git.addToGitignore(TEST_WORK, '*.local-log') // idempotent
    const gi = readFileSync(join(TEST_WORK, '.gitignore'), 'utf-8')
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

    // 13. Worktree add / list / remove
    const wtPath = join(TEST_EXTRA, 'wt-branch')
    await git.addWorktree(TEST_WORK, wtPath, 'verify/wt-branch', true)
    const refsWithWt = await git.getRefs(TEST_WORK)
    assert.ok(refsWithWt.worktrees.length >= 2)
    await git.removeWorktree(TEST_WORK, wtPath, true)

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
    term.subscribe((ev) => {
      if (ev.kind === 'data') termOut += ev.data
    })
    const sess = await term.createSession(TEST_WORK, 'auto', { cols: 80, rows: 20 })
    term.write(sess.sessionId, 'git --version\r')
    await new Promise<void>((res) => {
      const check = setInterval(() => {
        if (termOut.includes('git version')) {
          clearInterval(check)
          res()
        }
      }, 100)
      setTimeout(() => {
        clearInterval(check)
        res()
      }, 4000)
    })
    term.closeAll()
    assert.ok(termOut.includes('git version'), `ConPTY git output missing: ${termOut}`)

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
    await assert.rejects(
      () => git.push(prRepo, { forceWithLease: true, expectedRemoteOid: 'abc1234' }),
      /INVALID_REF_NAME/
    )

    console.log('ALL GIT ENGINE VERIFICATION CHECKS PASSED!')
  } finally {
    await new Promise((r) => setTimeout(r, 250))
    rmSync(TEST_WORK, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_REMOTE, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_EXTRA, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_TRASH, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
  }
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err)
  process.exit(1)
})
