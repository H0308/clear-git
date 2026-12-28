const { createInterface } = require('node:readline')
const { once } = require('node:events')

const url = process.env.CLEARGIT_MCP_URL
const authorization = process.env.CLEARGIT_MCP_AUTHORIZATION
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
const closed = new AbortController()
let protocolVersion
input.once('close', () => closed.abort())
process.stdout.on('error', () => process.exit(0))

async function write(message) {
  if (!process.stdout.write(JSON.stringify(message) + '\n')) await once(process.stdout, 'drain')
}

async function relay() {
  for await (const line of input) {
    if (!line.trim()) continue
    let message
    try {
      message = JSON.parse(line)
      const response = await fetch(url, {
        method: 'POST', redirect: 'error',
        signal: AbortSignal.any([closed.signal, AbortSignal.timeout(45000)]),
        headers: {
          authorization,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          ...(protocolVersion ? { 'mcp-protocol-version': protocolVersion } : {})
        },
        body: line
      })
      if (response.status === 202) continue
      if (!response.ok) throw new Error('ClearGit tool bridge returned HTTP ' + response.status)
      const reply = await response.json()
      if (message.method === 'initialize') protocolVersion = reply.result?.protocolVersion
      await write(reply)
    } catch {
      if (message?.id !== undefined && !closed.signal.aborted) {
        await write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'ClearGit tool bridge unavailable' } })
      }
    }
  }
}

void relay().catch(() => { process.exitCode = 1 })
