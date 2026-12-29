import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SANDBOX_ROOT = resolve(process.cwd(), '.sandbox')
const REMOTE_DEMO = join(SANDBOX_ROOT, 'remote-demo.git')
const DEMO_APP = join(SANDBOX_ROOT, 'demo-app')
const DEMO_WORKTREE = join(SANDBOX_ROOT, 'demo-worktree')
const DEMO_WORKTREE_STALE = join(SANDBOX_ROOT, 'demo-worktree-stale')
const DOCS_KIT = join(SANDBOX_ROOT, 'docs-kit')
const MERGE_LAB = join(SANDBOX_ROOT, 'merge-lab')

function git(cwd: string, args: string[], envExtra?: Record<string, string>): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: '林澈',
      GIT_AUTHOR_EMAIL: 'linche@example.com',
      GIT_COMMITTER_NAME: '林澈',
      GIT_COMMITTER_EMAIL: 'linche@example.com',
      ...envExtra
    }
  }).trim()
}

function gitAllowConflict(cwd: string, args: string[], envExtra?: Record<string, string>): void {
  try {
    git(cwd, args, envExtra)
  } catch (err) {
    const status = (err as { status?: number })?.status
    if (status !== 1) throw err
  }
}

function write(base: string, rel: string, content: string | Buffer): void {
  const full = join(base, rel)
  const dir = full.slice(0, Math.max(full.lastIndexOf('\\'), full.lastIndexOf('/')))
  mkdirSync(dir, { recursive: true })
  writeFileSync(full, content)
}

// Tiny valid 1x1 PNG buffers (blue vs green) for testing image diff preview
const BLUE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAGUlEQVR4nGNk+M/wnwEPYBwVoAuw4VEEAAD4zQIG9o8c6gAAAABJRU5ErkJggg==',
  'base64'
)
const GREEN_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAGUlEQVR4nGNg+M/wnwEPYBwVoAuw4VEEAAAB+QIG0Q9x6QAAAABJRU5ErkJggg==',
  'base64'
)

function createSandbox(): void {
  rmSync(SANDBOX_ROOT, { recursive: true, force: true })
  mkdirSync(SANDBOX_ROOT, { recursive: true })

  // 1. Bare remote repository
  mkdirSync(REMOTE_DEMO, { recursive: true })
  git(REMOTE_DEMO, ['init', '--bare', '-b', 'main'])

  // 2. Main demo repository
  mkdirSync(DEMO_APP, { recursive: true })
  git(DEMO_APP, ['init', '-b', 'main'])
  git(DEMO_APP, ['config', 'user.name', '林澈'])
  git(DEMO_APP, ['config', 'user.email', 'linche@example.com'])
  git(DEMO_APP, ['config', 'core.quotepath', 'false'])
  git(DEMO_APP, ['remote', 'add', 'origin', REMOTE_DEMO])

  // Commit 1: Initial scaffold
  write(
    DEMO_APP,
    'README.md',
    '# Demo App 沙盒项目\n\n这是一个专门用于验收 Git Desktop 客户端功能的本地沙盒仓库。\n'
  )
  write(
    DEMO_APP,
    'src/engine.ts',
    [
      'export interface EngineConfig {',
      '  maxConcurrency: number',
      '  timeoutMs: number',
      '  enableCache: boolean',
      '}',
      '',
      'export const defaultConfig: EngineConfig = {',
      '  maxConcurrency: 4,',
      '  timeoutMs: 15000,',
      '  enableCache: true',
      '}',
      '',
      'export function formatDuration(ms: number): string {',
      '  if (ms < 1000) return `${ms}ms`',
      '  return `${(ms / 1000).toFixed(2)}s`',
      '}',
      '',
      'export function normalizePath(input: string): string {',
      '  return input.replace(/\\\\/g, "/")',
      '}',
      '',
      'export class TaskRunner {',
      '  private queue: Array<() => Promise<void>> = []',
      '  private running = false',
      '',
      '  enqueue(task: () => Promise<void>): void {',
      '    this.queue.push(task)',
      '    void this.flush()',
      '  }',
      '',
      '  private async flush(): Promise<void> {',
      '    if (this.running) return',
      '    this.running = true',
      '    while (this.queue.length > 0) {',
      '      const job = this.queue.shift()',
      '      if (job) await job()',
      '    }',
      '    this.running = false',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  write(
    DEMO_APP,
    'docs/使用指南.md',
    '# 使用指南\n\n- 支持中文路径和中文提交信息\n- 支持分块与单行精准暂存\n'
  )
  write(
    DEMO_APP,
    'docs/legacy-notes.md',
    [
      '# 历史迁移记录',
      '',
      '- 第一行保留说明',
      '- 第二行兼容性备注',
      '- 第三行待归档条目',
      '- 第四行旧版本链接',
      ''
    ].join('\n')
  )
  write(
    DEMO_APP,
    'src/old-utils.ts',
    [
      'export function clamp(value: number, min: number, max: number): number {',
      '  return Math.min(max, Math.max(min, value))',
      '}',
      '',
      'export function isBlank(input: string): boolean {',
      '  return input.trim().length === 0',
      '}',
      ''
    ].join('\n')
  )
  write(DEMO_APP, 'assets/logo.png', BLUE_PNG)

  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'chore: 初始化沙盒项目结构与中文文档'],
    { GIT_AUTHOR_DATE: '2026-12-18T10:00:00+08:00', GIT_COMMITTER_DATE: '2026-12-18T10:00:00+08:00' }
  )
  git(DEMO_APP, ['tag', '-a', 'v0.1.0', '-m', '首个里程碑测试标签'])
  // Same-named branch `release` points to the initial commit, while tag `release` points to the merge commit below.
  git(DEMO_APP, ['branch', 'release'])

  // Feature branch 1: feature/diff-engine (will be merged into main)
  git(DEMO_APP, ['checkout', '-b', 'feature/diff-engine'])
  write(
    DEMO_APP,
    'src/diff-parser.ts',
    [
      'export interface HunkHeader {',
      '  oldStart: number',
      '  oldCount: number',
      '  newStart: number',
      '  newCount: number',
      '}',
      '',
      'export function parseHunkHeader(line: string): HunkHeader | null {',
      '  const match = line.match(/^@@ -(\\d+)(?:,(\\d+))? \\+(\\d+)(?:,(\\d+))? @@/)',
      '  if (!match) return null',
      '  return {',
      '    oldStart: Number(match[1]),',
      '    oldCount: match[2] ? Number(match[2]) : 1,',
      '    newStart: Number(match[3]),',
      '    newCount: match[4] ? Number(match[4]) : 1',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'feat(diff): 新增 Unified Diff 块头解析器'],
    {
      GIT_AUTHOR_NAME: '陈曦',
      GIT_AUTHOR_EMAIL: 'chenxi@example.com',
      GIT_AUTHOR_DATE: '2026-12-19T14:20:00+08:00',
      GIT_COMMITTER_DATE: '2026-12-19T14:20:00+08:00'
    }
  )

  write(
    DEMO_APP,
    'src/模块配置.ts',
    'export const MODULE_NAMES = {\n  diff: "差异对比引擎",\n  graph: "提交历史图谱"\n}\n'
  )
  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'feat(config): 添加中文文件名模块配置'],
    {
      GIT_AUTHOR_NAME: '陈曦',
      GIT_AUTHOR_EMAIL: 'chenxi@example.com',
      GIT_AUTHOR_DATE: '2026-12-20T09:45:00+08:00',
      GIT_COMMITTER_DATE: '2026-12-20T09:45:00+08:00'
    }
  )

  // Back to main, add parallel commit, then merge --no-ff to produce classic DAG diamond
  git(DEMO_APP, ['checkout', 'main'])
  write(
    DEMO_APP,
    'src/theme.ts',
    [
      'export type ThemeMode = "dark" | "light"',
      '',
      'export const palette = {',
      '  dark: {',
      '    bg: "#0c0d10",',
      '    fg: "#eceef2",',
      '    accent: "#6c7bf0"',
      '  },',
      '  light: {',
      '    bg: "#ffffff",',
      '    fg: "#111827",',
      '    accent: "#4f46e5"',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'feat(ui): 定义深浅双主题基础色板'],
    { GIT_AUTHOR_DATE: '2026-12-20T16:10:00+08:00', GIT_COMMITTER_DATE: '2026-12-20T16:10:00+08:00' }
  )

  git(
    DEMO_APP,
    ['merge', '--no-ff', 'feature/diff-engine', '-m', 'merge: 合并 feature/diff-engine 到 main'],
    { GIT_AUTHOR_DATE: '2026-12-21T11:30:00+08:00', GIT_COMMITTER_DATE: '2026-12-21T11:30:00+08:00' }
  )
  git(DEMO_APP, ['tag', 'v0.2.0-beta'])
  git(DEMO_APP, ['tag', '-a', 'release', '-m', '与本地分支 release 同名但指向不同提交的测试标签'])

  // Branch prepared for one-click merge/rebase conflict + modify/delete conflict testing
  git(DEMO_APP, ['checkout', '-b', 'conflict/modify-delete'])
  write(
    DEMO_APP,
    'README.md',
    '# Demo App 沙盒项目（冲突分支版本）\n\n合并或变基此分支将同时触发内容冲突与修改/删除冲突。\n'
  )
  git(DEMO_APP, ['rm', 'src/模块配置.ts'])
  git(DEMO_APP, ['add', 'README.md'])
  git(
    DEMO_APP,
    ['commit', '-m', 'refactor: 移除旧模块配置并调整 README（冲突测试分支）'],
    { GIT_AUTHOR_DATE: '2026-12-21T14:00:00+08:00', GIT_COMMITTER_DATE: '2026-12-21T14:00:00+08:00' }
  )

  // Back to main: rename with edits (for numstat verification) + touch README & 模块配置 for modify/delete conflict
  git(DEMO_APP, ['checkout', 'main'])
  git(DEMO_APP, ['mv', 'src/old-utils.ts', 'src/utils.ts'])
  write(
    DEMO_APP,
    'src/utils.ts',
    [
      'export function clamp(value: number, min: number, max: number): number {',
      '  if (Number.isNaN(value)) return min',
      '  return Math.min(max, Math.max(min, value))',
      '}',
      '',
      'export function isBlank(input: string): boolean {',
      '  return input.trim().length === 0',
      '}',
      '',
      'export function shortHash(hash: string): string {',
      '  return hash.slice(0, 7)',
      '}',
      ''
    ].join('\n')
  )
  write(
    DEMO_APP,
    'README.md',
    '# Demo App 沙盒项目（主干版本）\n\n这是一个专门用于验收 ClearGit 客户端功能的本地沙盒仓库。\n'
  )
  write(
    DEMO_APP,
    'src/模块配置.ts',
    'export const MODULE_NAMES = {\n  diff: "差异对比引擎",\n  graph: "提交历史图谱",\n  worktree: "工作树管理"\n}\n'
  )
  git(DEMO_APP, ['add', '-A'])
  git(
    DEMO_APP,
    ['commit', '-m', 'refactor(utils): 重命名工具模块并更新主干配置'],
    { GIT_AUTHOR_DATE: '2026-12-21T16:30:00+08:00', GIT_COMMITTER_DATE: '2026-12-21T16:30:00+08:00' }
  )

  // Push main & feature/diff-engine to origin so tracking works
  git(DEMO_APP, ['push', '-u', 'origin', 'main', '--tags'])
  git(DEMO_APP, ['push', 'origin', 'feature/diff-engine'])

  // Create unmerged branch feature/dark-theme
  git(DEMO_APP, ['checkout', '-b', 'feature/dark-theme'])
  write(
    DEMO_APP,
    'src/theme.ts',
    [
      'export type ThemeMode = "dark" | "light"',
      '',
      'export const palette = {',
      '  dark: {',
      '    bg: "#0b0c0f",',
      '    surface: "#151820",',
      '    fg: "#eceef2",',
      '    accent: "#6c7bf0"',
      '  },',
      '  light: {',
      '    bg: "#ffffff",',
      '    surface: "#f8f9fb",',
      '    fg: "#111827",',
      '    accent: "#4f46e5"',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'style(theme): 细化深色模式层级背景与 surface 色值'],
    {
      GIT_AUTHOR_NAME: '苏念',
      GIT_AUTHOR_EMAIL: 'sunian@example.com',
      GIT_AUTHOR_DATE: '2026-12-22T18:00:00+08:00',
      GIT_COMMITTER_DATE: '2026-12-22T18:00:00+08:00'
    }
  )
  git(DEMO_APP, ['push', '-u', 'origin', 'feature/dark-theme'])

  // Create another unmerged branch hotfix/chinese-path
  git(DEMO_APP, ['checkout', 'main'])
  git(DEMO_APP, ['checkout', '-b', 'hotfix/chinese-path'])
  write(
    DEMO_APP,
    'docs/使用指南.md',
    '# 使用指南\n\n- 支持中文路径和中文提交信息\n- 支持分块与单行精准暂存\n- 已修复 Windows 下中文文件名八进制转义问题\n'
  )
  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'fix(git): 关闭 core.quotepath 确保中文文件名正常显示'],
    { GIT_AUTHOR_DATE: '2026-12-23T15:20:00+08:00', GIT_COMMITTER_DATE: '2026-12-23T15:20:00+08:00' }
  )

  // Return to main and add 1 local ahead commit (so main shows ↑1)
  git(DEMO_APP, ['checkout', 'main'])
  write(
    DEMO_APP,
    'src/logger.ts',
    [
      'export interface LogEntry {',
      '  id: string',
      '  command: string',
      '  durationMs: number',
      '  ok: boolean',
      '}',
      '',
      'export function formatLogLine(entry: LogEntry): string {',
      '  const flag = entry.ok ? "OK" : "ERR"',
      '  return `[${flag}] (${entry.durationMs}ms) ${entry.command}`',
      '}',
      ''
    ].join('\n')
  )
  git(DEMO_APP, ['add', '.'])
  git(
    DEMO_APP,
    ['commit', '-m', 'feat(logs): 增加透明化命令执行日志格式化器'],
    { GIT_AUTHOR_DATE: '2026-12-24T10:15:00+08:00', GIT_COMMITTER_DATE: '2026-12-24T10:15:00+08:00' }
  )

  // Create 2 stash entries
  write(DEMO_APP, 'src/logger.ts', [
    'export interface LogEntry {',
    '  id: string',
    '  command: string',
    '  durationMs: number',
    '  ok: boolean',
    '  stderr?: string',
    '}',
    '',
    'export function formatLogLine(entry: LogEntry): string {',
    '  const flag = entry.ok ? "OK" : "ERR"',
    '  return `[${flag}] (${entry.durationMs}ms) ${entry.command}`',
    '}',
    ''
  ].join('\n'))
  git(DEMO_APP, ['stash', 'push', '-m', 'WIP: 给日志结构体补充 stderr 字段'])

  // Stash 2 conflicts with current unstaged src/engine.ts to test stash apply/pop failure refresh
  write(
    DEMO_APP,
    'src/engine.ts',
    [
      'export interface EngineConfig {',
      '  maxConcurrency: number',
      '  timeoutMs: number',
      '  enableCache: boolean',
      '  retryCount: number',
      '}',
      '',
      'export const defaultConfig: EngineConfig = {',
      '  maxConcurrency: 2,',
      '  timeoutMs: 8000,',
      '  enableCache: false,',
      '  retryCount: 3',
      '}',
      '',
      'export function formatDuration(ms: number): string {',
      '  if (ms < 1000) return `${ms}ms`',
      '  return `${(ms / 1000).toFixed(2)}s`',
      '}',
      '',
      'export function normalizePath(input: string): string {',
      '  return input.replace(/\\\\/g, "/")',
      '}',
      '',
      'export class TaskRunner {',
      '  private queue: Array<() => Promise<void>> = []',
      '  private running = false',
      '',
      '  enqueue(task: () => Promise<void>): void {',
      '    this.queue.push(task)',
      '    void this.flush()',
      '  }',
      '',
      '  private async flush(): Promise<void> {',
      '    if (this.running) return',
      '    this.running = true',
      '    while (this.queue.length > 0) {',
      '      const job = this.queue.shift()',
      '      if (job) await job()',
      '    }',
      '    this.running = false',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  git(DEMO_APP, ['stash', 'push', '-m', 'WIP: 调整并发配置（与当前 engine.ts 冲突）'])

  // Create realistic working tree state:
  // (a) Staged modification in src/theme.ts + staged new file src/staged-new.ts (for partial unstage tests)
  write(
    DEMO_APP,
    'src/theme.ts',
    [
      'export type ThemeMode = "dark" | "light"',
      'export const DEFAULT_THEME: ThemeMode = "dark"',
      '',
      'export const palette = {',
      '  dark: {',
      '    bg: "#0c0d10",',
      '    fg: "#eceef2",',
      '    accent: "#6c7bf0"',
      '  },',
      '  light: {',
      '    bg: "#ffffff",',
      '    fg: "#111827",',
      '    accent: "#4f46e5"',
      '  }',
      '}',
      ''
    ].join('\n')
  )
  write(
    DEMO_APP,
    'src/staged-new.ts',
    [
      'export const SANDBOX_FEATURES = [',
      '  "partial-unstage-new-file",',
      '  "discard-deleted-hunk",',
      '  "first-parent-undo"',
      '] as const',
      ''
    ].join('\n')
  )
  git(DEMO_APP, ['add', 'src/theme.ts', 'src/staged-new.ts'])

  // (b) Multi-hunk unstaged modification in src/engine.ts (3 separate hunks!)
  write(
    DEMO_APP,
    'src/engine.ts',
    [
      'export interface EngineConfig {',
      '  maxConcurrency: number',
      '  timeoutMs: number',
      '  enableCache: boolean',
      '  noOptionalLocks: boolean',
      '}',
      '',
      'export const defaultConfig: EngineConfig = {',
      '  maxConcurrency: 6,',
      '  timeoutMs: 20000,',
      '  enableCache: true,',
      '  noOptionalLocks: true',
      '}',
      '',
      'export function formatDuration(ms: number): string {',
      '  if (ms < 1000) return `${Math.round(ms)}ms`',
      '  return `${(ms / 1000).toFixed(2)}s`',
      '}',
      '',
      'export function normalizePath(input: string): string {',
      '  return input.replace(/\\\\/g, "/")',
      '}',
      '',
      'export class TaskRunner {',
      '  private queue: Array<() => Promise<void>> = []',
      '  private running = false',
      '',
      '  enqueue(task: () => Promise<void>): void {',
      '    this.queue.push(task)',
      '    void this.flush()',
      '  }',
      '',
      '  get pendingCount(): number {',
      '    return this.queue.length',
      '  }',
      '',
      '  private async flush(): Promise<void> {',
      '    if (this.running) return',
      '    this.running = true',
      '    try {',
      '      while (this.queue.length > 0) {',
      '        const job = this.queue.shift()',
      '        if (job) await job()',
      '      }',
      '    } finally {',
      '      this.running = false',
      '    }',
      '  }',
      '}',
      ''
    ].join('\n')
  )

  // (c) Chinese filename modified
  write(
    DEMO_APP,
    'src/模块配置.ts',
    'export const MODULE_NAMES = {\n  diff: "现代化差异对比引擎",\n  graph: "高性能提交历史图谱",\n  stash: "储藏工作区管理"\n}\n'
  )

  // (d) Image modified
  write(DEMO_APP, 'assets/logo.png', GREEN_PNG)

  // (e) Unstaged deleted file (for Issue #1 discard hunk/line & stage deletion tests)
  rmSync(join(DEMO_APP, 'docs/legacy-notes.md'), { force: true })

  // (f) Untracked files: Chinese filename + root/nested special-char pair (for anchored .gitignore test)
  write(
    DEMO_APP,
    'docs/版本规划草案.md',
    '# 第二阶段功能规划\n\n- 拖拽式交互变基\n- 三方合并冲突编辑器\n- Git Worktree 多工作树管理\n'
  )
  write(DEMO_APP, 'note[1].txt', '根目录临时备注（右键“忽略此文件”应只忽略此文件，不忽略 docs/note[1].txt）。\n')
  write(DEMO_APP, 'docs/note[1].txt', '子目录同名文件，用于验证根目录精确忽略规则。\n')

  // Linked worktree (for live watcher testing) + missing-dir stale worktree (for pruneWorktrees button)
  git(DEMO_APP, ['worktree', 'add', '-b', 'worktree/live-watch', DEMO_WORKTREE, 'main'])
  git(DEMO_APP, ['worktree', 'add', '-b', 'worktree/stale', DEMO_WORKTREE_STALE, 'main'])
  rmSync(DEMO_WORKTREE_STALE, { recursive: true, force: true })

  // 3. Second repository for multi-repo rail switching
  mkdirSync(DOCS_KIT, { recursive: true })
  git(DOCS_KIT, ['init', '-b', 'main'])
  git(DOCS_KIT, ['config', 'user.name', '林澈'])
  git(DOCS_KIT, ['config', 'user.email', 'linche@example.com'])
  git(DOCS_KIT, ['config', 'core.quotepath', 'false'])
  write(DOCS_KIT, 'README.md', '# Docs Kit\n\n第二个本地沙盒仓库，用于测试左侧多仓库栏快速切换。\n')
  write(DOCS_KIT, 'guide/快速开始.md', '# 快速开始\n\n欢迎使用 Git Desktop。\n')
  git(DOCS_KIT, ['add', '.'])
  git(DOCS_KIT, ['commit', '-m', 'docs: 初始化文档仓库'])
  write(DOCS_KIT, 'guide/快速开始.md', '# 快速开始\n\n欢迎使用 Git Desktop。\n\n## 快捷键\n- Ctrl+K 打开命令面板\n')

  // 4. Dedicated three-way merge conflict lab (opens directly in active merge conflict state)
  mkdirSync(MERGE_LAB, { recursive: true })
  git(MERGE_LAB, ['init', '-b', 'main'])
  git(MERGE_LAB, ['config', 'user.name', '林澈'])
  git(MERGE_LAB, ['config', 'user.email', 'linche@example.com'])
  git(MERGE_LAB, ['config', 'core.quotepath', 'false'])

  // Base commit shared by main and feature/three-way-incoming
  write(
    MERGE_LAB,
    'README.md',
    '# Merge Lab 三方合并冲突沙盒\n\n此仓库默认处于合并冲突状态，可直接体验上二下一三方合并视图。\n'
  )
  write(
    MERGE_LAB,
    'src/scheduler.ts',
    [
      'export interface SchedulerOptions {',
      '  maxRetries: number',
      '  timeoutMs: number',
      '  backoffFactor: number',
      '}',
      '',
      'export const defaultSchedulerOptions: SchedulerOptions = {',
      '  maxRetries: 3,',
      '  timeoutMs: 10000,',
      '  backoffFactor: 1.5',
      '}',
      '',
      'export function computeBackoff(attempt: number, factor: number): number {',
      '  return Math.round(500 * Math.pow(factor, attempt))',
      '}',
      '',
      'export function describeJob(id: string): string {',
      '  return `job:${id}`',
      '}',
      '',
      'export function runBatch(items: string[]): string[] {',
      '  return items.map((item) => item.trim())',
      '}',
      '',
      'export function isEmptyBatch(items: string[]): boolean {',
      '  return items.length === 0',
      '}',
      '',
      'export function legacyCleanup(ids: string[]): number {',
      '  return ids.length',
      '}',
      '',
      'export const SCHEDULER_VERSION = 1',
      ''
    ].join('\n')
  )
  write(
    MERGE_LAB,
    'src/legacy-adapter.ts',
    [
      'export function adaptLegacyPayload(raw: string): string {',
      '  return raw.trim()',
      '}',
      ''
    ].join('\n')
  )
  git(MERGE_LAB, ['add', '.'])
  git(
    MERGE_LAB,
    ['commit', '-m', 'chore: 初始化三方合并测试基线'],
    { GIT_AUTHOR_DATE: '2026-12-25T10:00:00+08:00', GIT_COMMITTER_DATE: '2026-12-25T10:00:00+08:00' }
  )

  // Incoming branch: edits 3 regions in scheduler.ts (plus 1 theirs-only edit), adds 中文清单 & binary banner, deletes legacy-adapter
  git(MERGE_LAB, ['checkout', '-b', 'feature/three-way-incoming'])
  write(
    MERGE_LAB,
    'src/scheduler.ts',
    [
      'export interface SchedulerOptions {',
      '  maxRetries: number',
      '  timeoutMs: number',
      '  backoffFactor: number',
      '}',
      '',
      'export const defaultSchedulerOptions: SchedulerOptions = {',
      '  maxRetries: 4,',
      '  timeoutMs: 8000,',
      '  backoffFactor: 1.25',
      '}',
      '',
      'export function computeBackoff(attempt: number, factor: number): number {',
      '  return Math.round(500 * Math.pow(factor, attempt))',
      '}',
      '',
      'export function describeJob(id: string): string {',
      '  return `task#${id}`',
      '}',
      '',
      'export function runBatch(items: string[]): string[] {',
      '  return Array.from(new Set(items.map((item) => item.trim())))',
      '}',
      '',
      'export function isEmptyBatch(items: string[]): boolean {',
      '  return items.length === 0',
      '}',
      '',
      'export function legacyCleanup(ids: string[]): number {',
      '  return ids.filter(Boolean).length',
      '}',
      '',
      'export const SCHEDULER_VERSION = 1',
      ''
    ].join('\n')
  )
  write(
    MERGE_LAB,
    'docs/发布清单.md',
    [
      '# 发布清单',
      '',
      '- 检查版本号与变更日志',
      '- 验证三方合并冲突视图交互',
      '- 核对中英文词典键一致性',
      ''
    ].join('\n')
  )
  write(MERGE_LAB, 'assets/banner.png', GREEN_PNG)
  git(MERGE_LAB, ['rm', 'src/legacy-adapter.ts'])
  git(MERGE_LAB, ['add', '-A'])
  git(
    MERGE_LAB,
    ['commit', '-m', 'feat(merge-lab): 传入分支调整调度策略并移除旧适配器'],
    {
      GIT_AUTHOR_NAME: '陈曦',
      GIT_AUTHOR_EMAIL: 'chenxi@example.com',
      GIT_AUTHOR_DATE: '2026-12-26T11:00:00+08:00',
      GIT_COMMITTER_DATE: '2026-12-26T11:00:00+08:00'
    }
  )

  // Main branch (Ours): edits conflicting regions + 1 ours-only edit + deletes legacyCleanup, adds conflicting 中文清单 & binary banner, updates legacy-adapter
  git(MERGE_LAB, ['checkout', 'main'])
  write(
    MERGE_LAB,
    'src/scheduler.ts',
    [
      'export interface SchedulerOptions {',
      '  maxRetries: number',
      '  timeoutMs: number',
      '  backoffFactor: number',
      '}',
      '',
      'export const defaultSchedulerOptions: SchedulerOptions = {',
      '  maxRetries: 5,',
      '  timeoutMs: 15000,',
      '  backoffFactor: 2',
      '}',
      '',
      'export function computeBackoff(attempt: number, factor: number): number {',
      '  if (attempt <= 0) return 500',
      '  return Math.round(500 * Math.pow(factor, attempt))',
      '}',
      '',
      'export function describeJob(id: string): string {',
      '  return `job:${id}`',
      '}',
      '',
      'export function runBatch(items: string[]): string[] {',
      '  return items.map((item) => item.trim()).filter(Boolean)',
      '}',
      '',
      'export function isEmptyBatch(items: string[]): boolean {',
      '  return items.length === 0',
      '}',
      '',
      'export const SCHEDULER_VERSION = 1',
      ''
    ].join('\n')
  )
  write(
    MERGE_LAB,
    'docs/发布清单.md',
    [
      '# 发布清单',
      '',
      '- 检查版本号与变更日志',
      '- 验证 Windows 打包产物与签名',
      '- 核对亮暗主题与磨砂材质',
      ''
    ].join('\n')
  )
  write(MERGE_LAB, 'assets/banner.png', BLUE_PNG)
  write(
    MERGE_LAB,
    'src/legacy-adapter.ts',
    [
      'export function adaptLegacyPayload(raw: string): string {',
      '  return raw.trim().toLowerCase()',
      '}',
      ''
    ].join('\n')
  )
  git(MERGE_LAB, ['add', '-A'])
  git(
    MERGE_LAB,
    ['commit', '-m', 'refactor(merge-lab): 主干优化调度参数并保留旧适配器'],
    { GIT_AUTHOR_DATE: '2026-12-26T15:30:00+08:00', GIT_COMMITTER_DATE: '2026-12-26T15:30:00+08:00' }
  )

  // Trigger merge to leave MERGE_LAB directly in an active 4-file conflict state
  gitAllowConflict(MERGE_LAB, ['merge', 'feature/three-way-incoming'])

  console.log('Sandbox repositories created successfully:')
  console.log(' - Remote:', REMOTE_DEMO)
  console.log(' - Demo App:', DEMO_APP)
  console.log(' - Demo Worktree:', DEMO_WORKTREE)
  console.log(' - Docs Kit:', DOCS_KIT)
  console.log(' - Merge Lab (active 3-way conflicts):', MERGE_LAB)
}

createSandbox()
