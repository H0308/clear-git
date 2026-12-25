import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const API_BASE = 'https://api.github.com'

function readPackageVersion() {
  const pkgPath = path.resolve(process.cwd(), 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'))
  if (!pkg.version || typeof pkg.version !== 'string') {
    throw new Error('Missing valid "version" in package.json')
  }
  return pkg.version.trim()
}

function readTextIfExists(relPath) {
  const absPath = path.resolve(process.cwd(), relPath)
  if (!fs.existsSync(absPath)) return null
  const content = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '').trim()
  return content.length > 0 ? content : null
}

function extractChangelogSection(version) {
  const content = readTextIfExists('CHANGELOG.md')
  if (!content) return null

  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const headingRe = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$|[-–—(])`, 'i')
  const lines = content.split(/\r?\n/)

  let startIdx = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (headingRe.test(lines[i])) {
      startIdx = i + 1
      break
    }
  }
  if (startIdx === -1) return null

  const sectionLines = []
  for (let i = startIdx; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break
    sectionLines.push(lines[i])
  }

  const body = sectionLines.join('\n').trim()
  return body.length > 0 ? body : null
}

function readAnnotatedTagMessage(tag) {
  try {
    const objType = execFileSync('git', ['cat-file', '-t', tag], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    if (objType !== 'tag') return null

    const message = execFileSync('git', ['tag', '-l', '--format=%(contents)', tag], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    return message.length > 0 ? message : null
  } catch {
    return null
  }
}

function resolveReleaseNotes(version, tag) {
  const explicitFile = (process.env.RELEASE_NOTES_FILE || '').trim()
  if (explicitFile) {
    const absPath = path.resolve(process.cwd(), explicitFile)
    if (!fs.existsSync(absPath)) {
      throw new Error(`Specified release notes file not found: ${explicitFile}`)
    }
    const content = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '').trim()
    if (!content) {
      throw new Error(`Specified release notes file is empty: ${explicitFile}`)
    }
    return { source: explicitFile, body: content }
  }

  const candidates = [
    `release-notes/${tag}.md`,
    `release-notes/${version}.md`,
    'RELEASE_NOTES.md'
  ]
  for (const relPath of candidates) {
    const content = readTextIfExists(relPath)
    if (content) {
      return { source: relPath, body: content }
    }
  }

  const changelogBody = extractChangelogSection(version)
  if (changelogBody) {
    return { source: `CHANGELOG.md (${tag})`, body: changelogBody }
  }

  const tagBody = readAnnotatedTagMessage(tag)
  if (tagBody) {
    return { source: `git annotated tag (${tag})`, body: tagBody }
  }

  return { source: null, body: null }
}

async function githubApi(endpoint, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`GitHub API ${method} ${endpoint} failed (${res.status}): ${text}`)
  }
  if (res.status === 204) return null
  return res.json()
}

async function findAllReleasesByTag(repo, tag, token) {
  const matches = []
  for (let page = 1; page <= 5; page += 1) {
    const releases = await githubApi(`/repos/${repo}/releases?per_page=100&page=${page}`, { token })
    if (!Array.isArray(releases) || releases.length === 0) break
    for (const r of releases) {
      if (r.tag_name === tag) matches.push(r)
    }
    if (releases.length < 100) break
  }
  return matches
}

async function findCanonicalRelease(repo, tag, token) {
  const matches = await findAllReleasesByTag(repo, tag, token)
  if (matches.length === 0) return null
  // Prefer an already-published release over stray drafts with the same tag_name
  return matches.find((r) => !r.draft) || matches[0]
}

async function main() {
  const mode = process.argv[2] || 'preview'
  const version = readPackageVersion()
  const tag = `v${version}`
  const prerelease = version.includes('-')

  if (mode === 'preview') {
    const { source, body } = resolveReleaseNotes(version, tag)
    console.log(`Target tag: ${tag} (prerelease: ${prerelease})`)
    if (source && body) {
      console.log(`Matched release notes source: ${source}\n`)
      console.log(body)
    } else {
      console.log('No local release notes found; GitHub auto-generated notes will be used.')
    }
    return
  }

  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  const repo = process.env.GITHUB_REPOSITORY
  if (!token) throw new Error('Missing GH_TOKEN or GITHUB_TOKEN')
  if (!repo) throw new Error('Missing GITHUB_REPOSITORY')

  if (mode === 'prepare') {
    const eventName = process.env.GITHUB_EVENT_NAME || ''
    const refName = process.env.GITHUB_REF_NAME || ''
    if (eventName === 'push' && refName && refName !== tag) {
      throw new Error(
        `Git tag "${refName}" does not match package.json version "${version}" (expected "${tag}").`
      )
    }

    const { source, body } = resolveReleaseNotes(version, tag)
    if (source) {
      console.log(`Using local release notes from: ${source}`)
    } else {
      console.log('No local release notes found; falling back to GitHub auto-generated notes.')
    }

    const matches = await findAllReleasesByTag(repo, tag, token)
    const existing = matches.find((r) => !r.draft) || matches[0] || null
    const releaseTitle = `ClearGit ${tag}`

    // Clean up any duplicate draft releases sharing the same tag_name (prevents 422 already_exists)
    if (existing && matches.length > 1) {
      for (const extra of matches) {
        if (extra.id !== existing.id && extra.draft) {
          console.log(`Removing duplicate draft release for ${tag} (id=${extra.id})...`)
          await githubApi(`/repos/${repo}/releases/${extra.id}`, {
            method: 'DELETE',
            token
          })
        }
      }
    }

    if (existing) {
      const payload = {
        name: releaseTitle,
        draft: existing.draft,
        prerelease,
        ...(body ? { body } : {})
      }
      await githubApi(`/repos/${repo}/releases/${existing.id}`, {
        method: 'PATCH',
        token,
        body: payload
      })
      console.log(`Updated existing GitHub Release ${tag} (id=${existing.id}, draft=${existing.draft}).`)
    } else {
      const payload = {
        tag_name: tag,
        ...(process.env.GITHUB_SHA ? { target_commitish: process.env.GITHUB_SHA } : {}),
        name: releaseTitle,
        draft: true,
        prerelease,
        ...(body
          ? { body, generate_release_notes: false }
          : { generate_release_notes: true })
      }
      const created = await githubApi(`/repos/${repo}/releases`, {
        method: 'POST',
        token,
        body: payload
      })
      console.log(`Created draft GitHub Release ${tag} (id=${created.id}).`)
    }
    return
  }

  if (mode === 'publish') {
    const existing = await findCanonicalRelease(repo, tag, token)
    if (!existing) {
      throw new Error(`Could not find GitHub Release for tag "${tag}" to publish.`)
    }
    if (!existing.draft) {
      console.log(`GitHub Release ${tag} is already published.`)
      return
    }
    await githubApi(`/repos/${repo}/releases/${existing.id}`, {
      method: 'PATCH',
      token,
      body: {
        draft: false,
        prerelease
      }
    })
    console.log(`Published GitHub Release ${tag} (id=${existing.id}).`)
    return
  }

  if (mode === 'upload') {
    const fileArgs = process.argv.slice(3).filter(Boolean)
    if (fileArgs.length === 0) {
      throw new Error('Expected one or more file paths to upload.')
    }
    const existing = await findCanonicalRelease(repo, tag, token)
    if (!existing) {
      throw new Error(`Could not find GitHub Release for tag "${tag}" to upload assets.`)
    }

    const existingAssets = await githubApi(`/repos/${repo}/releases/${existing.id}/assets?per_page=100`, {
      token
    })
    const uploadBase = String(existing.upload_url || '').replace(/\{[^}]*\}$/, '')
    if (!uploadBase) {
      throw new Error(`Release "${tag}" did not include an upload_url.`)
    }

    for (const relOrAbs of fileArgs) {
      const absPath = path.resolve(process.cwd(), relOrAbs)
      if (!fs.existsSync(absPath)) {
        throw new Error(`Asset file not found: ${relOrAbs}`)
      }
      const fileName = path.basename(absPath)
      const prev = Array.isArray(existingAssets)
        ? existingAssets.find((a) => a.name === fileName)
        : null
      if (prev) {
        await fetch(`${API_BASE}/repos/${repo}/releases/assets/${prev.id}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28'
          }
        })
      }

      const data = fs.readFileSync(absPath)
      const contentType = fileName.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream'
      const uploadRes = await fetch(`${uploadBase}?name=${encodeURIComponent(fileName)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': contentType,
          'Content-Length': String(data.length)
        },
        body: data
      })
      if (!uploadRes.ok) {
        const errText = await uploadRes.text()
        throw new Error(`Failed uploading "${fileName}" (${uploadRes.status}): ${errText}`)
      }
      console.log(`Uploaded release asset: ${fileName} (${data.length} bytes)`)
    }
    return
  }

  throw new Error(`Unknown mode "${mode}". Expected one of: preview, prepare, publish, upload`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
