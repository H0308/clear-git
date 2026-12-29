import { TextDecoder } from 'node:util'
import type { TextEncodingKind } from '@shared/git-types'

export interface DecodedTextBuffer {
  text: string
  encoding: TextEncodingKind
  displayEncoding: string
}

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])

let gb18030FatalDecoder: TextDecoder | null | undefined
let win1252Decoder: TextDecoder | null | undefined

function getGb18030Decoder(): TextDecoder | null {
  if (gb18030FatalDecoder !== undefined) return gb18030FatalDecoder
  try {
    gb18030FatalDecoder = new TextDecoder('gb18030', { fatal: true })
  } catch {
    gb18030FatalDecoder = null
  }
  return gb18030FatalDecoder
}

function getWin1252Decoder(): TextDecoder | null {
  if (win1252Decoder !== undefined) return win1252Decoder
  try {
    win1252Decoder = new TextDecoder('windows-1252')
  } catch {
    win1252Decoder = null
  }
  return win1252Decoder
}

export function looksBinaryBuffer(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 8192)
  for (let i = 0; i < checkLen; i += 1) {
    if (buf[i] === 0) return true
  }
  return false
}

export function hasUtf8Bom(buf: Buffer): boolean {
  return buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
}

export function detectTextEncoding(buf: Buffer): TextEncodingKind {
  if (buf.length === 0) return 'utf-8'
  const bom = hasUtf8Bom(buf)
  const payload = bom ? buf.subarray(3) : buf
  try {
    UTF8_FATAL_DECODER.decode(payload)
    return bom ? 'utf-8-bom' : 'utf-8'
  } catch {
    return 'non-utf8'
  }
}

export function decodeTextBuffer(buf: Buffer): DecodedTextBuffer {
  if (buf.length === 0) {
    return { text: '', encoding: 'utf-8', displayEncoding: 'UTF-8' }
  }
  const bom = hasUtf8Bom(buf)
  const payload = bom ? buf.subarray(3) : buf
  try {
    return {
      text: UTF8_FATAL_DECODER.decode(payload),
      encoding: bom ? 'utf-8-bom' : 'utf-8',
      displayEncoding: bom ? 'UTF-8 BOM' : 'UTF-8'
    }
  } catch {
    const gb = getGb18030Decoder()
    if (gb) {
      try {
        return {
          text: gb.decode(buf),
          encoding: 'non-utf8',
          displayEncoding: 'GB18030 / GBK'
        }
      } catch {
        // Fall through to Windows-1252 display decoding
      }
    }
    const w1252 = getWin1252Decoder()
    return {
      text: w1252 ? w1252.decode(buf) : buf.toString('latin1'),
      encoding: 'non-utf8',
      displayEncoding: 'Windows-1252 / Legacy'
    }
  }
}

export function decodeDisplayLine(buf: Buffer): string {
  if (buf.length === 0) return ''
  try {
    return UTF8_FATAL_DECODER.decode(buf)
  } catch {
    const gb = getGb18030Decoder()
    if (gb) {
      try {
        return gb.decode(buf)
      } catch {
        // Fall through
      }
    }
    const w1252 = getWin1252Decoder()
    return w1252 ? w1252.decode(buf) : buf.toString('latin1')
  }
}

export function encodeTextForDisk(content: string, encoding: 'utf-8' | 'utf-8-bom'): Buffer {
  if (encoding === 'utf-8-bom') {
    const clean = content.startsWith('\uFEFF') ? content.slice(1) : content
    return Buffer.concat([UTF8_BOM, Buffer.from(clean, 'utf-8')])
  }
  return Buffer.from(content, 'utf-8')
}
