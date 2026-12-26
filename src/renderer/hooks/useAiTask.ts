import { useCallback, useEffect, useId } from 'react'
import { create } from 'zustand'
import type { AiTaskRequest } from '@shared/ai-types'
import { friendlyAiErrorText, startAiTask, type RunningAiTask } from '@renderer/utils/aiTask'

export interface AiTaskState {
  text: string
  running: boolean
  error: string
  cached: boolean
  started: boolean
}

const IDLE: AiTaskState = { text: '', running: false, error: '', cached: false, started: false }
const useAiTaskStates = create<Map<string, AiTaskState>>(() => new Map())
const activeTasks = new Map<string, RunningAiTask>()

function setTaskState(key: string, state: AiTaskState) {
  useAiTaskStates.setState((states) => new Map(states).set(key, state), true)
}

function resetTask(key: string) {
  const task = activeTasks.get(key)
  activeTasks.delete(key)
  task?.cancel()
  useAiTaskStates.setState((states) => {
    if (!states.has(key)) return states
    const next = new Map(states)
    next.delete(key)
    return next
  }, true)
}

/** A supplied key keeps the task alive across view changes. Unkeyed tasks belong to their component. */
export function useAiTask(retainedKey?: string | null) {
  const localKey = useId()
  const key = retainedKey === undefined ? localKey : retainedKey
  const state = useAiTaskStates((states) => (key === null ? IDLE : states.get(key) ?? IDLE))

  const start = useCallback(async (request: AiTaskRequest) => {
    if (key === null) return
    activeTasks.get(key)?.cancel()
    const runningState: AiTaskState = { ...IDLE, started: true, running: true }
    let text = ''
    let frame: number | null = null
    const task = startAiTask(request, (fullText) => {
      if (activeTasks.get(key) !== task) return
      text = fullText
      if (frame === null) {
        frame = requestAnimationFrame(() => {
          frame = null
          if (activeTasks.get(key) === task) setTaskState(key, { ...runningState, text })
        })
      }
    })
    activeTasks.set(key, task)
    setTaskState(key, runningState)

    const result = await task.done
    if (frame !== null) cancelAnimationFrame(frame)
    if (activeTasks.get(key) !== task) return
    activeTasks.delete(key)
    setTaskState(key, {
      ...runningState,
      text,
      running: false,
      error: result.ok ? '' : friendlyAiErrorText(result.error, request.locale),
      cached: Boolean(result.cached)
    })
  }, [key])

  const cancel = useCallback(() => {
    if (key !== null) activeTasks.get(key)?.cancel()
  }, [key])

  const reset = useCallback(() => {
    if (key !== null) resetTask(key)
  }, [key])

  useEffect(() => {
    if (retainedKey === undefined) return reset
  }, [retainedKey, reset])

  return { state, start, cancel, reset }
}
