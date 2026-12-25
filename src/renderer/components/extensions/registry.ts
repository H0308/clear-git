/**
 * Extension point definitions reserved for Phase 2 & 3 capabilities:
 * - Interactive Rebase visual drag-and-drop editor
 * - CodeMirror 6 three-way merge conflict editor & inline editing
 * - Git Worktree & Submodule navigation modules
 * - Reflog visual Undo timeline
 * - Embedded terminal & AI commit/diff assistant
 */

export type ExtensionSlot =
  | 'sidebar.section'
  | 'toolbar.assistant'
  | 'diff.editor'
  | 'history.workflow'
  | 'drawer.tab'

export interface ClientExtensionDescriptor {
  id: string
  slot: ExtensionSlot
  titleZh: string
  titleEn: string
  enabled: boolean
}

export const REGISTERED_EXTENSIONS: ClientExtensionDescriptor[] = [
  {
    id: 'worktrees-panel',
    slot: 'sidebar.section',
    titleZh: '工作树（Worktrees）',
    titleEn: 'Worktrees',
    enabled: true
  },
  {
    id: 'submodules-panel',
    slot: 'sidebar.section',
    titleZh: '子模块（Submodules）',
    titleEn: 'Submodules',
    enabled: false
  },
  {
    id: 'interactive-rebase',
    slot: 'history.workflow',
    titleZh: '交互式变基编辑器',
    titleEn: 'Interactive Rebase Editor',
    enabled: false
  },
  {
    id: 'three-way-merge',
    slot: 'diff.editor',
    titleZh: '三方合并冲突编辑器',
    titleEn: 'Three-Way Merge Editor',
    enabled: false
  },
  {
    id: 'reflog-undo',
    slot: 'history.workflow',
    titleZh: 'Reflog 误操作撤销时间轴',
    titleEn: 'Reflog Undo Timeline',
    enabled: true
  },
  {
    id: 'embedded-terminal',
    slot: 'drawer.tab',
    titleZh: '内置终端',
    titleEn: 'Embedded Terminal',
    enabled: true
  },
  {
    id: 'ai-commit-assistant',
    slot: 'toolbar.assistant',
    titleZh: 'AI 提交信息与差异解读',
    titleEn: 'AI Commit & Diff Assistant',
    enabled: false
  }
]
