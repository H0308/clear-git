import type { TaskStatusEvent } from '@shared/git-types'

type TaskStatusListener = (event: TaskStatusEvent) => void

interface RepoQueueState {
  tail: Promise<unknown>
  pendingCount: number
  currentLabel?: string
}

function normalizeRepoKey(repoPath: string): string {
  const cleaned = repoPath.replace(/[\\/]+$/, '')
  return process.platform === 'win32' || process.platform === 'darwin'
    ? cleaned.toLowerCase()
    : cleaned
}
export class RepoTaskScheduler {
  private queues = new Map<string, RepoQueueState>()
  private listeners = new Set<TaskStatusListener>()

  subscribe(listener: TaskStatusListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(repoPath: string, activeWriteTasks: number, currentLabel?: string): void {
    const event: TaskStatusEvent = { repoPath, activeWriteTasks, currentLabel }
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  private getState(repoPath: string): { key: string; state: RepoQueueState } {
    const key = normalizeRepoKey(repoPath)
    let state = this.queues.get(key)
    if (!state) {
      state = { tail: Promise.resolve(), pendingCount: 0 }
      this.queues.set(key, state)
    }
    return { key, state }
  }

  hasActiveWrites(repoPath: string): boolean {
    const key = normalizeRepoKey(repoPath)
    return (this.queues.get(key)?.pendingCount ?? 0) > 0
  }

  /**
   * Read-only tasks execute concurrently without acquiring the write lock.
   */
  runRead<T>(_repoPath: string, task: () => Promise<T>): Promise<T> {
    return task()
  }

  /**
   * Write tasks are strictly serialized per repository to avoid index.lock races.
   */
  runWrite<T>(repoPath: string, label: string, task: () => Promise<T>): Promise<T> {
    const { key, state } = this.getState(repoPath)
    state.pendingCount += 1
    if (state.pendingCount === 1) {
      state.currentLabel = label
    }
    this.emit(repoPath, state.pendingCount, state.currentLabel)

    const run = async (): Promise<T> => {
      state.currentLabel = label
      this.emit(repoPath, state.pendingCount, label)
      try {
        return await task()
      } finally {
        state.pendingCount = Math.max(0, state.pendingCount - 1)
        if (state.pendingCount === 0) {
          state.currentLabel = undefined
          if (this.queues.get(key) === state) {
            this.queues.delete(key)
          }
        }
        this.emit(repoPath, state.pendingCount, state.currentLabel)
      }
    }

    const resultPromise = state.tail.then(run, run)
    state.tail = resultPromise.then(
      () => undefined,
      () => undefined
    )
    return resultPromise
  }
}
