import assert from 'node:assert/strict'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GitService } from '../src/main/git/service'
import { IntegratedTerminalManager } from '../src/main/terminal/manager'

const SANDBOX_ROOT = resolve(process.cwd(), '.sandbox')
const SOURCE_DEMO = join(SANDBOX_ROOT, 'demo-app')
const SOURCE_DOCS = join(SANDBOX_ROOT, 'docs-kit')
const SOURCE_REMOTE = join(SANDBOX_ROOT, 'remote-demo.git')
const TEST_WORK = join(SANDBOX_ROOT, '_verify-copy')
const TEST_REMOTE = join(SANDBOX_ROOT, '_verify-remote.git')
const TEST_EXTRA = join(SANDBOX_ROOT, '_verify-extra')

async function run(): Promise<void> {
  assert.ok(existsSync(SOURCE_DEMO), 'Sandbox demo-app missing; run pnpm sandbox:create first')

  // Copy demo-app and remote-demo.git so verification never mutates user sandboxes
  rmSync(TEST_WORK, { recursive: true, force: true })
  rmSync(TEST_REMOTE, { recursive: true, force: true })
  rmSync(TEST_EXTRA, { recursive: true, force: true })
  cpSync(SOURCE_DEMO, TEST_WORK, { recursive: true })
  cpSync(SOURCE_REMOTE, TEST_REMOTE, { recursive: true })

  const git = new GitService()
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
    const profiles = term.listProfiles()
    const minProfiles = process.platform === 'win32' ? 2 : 1
    assert.ok(
      profiles.length >= minProfiles,
      `Expected >=${minProfiles} detected shell profiles, got ${profiles.length}`
    )
    let termOut = ''
    term.subscribe((ev) => {
      if (ev.kind === 'data') termOut += ev.data
    })
    const sess = term.createSession(TEST_WORK, 'auto', { cols: 80, rows: 20 })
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

    console.log('ALL GIT ENGINE VERIFICATION CHECKS PASSED!')
  } finally {
    await new Promise((r) => setTimeout(r, 250))
    rmSync(TEST_WORK, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_REMOTE, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
    rmSync(TEST_EXTRA, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
  }
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err)
  process.exit(1)
})
