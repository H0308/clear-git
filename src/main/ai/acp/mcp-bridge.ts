/// <reference types="electron-vite/node" />

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { app } from 'electron'
import type { McpServer } from '@agentclientprotocol/sdk'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { AiToolDef } from '../tool-chat'
import proxyPath from './mcp-stdio.cjs?asset'

const HOST = '127.0.0.1'
const PATH = '/mcp'
const MAX_BODY = 64 * 1024

export type AcpMcpCall = (name: string, input: Record<string, unknown>) => Promise<string>

export interface AcpMcpSession {
  descriptor: McpServer
  toolFromTitle: (title?: string | null) => string | undefined
  setHandler: (handler?: AcpMcpCall) => void
  close: () => void
}

interface Registration {
  tools: readonly AiToolDef[]
  call?: AcpMcpCall
}

function result(text: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text }], isError }
}

export class AcpMcpBridge {
  private readonly registrations = new Map<string, Registration>()
  private listener?: ReturnType<typeof createServer>
  private listening?: Promise<string>

  async open(tools: readonly AiToolDef[], http: boolean, signal: AbortSignal): Promise<AcpMcpSession> {
    signal.throwIfAborted()
    const url = await this.start()
    signal.throwIfAborted()
    const authorization = 'Bearer ' + randomUUID()
    // Different adapters may derive their own aliases. Keep a session-specific prefix that
    // cannot be confused with a user-configured MCP server using the same tool names.
    const serverName = 'cleargit_' + randomUUID().replaceAll('-', '').slice(0, 12)
    const toolNames = new Set(tools.map((tool) => tool.name))
    const registration: Registration = { tools }
    this.registrations.set(authorization, registration)
    const descriptor: McpServer = http ? {
      type: 'http', name: serverName, url,
      headers: [{ name: 'Authorization', value: authorization }]
    } : {
      name: serverName, command: process.execPath, args: [proxyPath],
      env: [
        { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
        { name: 'CLEARGIT_MCP_URL', value: url },
        { name: 'CLEARGIT_MCP_AUTHORIZATION', value: authorization }
      ]
    }
    return {
      descriptor,
      toolFromTitle: (title) => {
        if (!title) return undefined
        const identifier = title.startsWith('Run ') ? title.slice(4) : title
        const namespace = /^mcp(\.|__?)/.exec(identifier)
        if (!namespace) return undefined
        const separator = namespace[1]
        const qualified = identifier.slice(namespace[0].length)
        if (!qualified.startsWith(serverName)) return undefined
        const tail = qualified.slice(serverName.length)
        const direct = tail.startsWith(separator) ? tail.slice(separator.length) : undefined
        if (direct && toolNames.has(direct)) return direct
        // Some adapters append a server fingerprint before the tool separator.
        const fingerprint = /^_[a-f0-9]{8}/.exec(tail)
        const aliased = fingerprint ? tail.slice(fingerprint[0].length) : ''
        const name = aliased.startsWith(separator) ? aliased.slice(separator.length) : undefined
        return name && toolNames.has(name) ? name : undefined
      },
      setHandler: (call) => { registration.call = call },
      close: () => {
        registration.call = undefined
        this.registrations.delete(authorization)
      }
    }
  }

  private start(): Promise<string> {
    if (this.listening) return this.listening
    const listener = createServer({
      headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 2000
    }, (req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end()
        else if (!res.writableEnded) res.end()
      })
    })
    const listening = new Promise<string>((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(0, HOST, () => {
        listener.unref()
        resolve('http://' + HOST + ':' + (listener.address() as AddressInfo).port + PATH)
      })
    })
    this.listener = listener
    this.listening = listening
    void listening.catch(() => {
      if (this.listener === listener) {
        this.listener = undefined
        this.listening = undefined
      }
    })
    return listening
  }

  close(): Promise<void> {
    for (const registration of this.registrations.values()) registration.call = undefined
    this.registrations.clear()
    const listener = this.listener
    this.listener = undefined
    this.listening = undefined
    if (!listener) return Promise.resolve()
    return new Promise((resolve) => {
      listener.close(() => resolve())
      listener.closeAllConnections()
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const authority = HOST + ':' + (req.socket.localPort ?? '')
    if (req.url !== PATH || req.headers.host !== authority ||
        (req.headers.origin !== undefined && req.headers.origin !== 'http://' + authority)) {
      res.writeHead(403).end()
      return
    }
    const registration = this.registrations.get(req.headers.authorization ?? '')
    if (!registration) {
      res.writeHead(401).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end()
      return
    }

    const parts: Buffer[] = []
    let length = 0
    // Keep reading after the limit so small oversized requests can receive an HTTP error.
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length
      if (length > MAX_BODY) {
        res.writeHead(413, { Connection: 'close' }).end()
        return
      }
      parts.push(chunk)
    }
    let body: unknown
    try {
      body = JSON.parse(Buffer.concat(parts, length).toString('utf8'))
    } catch {
      res.writeHead(400).end()
      return
    }
    // A lease may have been revoked while the body was being received.
    if (this.registrations.get(req.headers.authorization ?? '') !== registration) {
      res.writeHead(401).end()
      return
    }

    const server = new Server({ name: 'ClearGit', version: app.getVersion() }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: registration.tools.map((tool) => ({
        name: tool.name, description: tool.description,
        inputSchema: { ...tool.parameters, type: 'object' as const },
        annotations: { readOnlyHint: true, openWorldHint: tool.name.startsWith('forge_') }
      }))
    }))
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (!registration.call) return result('ClearGit tools are available during an active assistant turn.', true)
      if (!registration.tools.some((tool) => tool.name === params.name)) return result('Unknown ClearGit tool.', true)
      try {
        return result(await registration.call(params.name, params.arguments ?? {}))
      } catch (error) {
        return result(error instanceof Error ? error.message : 'ClearGit tool failed.', true)
      }
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.once('close', () => { void server.close() })
    await server.connect(transport)
    await transport.handleRequest(req, res, body)
  }
}
