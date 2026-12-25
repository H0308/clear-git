import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

const ROOT = process.cwd()
const FOOTER_MAGIC = Buffer.from('CGZIP001', 'ascii')

function parseArgs(argv) {
  let outDir = null
  let skipElectronBuilder = false
  let skipPortable = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out' && argv[i + 1]) {
      outDir = argv[i + 1]
      i += 1
    } else if (arg === '--skip-electron-builder') {
      skipElectronBuilder = true
    } else if (arg === '--skip-portable') {
      skipPortable = true
    }
  }
  return { outDir, skipElectronBuilder, skipPortable }
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))
  return String(pkg.version || '0.1.0').trim()
}

function runCommand(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32' && (cmd === 'pnpm' || cmd.endsWith('.cmd')),
    ...options
  })
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${cmd} ${args.join(' ')}`)
  }
}

function ensureAppUpdateYml(unpackedDir) {
  const resourcesDir = path.join(unpackedDir, 'resources')
  fs.mkdirSync(resourcesDir, { recursive: true })
  const updateYmlPath = path.join(resourcesDir, 'app-update.yml')
  if (!fs.existsSync(updateYmlPath)) {
    const content = [
      'owner: H0308',
      'repo: clear-git',
      'provider: github',
      'releaseType: release',
      'updaterCacheDirName: cleargit-updater'
    ].join('\n')
    fs.writeFileSync(updateYmlPath, content, 'utf-8')
  }
}

function createPayloadZip(unpackedDir, zipPath, version) {
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath)
  }

  // Write temporary installer-meta.txt inside a staging copy? No, add it directly via .NET ZipFile API
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = $env:CG_ZIP_SRC
$dst = $env:CG_ZIP_DST
$ver = $env:CG_ZIP_VER
if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory($src, $dst, [System.IO.Compression.CompressionLevel]::Optimal, $false)
$archive = [System.IO.Compression.ZipFile]::Open($dst, [System.IO.Compression.ZipArchiveMode]::Update)
try {
  $entry = $archive.CreateEntry('installer-meta.txt', [System.IO.Compression.CompressionLevel]::Optimal)
  $writer = New-Object System.IO.StreamWriter($entry.Open(), [System.Text.Encoding]::UTF8)
  try { $writer.Write($ver) } finally { $writer.Dispose() }
} finally {
  $archive.Dispose()
}
`
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      CG_ZIP_SRC: unpackedDir,
      CG_ZIP_DST: zipPath,
      CG_ZIP_VER: version
    }
  })
}

function assembleInstaller(stubExePath, payloadZipPath, outputExePath) {
  const stubStat = fs.statSync(stubExePath)
  const payloadOffset = BigInt(stubStat.size)

  const footer = Buffer.alloc(16)
  FOOTER_MAGIC.copy(footer, 0)
  footer.writeBigInt64LE(payloadOffset, 8)

  if (fs.existsSync(outputExePath)) {
    fs.unlinkSync(outputExePath)
  }

  const outFd = fs.openSync(outputExePath, 'w')
  const copyIntoOut = (srcPath) => {
    const inFd = fs.openSync(srcPath, 'r')
    const buf = Buffer.allocUnsafe(1024 * 1024)
    try {
      while (true) {
        const read = fs.readSync(inFd, buf, 0, buf.length, null)
        if (read <= 0) break
        fs.writeSync(outFd, buf, 0, read)
      }
    } finally {
      fs.closeSync(inFd)
    }
  }

  try {
    copyIntoOut(stubExePath)
    copyIntoOut(payloadZipPath)
    fs.writeSync(outFd, footer, 0, footer.length)
  } finally {
    fs.closeSync(outFd)
  }
}

function computeSha512Base64(filePath) {
  const hash = crypto.createHash('sha512')
  const fd = fs.openSync(filePath, 'r')
  const buf = Buffer.allocUnsafe(1024 * 1024)
  try {
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null)
      if (read <= 0) break
      hash.update(buf.subarray(0, read))
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('base64')
}

function writeLatestYml(outDir, setupFileName, setupFilePath, version) {
  const stat = fs.statSync(setupFilePath)
  const sha512 = computeSha512Base64(setupFilePath)
  const releaseDate = new Date().toISOString()
  const yml = [
    `version: ${version}`,
    'files:',
    `  - url: ${setupFileName}`,
    `    sha512: ${sha512}`,
    `    size: ${stat.size}`,
    `path: ${setupFileName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${releaseDate}'`,
    ''
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'latest.yml'), yml, 'utf-8')
}

function main() {
  if (process.platform !== 'win32') {
    throw new Error('scripts/build-win-installer.mjs must be run on Windows.')
  }

  const { outDir: outDirArg, skipElectronBuilder, skipPortable } = parseArgs(process.argv.slice(2))
  const version = readPackageVersion()
  const outRel = outDirArg || path.join('release', version)
  const outDir = path.resolve(ROOT, outRel)

  if (!skipElectronBuilder) {
    const targets = skipPortable ? ['dir'] : ['dir', 'portable']
    console.log(`[win-installer] Packaging Electron app (${targets.join(', ')}) -> ${outRel}`)
    runCommand(
      'pnpm',
      [
        'exec',
        'electron-builder',
        '--win',
        ...targets,
        '--x64',
        '--publish',
        'never',
        `--config.directories.output=${outRel.replace(/\\/g, '/')}`
      ],
      {
        env: {
          ...process.env,
          CSC_IDENTITY_AUTO_DISCOVERY: 'false'
        }
      }
    )
  }

  const unpackedDir = path.join(outDir, 'win-unpacked')
  if (!fs.existsSync(unpackedDir)) {
    throw new Error(`Expected win-unpacked directory not found: ${unpackedDir}`)
  }

  ensureAppUpdateYml(unpackedDir)

  console.log('[win-installer] Compiling custom WPF setup stub...')
  const csprojPath = path.join(ROOT, 'installer', 'win', 'ClearGitSetup.csproj')
  runCommand('dotnet', ['build', csprojPath, '-c', 'Release', `-p:Version=${version}`, '-v', 'minimal'])

  const stubExePath = path.join(ROOT, 'installer', 'win', 'bin', 'Release', 'net48', 'ClearGitSetup.exe')
  if (!fs.existsSync(stubExePath)) {
    throw new Error(`Compiled installer stub not found: ${stubExePath}`)
  }

  const payloadZipPath = path.join(outDir, `.payload-${version}.zip`)
  const setupFileName = `ClearGit-Setup-${version}-win-x64.exe`
  const setupFilePath = path.join(outDir, setupFileName)

  console.log('[win-installer] Compressing application payload...')
  createPayloadZip(unpackedDir, payloadZipPath, version)

  console.log(`[win-installer] Assembling ${setupFileName}...`)
  assembleInstaller(stubExePath, payloadZipPath, setupFilePath)
  fs.unlinkSync(payloadZipPath)

  console.log('[win-installer] Writing latest.yml for auto-updater...')
  writeLatestYml(outDir, setupFileName, setupFilePath, version)

  const sizeMb = (fs.statSync(setupFilePath).size / (1024 * 1024)).toFixed(2)
  console.log(`[win-installer] Done: ${setupFilePath} (${sizeMb} MB)`)
}

main()
