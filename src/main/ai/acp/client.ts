import { Readable, Writable } from 'node:stream'
import { app } from 'electron'
import * as acp from '@agentclientprotocol/sdk'
import type { AiAcpConfig } from '@shared/ai-types'
import type { AcpProxyInjection } from '../../network/proxy'
import { startAcpProcess } from './spawn'

const A = acp.AGENT_METHODS
const C = acp.CLIENT_METHODS
const SETUP_TIMEOUT = 30_000

export const cancelledPermission: acp.RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }

interface Callbacks {
  permission: (request: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionResponse>
  read: (request: acp.ReadTextFileRequest) => Promise<acp.ReadTextFileResponse>
  write: (request: acp.WriteTextFileRequest) => void
  update: (request: acp.SessionNotification) => void
  closed: () => void
}

export class AcpClient {
  private readonly process
  private readonly connection
  private readonly callbacks: Callbacks

  constructor(
    config: AiAcpConfig | undefined,
    cwd: string,
    callbacks: Callbacks,
    proxyInjection?: AcpProxyInjection
  ) {
    this.callbacks = callbacks
    this.process = startAcpProcess(config, cwd, proxyInjection)
    const { child } = this.process
    const stream = acp.ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>
    )
    this.connection = acp.client({ name: 'ClearGit' })
      .onRequest(C.session_request_permission, ({ params }) => callbacks.permission(params))
      .onRequest(C.fs_read_text_file, ({ params }) => callbacks.read(params))
      .onRequest(C.fs_write_text_file, ({ params }) => {
        callbacks.write(params)
        throw new Error('ClearGit denies workspace file writes')
      })
      .onNotification(C.session_update, ({ params }) => callbacks.update(params))
      .connect(stream)
    void this.process.exited.then(() => this.connection.close())
    void this.connection.closed.then(() => this.callbacks.closed())
  }

  get closed() {
    return this.connection.signal.aborted
  }

  modelCatalog() {
    return this.process.getCatalog(this.connection.signal)
  }

  private setup(signal: AbortSignal) {
    signal.throwIfAborted()
    return { cancellationSignal: AbortSignal.any([signal, AbortSignal.timeout(SETUP_TIMEOUT)]), stopWaitingOnCancel: true }
  }

  async initialize(signal: AbortSignal) {
    const options = this.setup(signal)
    let response: acp.InitializeResponse
    try {
      response = await this.connection.agent.request(A.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: { name: 'ClearGit', version: app.getVersion() },
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: false }, terminal: false }
      }, options)
    } catch (error) {
      if (!signal.aborted && options.cancellationSignal.aborted) throw new Error('AI_ERROR:ACP_INIT_TIMEOUT:')
      throw this.error(error, this.closed ? 'ACP_PROCESS_EXITED' : 'ACP_INIT_FAILED')
    }
    if (response.protocolVersion !== acp.PROTOCOL_VERSION) {
      throw new Error('AI_ERROR:ACP_PROTOCOL_VERSION:' + response.protocolVersion)
    }
    return response
  }

  async newSession(cwd: string, mcpServers: acp.McpServer[], signal: AbortSignal) {
    return this.connection.agent.request(A.session_new, { cwd, mcpServers }, this.setup(signal))
  }

  async loadSession(cwd: string, sessionId: string, mcpServers: acp.McpServer[], signal: AbortSignal) {
    return this.connection.agent.request(A.session_load, { cwd, sessionId, mcpServers }, this.setup(signal))
  }

  sessionOptions(cwd: string, signal: AbortSignal) {
    return this.connection.agent.request(A.session_options, { cwd }, this.setup(signal))
  }

  setOption(sessionId: string, configId: string, value: string, signal: AbortSignal) {
    return this.connection.agent.request(A.session_set_config_option, { sessionId, configId, value }, this.setup(signal))
  }

  closeSession(sessionId: string, signal: AbortSignal) {
    return this.connection.agent.request(A.session_close, { sessionId }, this.setup(signal))
  }

  deleteSession(sessionId: string, signal: AbortSignal) {
    return this.connection.agent.request(A.session_delete, { sessionId }, this.setup(signal))
  }

  prompt(sessionId: string, text: string) {
    return this.connection.agent.request(A.session_prompt, { sessionId, prompt: [{ type: 'text', text }] })
  }

  cancel(sessionId: string) {
    return this.connection.agent.notify(A.session_cancel, { sessionId })
  }

  close() {
    const cleanup = this.process.close()
    this.connection.close()
    return cleanup
  }

  error(error: unknown, code = 'ACP_REQUEST_FAILED') {
    const detail = this.process.diagnostic(error)
    const message = error instanceof Error ? error.message : ''
    if (/^AI_ERROR:/.test(message)) return error
    if ((error as { code?: unknown } | null)?.code === -32000 ||
        /authenticat(?:ion|e) required|not (?:logged|signed) in|log in to|please (?:log|sign) in|subscription (?:expired|required)|unauthori[sz]ed/i.test(detail)) {
      return new Error('AI_ERROR:ACP_AUTH_REQUIRED:')
    }
    return new Error('AI_ERROR:' + code + ':' + detail)
  }
}
