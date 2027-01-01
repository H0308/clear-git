import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import type {
  RepoContentSearchOptions,
  RepoContentSearchResult,
  RepoReplaceFileOutcome,
  RepoReplaceRequest,
  RepoReplaceResult,
  RepoSearchFileResult,
  RepoSearchMatch,
  RepoSearchTruncatedReason
} from '@shared/git-types'
import { GitExecutor, GitReadCanceledError } from '../git/executor'
import {
  decodeTextBuffer,
  detectTextEncoding,
  encodeTextForDisk,
  looksBinaryBuffer
} from './encoding'
import { resolveSafeRepoPath } from './path-guard'

const MAX_TEXT_BYTES = 2 * 1024 * 1024 // 2 MB
const MAX_PREVIEW_LEN = 220
const MAX_PREVIEW_CONTEXT_BEFORE = 48
const MAX_MATCHES_PER_LINE = 20
const MAX_LS_FILES_BYTES = 16 * 1024 * 1024 // 16 MB
const MAX_IGNORED_WALK_ENTRIES = 40_000
const SEARCH_TIMEOUT_MS = 12_000
const EXPANDED_SEARCH_TIMEOUT_MS = 20_000
const REGEX_READ_CONCURRENCY = 16

const DEFAULT_MAX_FILES = 1000
const DEFAULT_MAX_MATCHES_PER_FILE = 40
const DEFAULT_MAX_TOTAL_MATCHES = 10_000

const WORD_CHAR_RE = /[A-Za-z0-9_]/
const GLOB_CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin'

// Common generated/lock noise files excluded by default unless explicitly referenced in `includePattern`.
const DEFAULT_NOISE_FILE_GLOBS = [
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
  'Gemfile.lock',
  'composer.lock',
  '*.min.js',
  '*.min.css',
  '*.map'
]
const DEFAULT_NOISE_FILE_ENTRIES = DEFAULT_NOISE_FILE_GLOBS.map((pattern) => ({
  pattern,
  lower: pattern.toLowerCase(),
  regex: new RegExp(
    pattern.startsWith('*.')
      ? `(?:^|/).*${escapeRegExp(pattern.slice(1))}$`
      : `(?:^|/)${escapeRegExp(pattern)}$`,
    GLOB_CASE_INSENSITIVE ? 'i' : ''
  )
}))

// Heavy generated/dependency directories excluded by default when searching ignored files
// unless the user explicitly references them in `includePattern`.
const DEFAULT_IGNORED_EXCLUDE_DIRS = [
  'node_modules',
  'dist',
  'out',
  'build',
  'target',
  'release',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.codegraph'
]
const DEFAULT_IGNORED_EXCLUDE_SET = new Set(DEFAULT_IGNORED_EXCLUDE_DIRS.map((d) => d.toLowerCase()))

function toPosix(p: string): string {
  return p.split(sep).join('/')
}

function isGitInternalPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  return norm.split('/').some((seg) => seg.toLowerCase() === '.git')
}

function splitRelPath(relPath: string): { name: string; dir: string } {
  const idx = relPath.lastIndexOf('/')
  if (idx < 0) return { name: relPath, dir: '' }
  return { name: relPath.slice(idx + 1), dir: relPath.slice(0, idx) }
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isWordBoundary(text: string, start: number, length: number): boolean {
  if (length === 0) return false
  const prev = start > 0 ? text[start - 1] : ''
  const next = start + length < text.length ? text[start + length] : ''
  return !WORD_CHAR_RE.test(prev) && !WORD_CHAR_RE.test(next)
}

function globToRegExp(rawPattern: string): RegExp | null {
  let pattern = rawPattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  if (!pattern) return null

  const endsWithSlash = pattern.endsWith('/')
  if (endsWithSlash) pattern += '**'

  const hasSlash = pattern.includes('/')
  const hasWildcard = pattern.includes('*') || pattern.includes('?')

  let regexStr = ''
  if (!hasSlash && !hasWildcard) {
    // Bare segment like `src`, `dist`, `package.json`: match exact name or directory prefix
    const escaped = escapeRegExp(pattern)
    regexStr = `(?:^|/)${escaped}(?:/.*)?$`
  } else if (!hasSlash) {
    // Filename glob like `*.ts`, `*.test.*`
    const escaped = convertGlobWildcards(pattern)
    regexStr = `(?:^|/)${escaped}$`
  } else {
    const escaped = convertGlobWildcards(pattern)
    regexStr = `^${escaped}(?:/.*)?$`
  }

  try {
    return new RegExp(regexStr, GLOB_CASE_INSENSITIVE ? 'i' : '')
  } catch {
    return null
  }
}

function convertGlobWildcards(pattern: string): string {
  let out = ''
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 3
        } else {
          out += '.*'
          i += 2
        }
      } else {
        out += '[^/]*'
        i += 1
      }
    } else if (ch === '?') {
      out += '[^/]'
      i += 1
    } else {
      out += escapeRegExp(ch)
      i += 1
    }
  }
  return out
}

interface GlobFilter {
  include: RegExp[]
  exclude: RegExp[]
  hasInclude: boolean
  matches: (relPath: string) => boolean
  /** True when a directory subtree can be skipped entirely before descending */
  isExcludedDir: (relDir: string, dirName: string, skipDefaultHeavyDirs: boolean) => boolean
  /** Git pathspecs pushed directly to `git grep -- ...` to prune traversal in C */
  pathspecs: string[]
}

function normalizePathspecToken(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
  if (!cleaned || cleaned.startsWith(':')) return null
  return cleaned
}

function computeSkippedHeavyDirs(includeTokens: string[]): Set<string> {
  if (includeTokens.length === 0) return new Set(DEFAULT_IGNORED_EXCLUDE_SET)
  const mentioned = new Set<string>()
  for (const token of includeTokens) {
    for (const seg of token.toLowerCase().split('/')) {
      if (DEFAULT_IGNORED_EXCLUDE_SET.has(seg)) mentioned.add(seg)
    }
  }
  const skipped = new Set<string>()
  for (const dir of DEFAULT_IGNORED_EXCLUDE_SET) {
    if (!mentioned.has(dir)) skipped.add(dir)
  }
  return skipped
}

function computeSkippedNoiseGlobs(includeTokens: string[]): typeof DEFAULT_NOISE_FILE_ENTRIES {
  if (includeTokens.length === 0) return DEFAULT_NOISE_FILE_ENTRIES
  const lowerTokens = includeTokens.map((t) => t.toLowerCase())
  return DEFAULT_NOISE_FILE_ENTRIES.filter((entry) => {
    const extHint = entry.lower.startsWith('*.') ? entry.lower.slice(1) : ''
    const baseName = entry.lower.replace(/^\*/, '')
    // Keep noise file if the user explicitly targets it or its extension (e.g. *.lock, *.map, *.min.js, pnpm-lock.yaml)
    return !lowerTokens.some(
      (tok) =>
        tok.includes(baseName) ||
        (extHint && tok.endsWith(extHint)) ||
        (entry.lower.endsWith('.lock') && (tok === '*.lock' || tok.endsWith('.lock'))) ||
        (entry.lower.includes('lock') && tok.includes('lock'))
    )
  })
}

function compileGlobFilter(
  includeRaw?: string,
  excludeRaw?: string,
  includeIgnored = false
): GlobFilter {
  const parseList = (raw?: string): { regexes: RegExp[]; tokens: string[] } => {
    if (!raw) return { regexes: [], tokens: [] }
    const regexes: RegExp[] = []
    const tokens: string[] = []
    for (const part of raw.split(',')) {
      const re = globToRegExp(part)
      if (re) regexes.push(re)
      const tok = normalizePathspecToken(part)
      if (tok) tokens.push(tok)
    }
    return { regexes, tokens }
  }
  const inc = parseList(includeRaw)
  const exc = parseList(excludeRaw)
  const hasInclude = inc.regexes.length > 0
  const skippedHeavy = includeIgnored ? computeSkippedHeavyDirs(inc.tokens) : new Set<string>()
  const skippedNoise = computeSkippedNoiseGlobs(inc.tokens)

  const pathspecs: string[] = []
  if (inc.tokens.length > 0) {
    pathspecs.push(...inc.tokens)
  } else if (exc.tokens.length > 0 || skippedHeavy.size > 0 || skippedNoise.length > 0) {
    pathspecs.push('.')
  }
  for (const tok of exc.tokens) {
    pathspecs.push(`:!${tok}`)
  }
  for (const noise of skippedNoise) {
    pathspecs.push(`:!${noise.pattern}`)
  }
  if (includeIgnored) {
    for (const dir of DEFAULT_IGNORED_EXCLUDE_DIRS) {
      if (skippedHeavy.has(dir.toLowerCase())) {
        pathspecs.push(`:!${dir}`)
      }
    }
  }

  return {
    include: inc.regexes,
    exclude: exc.regexes,
    hasInclude,
    pathspecs,
    isExcludedDir: (relDir: string, dirName: string, skipDefaultHeavyDirs: boolean) => {
      const lower = dirName.toLowerCase()
      if (lower === '.git') return true
      if (skipDefaultHeavyDirs && skippedHeavy.has(lower)) return true
      if (exc.regexes.some((re) => re.test(relDir))) return true
      return false
    },
    matches: (relPath: string) => {
      if (isGitInternalPath(relPath)) return false
      if (includeIgnored && skippedHeavy.size > 0) {
        const parts = relPath.split('/')
        for (let i = 0; i < parts.length - 1; i += 1) {
          if (skippedHeavy.has(parts[i].toLowerCase())) return false
        }
      }
      if (skippedNoise.some((noise) => noise.regex.test(relPath))) return false
      if (exc.regexes.some((re) => re.test(relPath))) return false
      if (hasInclude && !inc.regexes.some((re) => re.test(relPath))) return false
      return true
    }
  }
}

function buildSearchRegex(
  query: string,
  caseSensitive: boolean,
  useRegex: boolean
): { regex: RegExp | null; error?: string } {
  const flags = caseSensitive ? 'g' : 'gi'
  try {
    const source = useRegex ? query : escapeRegExp(query)
    return { regex: new RegExp(source, flags) }
  } catch (err) {
    return { regex: null, error: err instanceof Error ? err.message : String(err) }
  }
}

function buildPreview(
  rawLine: string,
  matchStart: number,
  matchLength: number
): { preview: string; previewMatchStart: number; previewMatchLength: number } {
  const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
  let leading = 0
  while (leading < cleanLine.length && (cleanLine[leading] === ' ' || cleanLine[leading] === '\t')) {
    leading += 1
  }
  const trimmed = cleanLine.slice(leading)
  const relStart = Math.max(0, matchStart - leading)
  const relEnd = Math.min(trimmed.length, Math.max(relStart, matchStart + matchLength - leading))
  const relLen = relEnd - relStart

  if (trimmed.length <= MAX_PREVIEW_LEN) {
    return {
      preview: trimmed,
      previewMatchStart: relStart,
      previewMatchLength: relLen
    }
  }

  const contextBefore = Math.min(MAX_PREVIEW_CONTEXT_BEFORE, Math.floor(MAX_PREVIEW_LEN / 3))
  const sliceStart = Math.max(0, relStart - contextBefore)
  const sliceEnd = Math.min(trimmed.length, Math.max(relStart + relLen, sliceStart + MAX_PREVIEW_LEN))
  const prefix = sliceStart > 0 ? '…' : ''
  const suffix = sliceEnd < trimmed.length ? '…' : ''
  const snippet = `${prefix}${trimmed.slice(sliceStart, sliceEnd)}${suffix}`
  const pStart = prefix.length + (relStart - sliceStart)
  const pEnd = Math.min(snippet.length - suffix.length, pStart + relLen)
  return {
    preview: snippet,
    previewMatchStart: Math.max(0, pStart),
    previewMatchLength: Math.max(0, pEnd - pStart)
  }
}

function findLineMatches(
  lineText: string,
  lineNumber: number,
  regex: RegExp,
  wholeWord: boolean,
  remainingBudget: number
): RepoSearchMatch[] {
  if (remainingBudget <= 0) return []
  const matches: RepoSearchMatch[] = []
  const cap = Math.min(MAX_MATCHES_PER_LINE, remainingBudget)
  regex.lastIndex = 0
  let exec: RegExpExecArray | null
  while ((exec = regex.exec(lineText)) !== null) {
    const start = exec.index
    const len = exec[0].length
    if (len === 0) {
      regex.lastIndex += 1
      if (regex.lastIndex > lineText.length) break
      continue
    }
    if (wholeWord && !isWordBoundary(lineText, start, len)) {
      continue
    }
    const previewInfo = buildPreview(lineText, start, len)
    matches.push({
      line: lineNumber,
      column: start + 1,
      length: len,
      ...previewInfo
    })
    if (matches.length >= cap) break
  }
  return matches
}

function parseGrepRecord(record: Buffer): { relPath: string; line: number; text: string } | null {
  if (record.length === 0) return null
  const nul1 = record.indexOf(0x00)
  if (nul1 <= 0) return null
  const relPath = record.subarray(0, nul1).toString('utf-8').replace(/\\/g, '/')
  const restStart = nul1 + 1
  const nul2 = record.indexOf(0x00, restStart)
  let lineStr = ''
  let contentStart = -1
  if (nul2 > restStart) {
    lineStr = record.subarray(restStart, nul2).toString('ascii')
    contentStart = nul2 + 1
  } else {
    // Compatibility with older git grep output where only pathname is NUL-delimited
    const colon = record.indexOf(0x3a, restStart)
    if (colon > restStart) {
      lineStr = record.subarray(restStart, colon).toString('ascii')
      contentStart = colon + 1
    }
  }
  if (contentStart < 0 || !/^\d+$/.test(lineStr)) return null
  let contentBuf = record.subarray(contentStart)
  if (contentBuf.length > 0 && contentBuf[contentBuf.length - 1] === 0x0d) {
    contentBuf = contentBuf.subarray(0, contentBuf.length - 1)
  }
  return {
    relPath,
    line: Number(lineStr),
    text: contentBuf.toString('utf-8')
  }
}

function getLineSpan(content: string, targetLine: number): { start: number; end: number } | null {
  let line = 1
  let pos = 0
  const len = content.length
  while (line < targetLine && pos <= len) {
    const lf = content.indexOf('\n', pos)
    if (lf === -1) return null
    pos = lf + 1
    line += 1
  }
  if (line !== targetLine) return null
  const lf = content.indexOf('\n', pos)
  let end = lf === -1 ? len : lf
  if (end > pos && content[end - 1] === '\r') end -= 1
  return { start: pos, end }
}

function expandReplacementTemplate(
  template: string,
  fullMatch: string,
  captures: Array<string | undefined>,
  offset: number,
  source: string
): string {
  return template.replace(/\$(?:\$|&|`|'|\d{1,2})/g, (token) => {
    if (token === '$$') return '$'
    if (token === '$&') return fullMatch
    if (token === '$`') return source.slice(0, offset)
    if (token === "$'") return source.slice(offset + fullMatch.length)
    const idx = Number(token.slice(1))
    if (idx >= 1 && idx <= captures.length) {
      return captures[idx - 1] ?? ''
    }
    return token
  })
}

function replaceAllInText(
  content: string,
  regex: RegExp,
  replacement: string,
  options: { wholeWord: boolean; useRegex: boolean }
): { next: string; count: number } {
  let count = 0
  regex.lastIndex = 0
  const next = content.replace(regex, (...rawArgs: unknown[]) => {
    const fullMatch = rawArgs[0] as string
    const offset = rawArgs[rawArgs.length - 2] as number
    const source = rawArgs[rawArgs.length - 1] as string
    const captures = rawArgs.slice(1, rawArgs.length - 2) as Array<string | undefined>
    if (fullMatch.length === 0) return fullMatch
    if (options.wholeWord && !isWordBoundary(source, offset, fullMatch.length)) {
      return fullMatch
    }
    count += 1
    if (!options.useRegex) return replacement
    return expandReplacementTemplate(replacement, fullMatch, captures, offset, source)
  })
  return { next, count }
}

function replaceSingleMatchInText(
  content: string,
  line: number,
  column: number,
  length: number,
  regex: RegExp,
  replacement: string,
  options: { wholeWord: boolean; useRegex: boolean }
): { next: string; count: number } {
  const span = getLineSpan(content, line)
  if (!span) return { next: content, count: 0 }
  const lineText = content.slice(span.start, span.end)
  const expectedStart = column - 1
  if (expectedStart < 0 || expectedStart >= lineText.length) {
    return { next: content, count: 0 }
  }

  regex.lastIndex = 0
  let exec: RegExpExecArray | null
  while ((exec = regex.exec(lineText)) !== null) {
    const mStart = exec.index
    const mLen = exec[0].length
    if (mLen === 0) {
      regex.lastIndex += 1
      if (regex.lastIndex > lineText.length) break
      continue
    }
    if (options.wholeWord && !isWordBoundary(lineText, mStart, mLen)) continue
    if (mStart === expectedStart && mLen === length) {
      const replacementText = options.useRegex
        ? expandReplacementTemplate(
            replacement,
            exec[0],
            exec.slice(1),
            span.start + mStart,
            content
          )
        : replacement
      const absStart = span.start + mStart
      const absEnd = absStart + mLen
      return {
        next: content.slice(0, absStart) + replacementText + content.slice(absEnd),
        count: 1
      }
    }
    if (mStart > expectedStart) break
  }
  return { next: content, count: 0 }
}

export class RepoSearchService {
  private readonly activeSearches = new Map<string, AbortController>()
  private pcreSupported: boolean | null = null

  constructor(private readonly gitExecutor: GitExecutor) {}

  cancelSearch(searchId: string): void {
    const ctrl = this.activeSearches.get(searchId)
    if (ctrl) {
      ctrl.abort()
      this.activeSearches.delete(searchId)
    }
  }

  async searchContent(
    repoPath: string,
    options: RepoContentSearchOptions
  ): Promise<RepoContentSearchResult> {
    const startedAt = Date.now()
    const query = options.query
    if (!query) {
      return { files: [], totalFiles: 0, totalMatches: 0, truncated: false, durationMs: 0 }
    }

    const caseSensitive = Boolean(options.caseSensitive)
    const wholeWord = Boolean(options.wholeWord)
    const useRegex = Boolean(options.useRegex)
    const includeIgnored = Boolean(options.includeIgnored)
    const maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_MAX_FILES)
    const maxMatchesPerFile = Math.max(1, options.maxMatchesPerFile ?? DEFAULT_MAX_MATCHES_PER_FILE)
    const maxTotalMatches = Math.max(1, options.maxTotalMatches ?? DEFAULT_MAX_TOTAL_MATCHES)

    const { regex, error: regexError } = buildSearchRegex(query, caseSensitive, useRegex)
    if (!regex) {
      return {
        files: [],
        totalFiles: 0,
        totalMatches: 0,
        truncated: false,
        durationMs: Date.now() - startedAt,
        invalidRegex: regexError || 'Invalid regular expression'
      }
    }

    const searchId = options.searchId
    const controller = new AbortController()
    if (searchId) {
      const prev = this.activeSearches.get(searchId)
      if (prev) prev.abort()
      this.activeSearches.set(searchId, controller)
    }

    const filter = compileGlobFilter(options.includePattern, options.excludePattern, includeIgnored)
    const root = resolve(repoPath)

    try {
      const searchOpts = {
        caseSensitive,
        wholeWord,
        includeIgnored,
        maxFiles,
        maxMatchesPerFile,
        maxTotalMatches
      }
      if (!useRegex) {
        const res = await this.searchWithGitGrep(
          root,
          query,
          regex,
          { ...searchOpts, mode: 'literal' },
          filter,
          controller.signal,
          startedAt
        )
        return res.result
      }

      if (this.pcreSupported !== false) {
        const pcreAttempt = await this.searchWithGitGrep(
          root,
          query,
          regex,
          { ...searchOpts, mode: 'pcre' },
          filter,
          controller.signal,
          startedAt
        )
        if (!pcreAttempt.fallbackToNode) {
          return pcreAttempt.result
        }
      }

      return await this.searchRegexByScanning(
        root,
        regex,
        { wholeWord, includeIgnored, maxFiles, maxMatchesPerFile, maxTotalMatches },
        filter,
        controller.signal,
        startedAt
      )
    } catch (err) {
      if (err instanceof GitReadCanceledError || controller.signal.aborted) {
        return {
          files: [],
          totalFiles: 0,
          totalMatches: 0,
          truncated: false,
          durationMs: Date.now() - startedAt,
          canceled: true
        }
      }
      throw err
    } finally {
      if (searchId && this.activeSearches.get(searchId) === controller) {
        this.activeSearches.delete(searchId)
      }
    }
  }

  private async searchWithGitGrep(
    root: string,
    query: string,
    regex: RegExp,
    opts: {
      mode: 'literal' | 'pcre'
      caseSensitive: boolean
      wholeWord: boolean
      includeIgnored: boolean
      maxFiles: number
      maxMatchesPerFile: number
      maxTotalMatches: number
    },
    filter: GlobFilter,
    signal: AbortSignal,
    startedAt: number
  ): Promise<{ result: RepoContentSearchResult; fallbackToNode: boolean }> {
    const args: string[] = [
      'grep',
      '-I',
      '-n',
      '-z',
      '--no-color',
      opts.mode === 'pcre' ? '-P' : '-F',
      '-m',
      // Ask git for one extra matching line so we can reliably detect per-file truncation
      String(opts.maxMatchesPerFile + 1)
    ]
    if (opts.includeIgnored) {
      args.push('--no-index')
    } else {
      args.push('--untracked')
    }
    if (!opts.caseSensitive) args.push('-i')
    if (opts.wholeWord) args.push('-w')
    args.push('-e', query)
    if (filter.pathspecs.length > 0) {
      args.push('--', ...filter.pathspecs)
    }

    const fileMap = new Map<string, RepoSearchFileResult>()
    let totalMatches = 0
    let truncated = false
    const truncatedReasons = new Set<RepoSearchTruncatedReason>()
    let stopped = false
    let carry: Buffer = Buffer.alloc(0)

    const processRecord = (record: Buffer, stop: () => void): void => {
      if (stopped) return
      const rec = parseGrepRecord(record)
      if (!rec) return
      if (!filter.matches(rec.relPath)) return

      let fileEntry = fileMap.get(rec.relPath)
      if (!fileEntry) {
        if (fileMap.size >= opts.maxFiles) {
          truncated = true
          truncatedReasons.add('max-files')
          stopped = true
          stop()
          return
        }
        const { name, dir } = splitRelPath(rec.relPath)
        fileEntry = {
          relPath: rec.relPath,
          name,
          dir,
          matches: [],
          totalMatches: 0,
          truncated: false
        }
        fileMap.set(rec.relPath, fileEntry)
      }

      if (fileEntry.matches.length >= opts.maxMatchesPerFile) {
        fileEntry.truncated = true
        truncated = true
        truncatedReasons.add('max-per-file')
        return
      }

      const remainingGlobal = opts.maxTotalMatches - totalMatches
      if (remainingGlobal <= 0) {
        truncated = true
        truncatedReasons.add('max-total-matches')
        stopped = true
        stop()
        return
      }

      const remainingFile = opts.maxMatchesPerFile - fileEntry.matches.length
      const lineMatches = findLineMatches(
        rec.text,
        rec.line,
        regex,
        opts.wholeWord,
        Math.min(remainingGlobal, remainingFile)
      )
      if (lineMatches.length > 0) {
        fileEntry.matches.push(...lineMatches)
        fileEntry.totalMatches += lineMatches.length
        totalMatches += lineMatches.length
        if (totalMatches >= opts.maxTotalMatches) {
          truncated = true
          truncatedReasons.add('max-total-matches')
          stopped = true
          stop()
        }
      }
    }

    const timeoutMs =
      opts.maxTotalMatches > DEFAULT_MAX_TOTAL_MATCHES ? EXPANDED_SEARCH_TIMEOUT_MS : SEARCH_TIMEOUT_MS
    const res = await this.gitExecutor.execStream({
      cwd: root,
      args,
      timeoutMs,
      signal,
      onStdoutChunk: (chunk, stop) => {
        if (stopped) return
        const buf = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk
        let pos = 0
        while (pos < buf.length) {
          const nl = buf.indexOf(0x0a, pos)
          if (nl === -1) break
          processRecord(buf.subarray(pos, nl), stop)
          if (stopped) return
          pos = nl + 1
        }
        carry = pos < buf.length ? Buffer.from(buf.subarray(pos)) : Buffer.alloc(0)
      }
    })

    if (res.canceled || signal.aborted) {
      return {
        fallbackToNode: false,
        result: {
          files: [],
          totalFiles: 0,
          totalMatches: 0,
          truncated: false,
          durationMs: Date.now() - startedAt,
          canceled: true
        }
      }
    }

    if (!res.stoppedEarly && !res.timedOut && carry.length > 0) {
      processRecord(carry, () => {})
      carry = Buffer.alloc(0)
    }

    // git grep exit code: 0 = matches found, 1 = no matches, >1 = error
    if (!res.stoppedEarly && !res.timedOut && res.exitCode > 1) {
      if (opts.mode === 'pcre') {
        const errText = res.stderr || ''
        if (/USE_LIBPCRE|cannot use Perl-compatible|PCRE/i.test(errText)) {
          this.pcreSupported = false
        }
        return {
          fallbackToNode: true,
          result: {
            files: [],
            totalFiles: 0,
            totalMatches: 0,
            truncated: false,
            durationMs: Date.now() - startedAt
          }
        }
      }
      throw new Error(res.stderr.trim() || `git grep exited with code ${res.exitCode}`)
    }

    if (opts.mode === 'pcre' && this.pcreSupported === null) {
      this.pcreSupported = true
    }

    if (res.timedOut) {
      truncated = true
      truncatedReasons.add('timeout')
    } else if (res.stoppedEarly) {
      truncated = true
    }

    // Drop any file groups where JS post-check filtered out all matches
    const files = Array.from(fileMap.values())
      .filter((f) => f.matches.length > 0)
      .sort((a, b) => a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: 'base' }))

    return {
      fallbackToNode: false,
      result: {
        files,
        totalFiles: files.length,
        totalMatches,
        truncated,
        truncatedReasons: truncatedReasons.size > 0 ? Array.from(truncatedReasons) : undefined,
        limits: {
          maxFiles: opts.maxFiles,
          maxMatchesPerFile: opts.maxMatchesPerFile,
          maxTotalMatches: opts.maxTotalMatches
        },
        durationMs: Date.now() - startedAt
      }
    }
  }

  private async listCandidateFiles(
    root: string,
    includeIgnored: boolean,
    filter: GlobFilter,
    signal: AbortSignal
  ): Promise<{ paths: string[]; walkTruncated: boolean }> {
    if (!includeIgnored) {
      const res = await this.gitExecutor.exec({
        cwd: root,
        args: ['ls-files', '-z', '-c', '-o', '--exclude-standard'],
        isWrite: false,
        captureRawStdout: true,
        allowNonZeroExit: true,
        maxOutputBytes: MAX_LS_FILES_BYTES,
        timeoutMs: SEARCH_TIMEOUT_MS,
        skipLog: true,
        signal
      })
      const raw = res.rawStdout ? res.rawStdout.toString('utf-8') : ''
      const seen = new Set<string>()
      const paths: string[] = []
      for (const item of raw.split('\0')) {
        if (!item) continue
        const rel = item.replace(/\\/g, '/')
        if (seen.has(rel)) continue
        seen.add(rel)
        if (filter.matches(rel)) paths.push(rel)
      }
      return { paths, walkTruncated: res.stdoutTruncated }
    }

    const paths: string[] = []
    const queue: string[] = [root]
    let visited = 0
    let walkTruncated = false

    while (queue.length > 0) {
      if (signal.aborted) break
      const current = queue.shift()!
      let dirents
      try {
        dirents = await readdir(current, { withFileTypes: true })
      } catch {
        continue
      }
      for (const d of dirents) {
        visited += 1
        if (visited > MAX_IGNORED_WALK_ENTRIES) {
          walkTruncated = true
          break
        }
        if (d.name.toLowerCase() === '.git') continue
        const absChild = join(current, d.name)
        const rel = toPosix(relative(root, absChild))
        if (d.isDirectory()) {
          if (filter.isExcludedDir(rel, d.name, true)) continue
          queue.push(absChild)
          continue
        }
        if (!d.isFile()) continue
        if (filter.matches(rel)) paths.push(rel)
      }
      if (walkTruncated) break
    }
    return { paths, walkTruncated }
  }

  private async searchRegexByScanning(
    root: string,
    baseRegex: RegExp,
    opts: {
      wholeWord: boolean
      includeIgnored: boolean
      maxFiles: number
      maxMatchesPerFile: number
      maxTotalMatches: number
    },
    filter: GlobFilter,
    signal: AbortSignal,
    startedAt: number
  ): Promise<RepoContentSearchResult> {
    const { paths, walkTruncated } = await this.listCandidateFiles(
      root,
      opts.includeIgnored,
      filter,
      signal
    )
    if (signal.aborted) {
      return {
        files: [],
        totalFiles: 0,
        totalMatches: 0,
        truncated: false,
        durationMs: Date.now() - startedAt,
        canceled: true
      }
    }

    const files: RepoSearchFileResult[] = []
    let totalMatches = 0
    let truncated = walkTruncated
    const truncatedReasons = new Set<RepoSearchTruncatedReason>()
    if (walkTruncated) truncatedReasons.add('walk-limit')
    let nextIdx = 0

    const worker = async (): Promise<void> => {
      while (!signal.aborted) {
        if (files.length >= opts.maxFiles) {
          truncated = true
          truncatedReasons.add('max-files')
          return
        }
        if (totalMatches >= opts.maxTotalMatches) {
          truncated = true
          truncatedReasons.add('max-total-matches')
          return
        }
        const myIdx = nextIdx
        nextIdx += 1
        if (myIdx >= paths.length) return
        const relPath = paths[myIdx]

        let absPath: string
        try {
          absPath = resolveSafeRepoPath(root, relPath, {
            allowRoot: false,
            allowGitDir: false,
            followFinalSymlink: true
          })
        } catch {
          continue
        }

        let info
        try {
          info = await stat(absPath)
        } catch {
          continue
        }
        if (!info.isFile() || info.size > MAX_TEXT_BYTES) continue

        let buf: Buffer
        try {
          buf = await readFile(absPath)
        } catch {
          continue
        }
        if (signal.aborted) return
        if (looksBinaryBuffer(buf)) continue

        const decoded = decodeTextBuffer(buf)
        const lines = decoded.text.split(/\r?\n/)
        const fileMatches: RepoSearchMatch[] = []
        let fileTruncated = false
        const localRegex = new RegExp(baseRegex.source, baseRegex.flags)

        for (let i = 0; i < lines.length; i += 1) {
          if (signal.aborted) return
          const remainingFile = opts.maxMatchesPerFile - fileMatches.length
          const remainingGlobal = opts.maxTotalMatches - totalMatches
          if (remainingFile <= 0) {
            fileTruncated = true
            truncated = true
            truncatedReasons.add('max-per-file')
            break
          }
          if (remainingGlobal <= 0) {
            truncated = true
            truncatedReasons.add('max-total-matches')
            break
          }
          const lineMatches = findLineMatches(
            lines[i],
            i + 1,
            localRegex,
            opts.wholeWord,
            Math.min(remainingFile, remainingGlobal)
          )
          if (lineMatches.length > 0) {
            fileMatches.push(...lineMatches)
            totalMatches += lineMatches.length
          }
        }

        if (fileMatches.length > 0) {
          if (files.length >= opts.maxFiles) {
            truncated = true
            truncatedReasons.add('max-files')
            return
          }
          const { name, dir } = splitRelPath(relPath)
          files.push({
            relPath,
            name,
            dir,
            matches: fileMatches,
            totalMatches: fileMatches.length,
            truncated: fileTruncated,
            readOnly: decoded.encoding === 'non-utf8'
          })
        }
      }
    }

    const workers = Array.from(
      { length: Math.min(REGEX_READ_CONCURRENCY, Math.max(1, paths.length)) },
      () => worker()
    )
    await Promise.all(workers)

    files.sort((a, b) => a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: 'base' }))

    return {
      files,
      totalFiles: files.length,
      totalMatches,
      truncated,
      truncatedReasons: truncatedReasons.size > 0 ? Array.from(truncatedReasons) : undefined,
      limits: {
        maxFiles: opts.maxFiles,
        maxMatchesPerFile: opts.maxMatchesPerFile,
        maxTotalMatches: opts.maxTotalMatches
      },
      durationMs: Date.now() - startedAt
    }
  }

  async replaceInFiles(
    repoPath: string,
    request: RepoReplaceRequest
  ): Promise<RepoReplaceResult> {
    if (!request.query) {
      return { files: [], totalFilesChanged: 0, totalReplacements: 0, skippedFiles: 0 }
    }
    const caseSensitive = Boolean(request.caseSensitive)
    const wholeWord = Boolean(request.wholeWord)
    const useRegex = Boolean(request.useRegex)
    const { regex, error: regexError } = buildSearchRegex(request.query, caseSensitive, useRegex)
    if (!regex) {
      throw new Error(`INVALID_REGEX:${regexError || 'Invalid regular expression'}`)
    }

    const root = resolve(repoPath)
    const outcomes: RepoReplaceFileOutcome[] = []
    let totalFilesChanged = 0
    let totalReplacements = 0
    let skippedFiles = 0

    for (const target of request.targets) {
      const relPath = target.relPath.replace(/\\/g, '/').replace(/^\/+/, '')
      let absPath: string
      try {
        absPath = resolveSafeRepoPath(root, relPath, {
          allowRoot: false,
          allowGitDir: false,
          followFinalSymlink: true
        })
      } catch (err) {
        skippedFiles += 1
        outcomes.push({
          relPath,
          replacedCount: 0,
          skippedReason: 'error',
          message: err instanceof Error ? err.message : String(err)
        })
        continue
      }

      let info
      try {
        info = await stat(absPath)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        skippedFiles += 1
        outcomes.push({
          relPath,
          replacedCount: 0,
          skippedReason: code === 'ENOENT' ? 'not-found' : 'error',
          message: code === 'ENOENT' ? undefined : String(err)
        })
        continue
      }

      if (!info.isFile()) {
        skippedFiles += 1
        outcomes.push({ relPath, replacedCount: 0, skippedReason: 'error', message: 'Not a regular file' })
        continue
      }

      if (info.size > MAX_TEXT_BYTES) {
        skippedFiles += 1
        outcomes.push({ relPath, replacedCount: 0, skippedReason: 'too-large' })
        continue
      }

      if (target.expectedMtimeMs !== undefined && Math.abs(info.mtimeMs - target.expectedMtimeMs) > 2) {
        skippedFiles += 1
        outcomes.push({ relPath, replacedCount: 0, skippedReason: 'conflict' })
        continue
      }

      let buf: Buffer
      try {
        buf = await readFile(absPath)
      } catch (err) {
        skippedFiles += 1
        outcomes.push({
          relPath,
          replacedCount: 0,
          skippedReason: 'error',
          message: err instanceof Error ? err.message : String(err)
        })
        continue
      }

      if (looksBinaryBuffer(buf)) {
        skippedFiles += 1
        outcomes.push({ relPath, replacedCount: 0, skippedReason: 'binary' })
        continue
      }

      const encoding = detectTextEncoding(buf)
      if (encoding === 'non-utf8') {
        skippedFiles += 1
        outcomes.push({ relPath, replacedCount: 0, skippedReason: 'non-utf8' })
        continue
      }

      const decoded = decodeTextBuffer(buf)
      const localRegex = new RegExp(regex.source, regex.flags)
      const { next, count } = target.onlyMatch
        ? replaceSingleMatchInText(
            decoded.text,
            target.onlyMatch.line,
            target.onlyMatch.column,
            target.onlyMatch.length,
            localRegex,
            request.replacement,
            { wholeWord, useRegex }
          )
        : replaceAllInText(decoded.text, localRegex, request.replacement, { wholeWord, useRegex })

      if (count === 0) {
        skippedFiles += 1
        outcomes.push({ relPath, replacedCount: 0, skippedReason: 'no-match' })
        continue
      }

      const targetEncoding = encoding === 'utf-8-bom' ? 'utf-8-bom' : 'utf-8'
      await writeFile(absPath, encodeTextForDisk(next, targetEncoding))
      const afterInfo = await stat(absPath)
      totalFilesChanged += 1
      totalReplacements += count
      outcomes.push({
        relPath,
        replacedCount: count,
        mtimeMs: afterInfo.mtimeMs,
        size: afterInfo.size,
        lineCount: next.length === 0 ? 0 : next.split(/\r?\n/).length
      })
    }

    return {
      files: outcomes,
      totalFilesChanged,
      totalReplacements,
      skippedFiles
    }
  }
}
