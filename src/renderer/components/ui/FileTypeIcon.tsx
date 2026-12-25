import React from 'react'
import { cn } from '@renderer/utils/cn'

interface FileIconProps {
  name: string
  className?: string
}

interface FolderIconProps {
  name: string
  open?: boolean
  className?: string
}

function BadgeGlyph({
  bg,
  fg = '#ffffff',
  label,
  fontSize = 6.6,
  className
}: {
  bg: string
  fg?: string
  label: string
  fontSize?: number
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn('h-4 w-4 shrink-0', className)}
      aria-hidden="true"
    >
      <rect x="1.25" y="1.75" width="13.5" height="12.5" rx="3" fill={bg} />
      <text
        x="8"
        y="10.4"
        textAnchor="middle"
        fill={fg}
        fontSize={fontSize}
        fontWeight="750"
        fontFamily="Inter, 'Segoe UI', system-ui, sans-serif"
        letterSpacing="-0.3"
      >
        {label}
      </text>
    </svg>
  )
}

function SoftDocIcon({
  color,
  lines = true,
  className
}: {
  color: string
  lines?: boolean
  className?: string
}) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true">
      <path
        d="M3.5 2.25A1.25 1.25 0 0 1 4.75 1h4.6L13 4.65v9.1A1.25 1.25 0 0 1 11.75 15h-7A1.25 1.25 0 0 1 3.5 13.75v-11.5Z"
        fill={color}
        fillOpacity="0.13"
        stroke={color}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M9.2 1.2V4.8h3.6" stroke={color} strokeWidth="1.2" strokeLinejoin="round" />
      {lines && (
        <>
          <path d="M5.6 8h4.8M5.6 10.6h3.4" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
        </>
      )}
    </svg>
  )
}

/**
 * Crisp 16x16 designer file-type icon system (Catppuccin / Material / IntelliJ New UI inspired).
 * High contrast on both dark and light surfaces, zero external dependencies.
 */
export const FileTypeIcon = React.memo(function FileTypeIcon({ name, className }: FileIconProps) {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? name
  const lower = base.toLowerCase()
  const dotIdx = lower.lastIndexOf('.')
  const ext = dotIdx > 0 ? lower.slice(dotIdx) : ''
  const cls = cn('h-4 w-4 shrink-0', className)

  // Special filenames first
  if (lower === '.gitignore' || lower === '.gitattributes' || lower === '.gitmodules') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M14.3 7.3 8.7 1.7a1 1 0 0 0-1.4 0L5.9 3.1l1.75 1.75a1.2 1.2 0 0 1 1.5 1.5l1.7 1.7a1.2 1.2 0 1 1-.72.68L8.55 7.15v4.2a1.2 1.2 0 1 1-1 0V7a1.2 1.2 0 0 1-.65-1.56L5.18 3.72 1.7 7.2a1 1 0 0 0 0 1.4l5.6 5.6a1 1 0 0 0 1.4 0l5.6-5.6a1 1 0 0 0 0-1.3Z"
          fill="#f05033"
        />
      </svg>
    )
  }

  if (lower === 'cmakelists.txt' || ext === '.cmake') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path d="M8 1.6 1.8 13.8l6.7-5.6L8 1.6Z" fill="#3b82f6" />
        <path d="M8 1.6 14.2 13.8 8.8 11.4 8 1.6Z" fill="#ef4444" />
        <path d="M1.8 13.8h12.4l-5.4-2.4-7 2.4Z" fill="#22c55e" />
      </svg>
    )
  }

  if (lower === 'dockerfile' || lower.startsWith('dockerfile.') || lower.startsWith('docker-compose')) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <rect x="4" y="4.5" width="2.4" height="2.2" rx="0.5" fill="#0ea5e9" />
        <rect x="7" y="4.5" width="2.4" height="2.2" rx="0.5" fill="#0ea5e9" />
        <rect x="7" y="1.8" width="2.4" height="2.2" rx="0.5" fill="#38bdf8" />
        <rect x="1.5" y="7.2" width="2.4" height="2.2" rx="0.5" fill="#0ea5e9" />
        <rect x="4.3" y="7.2" width="2.4" height="2.2" rx="0.5" fill="#0ea5e9" />
        <rect x="7.1" y="7.2" width="2.4" height="2.2" rx="0.5" fill="#0ea5e9" />
        <rect x="9.9" y="7.2" width="2.4" height="2.2" rx="0.5" fill="#0ea5e9" />
        <path
          d="M1.3 10.3h11.8c.9 0 1.6-.4 1.9-1.1-.4-.3-1.2-.3-1.6 0-.2-.7-.7-1.1-1.3-1.2v2.3H1.3c.2 2.4 2.1 3.9 5.3 3.9 3.6 0 6.2-1.6 7.4-4.2"
          fill="#0284c7"
        />
      </svg>
    )
  }

  if (lower === 'package.json') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M8 1.5 13.8 4.7v6.6L8 14.5l-5.8-3.2V4.7L8 1.5Z"
          fill="#10b981"
          fillOpacity="0.16"
          stroke="#10b981"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path d="M2.3 4.8 8 8l5.7-3.2M8 8v6.4" stroke="#10b981" strokeWidth="1.2" />
      </svg>
    )
  }

  if (lower === 'license' || lower === 'licence' || lower.startsWith('license.')) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M8 1.5 13.2 3.6v4c0 3.3-2.2 5.7-5.2 6.9-3-1.2-5.2-3.6-5.2-6.9v-4L8 1.5Z"
          fill="#d97706"
          fillOpacity="0.15"
          stroke="#d97706"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="m5.8 8.1 1.5 1.5 3-3.1"
          stroke="#d97706"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  if (
    ext === '.lock' ||
    lower === 'pnpm-lock.yaml' ||
    lower === 'package-lock.json' ||
    lower === 'yarn.lock' ||
    lower === 'cargo.lock'
  ) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <rect
          x="3"
          y="7"
          width="10"
          height="7.2"
          rx="2"
          fill="#94a3b8"
          fillOpacity="0.18"
          stroke="#94a3b8"
          strokeWidth="1.25"
        />
        <path
          d="M5.2 7V5.1a2.8 2.8 0 0 1 5.6 0V7"
          stroke="#94a3b8"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <circle cx="8" cy="10.5" r="1" fill="#94a3b8" />
      </svg>
    )
  }

  if (lower.startsWith('.env') || ext === '.ini' || ext === '.cfg' || ext === '.conf' || ext === '.toml') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"
          stroke="#64748b"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <circle cx="5.5" cy="4.5" r="1.5" fill="#14b8a6" />
        <circle cx="10.5" cy="8" r="1.5" fill="#14b8a6" />
        <circle cx="6.5" cy="11.5" r="1.5" fill="#14b8a6" />
      </svg>
    )
  }

  // C++ / C / Headers (crystal-clear blue vs violet differentiation!)
  if (ext === '.cpp' || ext === '.cc' || ext === '.cxx' || ext === '.c++') {
    return <BadgeGlyph bg="#2563eb" label="C+" fontSize={6.5} className={className} />
  }
  if (ext === '.h' || ext === '.hpp' || ext === '.hh' || ext === '.hxx' || ext === '.inl') {
    return <BadgeGlyph bg="#7c3aed" label="H" fontSize={8.2} className={className} />
  }
  if (ext === '.c') {
    return <BadgeGlyph bg="#0284c7" label="C" fontSize={8.2} className={className} />
  }

  // TypeScript / JavaScript / React
  if (ext === '.ts' || ext === '.mts' || ext === '.cts') {
    return <BadgeGlyph bg="#3178c6" label="TS" fontSize={6.8} className={className} />
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return <BadgeGlyph bg="#eab308" fg="#18181b" label="JS" fontSize={6.8} className={className} />
  }
  if (ext === '.tsx' || ext === '.jsx') {
    const color = ext === '.tsx' ? '#0ea5e9' : '#f59e0b'
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <circle cx="8" cy="8" r="1.45" fill={color} />
        <ellipse cx="8" cy="8" rx="6.3" ry="2.4" stroke={color} strokeWidth="1.1" />
        <ellipse
          cx="8"
          cy="8"
          rx="6.3"
          ry="2.4"
          transform="rotate(60 8 8)"
          stroke={color}
          strokeWidth="1.1"
        />
        <ellipse
          cx="8"
          cy="8"
          rx="6.3"
          ry="2.4"
          transform="rotate(120 8 8)"
          stroke={color}
          strokeWidth="1.1"
        />
      </svg>
    )
  }

  // Vue
  if (ext === '.vue') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path d="M1.5 2.5h3.1L8 8.4l3.4-5.9h3.1L8 13.8 1.5 2.5Z" fill="#10b981" />
        <path d="M4.6 2.5h2.3L8 4.5l1.1-2h2.3L8 8.4 4.6 2.5Z" fill="#065f46" />
      </svg>
    )
  }

  // JSON / YAML
  if (ext === '.json' || ext === '.jsonc') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M5.6 2.5C4.3 2.5 3.8 3.2 3.8 4.4v1.7c0 .9-.4 1.6-1.3 1.9.9.3 1.3 1 1.3 1.9v1.7c0 1.2.5 1.9 1.8 1.9"
          stroke="#f59e0b"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M10.4 2.5c1.3 0 1.8.7 1.8 1.9v1.7c0 .9.4 1.6 1.3 1.9-.9.3-1.3 1-1.3 1.9v1.7c0 1.2-.5 1.9-1.8 1.9"
          stroke="#f59e0b"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="8" cy="8" r="1.05" fill="#f59e0b" />
      </svg>
    )
  }

  if (ext === '.yml' || ext === '.yaml') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M2.5 3.8h4.2M2.5 8h2.8M2.5 12.2h3.5"
          stroke="#ef4444"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M8.5 3.8h5M7.2 8h6.3M8 12.2h5.5"
          stroke="#94a3b8"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // Markdown
  if (ext === '.md' || ext === '.mdx' || ext === '.markdown') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <rect
          x="1.25"
          y="2.75"
          width="13.5"
          height="10.5"
          rx="2.3"
          fill="#6366f1"
          fillOpacity="0.14"
          stroke="#6366f1"
          strokeWidth="1.2"
        />
        <path
          d="M3.6 10.4V5.7l2 2.4 2-2.4v4.7M11.3 5.8v4.3m0 0-1.4-1.5m1.4 1.5 1.4-1.5"
          stroke="#6366f1"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // CSS / SCSS / Less
  if (ext === '.css') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M6.2 2.5 4.8 13.5M11.2 2.5 9.8 13.5M2.6 5.8h10.8M2.2 10.2h10.8"
          stroke="#0ea5e9"
          strokeWidth="1.55"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (ext === '.scss' || ext === '.sass' || ext === '.less') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M6.2 2.5 4.8 13.5M11.2 2.5 9.8 13.5M2.6 5.8h10.8M2.2 10.2h10.8"
          stroke={ext === '.less' ? '#6366f1' : '#ec4899'}
          strokeWidth="1.55"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // HTML / XML / XAML / RC / Project files
  if (ext === '.html' || ext === '.htm') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M5.6 4.2 2 8l3.6 3.8M10.4 4.2 14 8l-3.6 3.8"
          stroke="#f97316"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  if (
    ext === '.xml' ||
    ext === '.xaml' ||
    ext === '.plist' ||
    ext === '.manifest' ||
    ext === '.rc' ||
    ext === '.vcxproj' ||
    ext === '.csproj' ||
    ext === '.sln'
  ) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M4.8 4.6 1.8 8l3 3.4M11.2 4.6 14.2 8l-3 3.4M9.1 3.3 6.9 12.7"
          stroke="#ea580c"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // SVG vector icon
  if (ext === '.svg') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path d="M3 12.5C3 7.5 13 8.5 13 3.5" stroke="#a855f7" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="3" cy="12.5" r="1.7" fill="#a855f7" />
        <circle cx="13" cy="3.5" r="1.7" fill="#ec4899" />
        <circle cx="8" cy="8" r="1.5" fill="#ffffff" stroke="#a855f7" strokeWidth="1.2" />
      </svg>
    )
  }

  // Python
  if (ext === '.py' || ext === '.pyw' || ext === '.pyi') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M7.9 1.6c-2.6 0-2.4 1.1-2.4 1.1v1.7h2.5v.6H4.1S1.8 4.8 1.8 7.6s2 2.7 2 2.7h1.2V8.8s-.1-1.6 1.6-1.6h2.7s1.5 0 1.5-1.5V3.1s.2-1.5-2.9-1.5ZM6.5 2.7a.55.55 0 1 1 0 1.1.55.55 0 0 1 0-1.1Z"
          fill="#3b82f6"
        />
        <path
          d="M8.1 14.4c2.6 0 2.4-1.1 2.4-1.1v-1.7H8V11h3.9s2.3.2 2.3-2.6-2-2.7-2-2.7H11v1.5s.1 1.6-1.6 1.6H6.7s-1.5 0-1.5 1.5v2.6s-.2 1.5 2.9 1.5Zm1.4-1.1a.55.55 0 1 1 0-1.1.55.55 0 0 1 0 1.1Z"
          fill="#eab308"
        />
      </svg>
    )
  }

  // Go / Rust / Java / Kotlin / C# / Swift / Dart / Ruby / PHP
  if (ext === '.go') return <BadgeGlyph bg="#06b6d4" label="GO" fontSize={6.5} className={className} />
  if (ext === '.rs') return <BadgeGlyph bg="#ea580c" label="RS" fontSize={6.6} className={className} />
  if (ext === '.java') return <BadgeGlyph bg="#dc2626" label="JV" fontSize={6.6} className={className} />
  if (ext === '.kt' || ext === '.kts')
    return <BadgeGlyph bg="#9333ea" label="KT" fontSize={6.6} className={className} />
  if (ext === '.cs') return <BadgeGlyph bg="#6d28d9" label="C#" fontSize={6.6} className={className} />
  if (ext === '.swift') return <BadgeGlyph bg="#f97316" label="SW" fontSize={6.2} className={className} />
  if (ext === '.dart') return <BadgeGlyph bg="#0284c7" label="DT" fontSize={6.6} className={className} />
  if (ext === '.rb') return <BadgeGlyph bg="#e11d48" label="RB" fontSize={6.6} className={className} />
  if (ext === '.php') return <BadgeGlyph bg="#6366f1" label="PHP" fontSize={5.4} className={className} />

  // Shell / PowerShell / Batch
  if (ext === '.sh' || ext === '.bash' || ext === '.zsh' || ext === '.ps1' || ext === '.bat' || ext === '.cmd') {
    const accent = ext === '.ps1' ? '#2563eb' : '#10b981'
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <rect
          x="1.5"
          y="2.5"
          width="13"
          height="11"
          rx="2.3"
          fill={accent}
          fillOpacity="0.14"
          stroke={accent}
          strokeWidth="1.2"
        />
        <path
          d="m4.5 6.2 2.3 1.8-2.3 1.8M8 10h3.3"
          stroke={accent}
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // SQL / Databases
  if (ext === '.sql' || ext === '.sqlite' || ext === '.db') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <ellipse
          cx="8"
          cy="3.8"
          rx="5"
          ry="2"
          fill="#06b6d4"
          fillOpacity="0.2"
          stroke="#06b6d4"
          strokeWidth="1.2"
        />
        <path
          d="M3 3.8v8.4c0 1.1 2.2 2 5 2s5-.9 5-2V3.8"
          stroke="#06b6d4"
          strokeWidth="1.2"
        />
        <path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" stroke="#06b6d4" strokeWidth="1.15" />
      </svg>
    )
  }

  // Raster images
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp'].includes(ext)) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <rect
          x="1.5"
          y="2.25"
          width="13"
          height="11.5"
          rx="2.3"
          fill="#10b981"
          fillOpacity="0.13"
          stroke="#10b981"
          strokeWidth="1.2"
        />
        <circle cx="5.4" cy="5.8" r="1.2" fill="#10b981" />
        <path
          d="m2.3 12.2 3.3-3.4 2.3 2.1 2.5-2.9 3.3 4.2"
          stroke="#10b981"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // PDF
  if (ext === '.pdf') {
    return <BadgeGlyph bg="#ef4444" label="PDF" fontSize={5.4} className={className} />
  }

  // Fonts
  if (['.ttf', '.otf', '.woff', '.woff2'].includes(ext)) {
    return <BadgeGlyph bg="#8b5cf6" label="Aa" fontSize={6.8} className={className} />
  }

  // Text / Logs
  if (ext === '.txt' || ext === '.log') {
    return <SoftDocIcon color="#64748b" lines className={className} />
  }

  // Default sleek two-tone document
  return <SoftDocIcon color="#7c8598" lines={false} className={className} />
})

function resolveFolderColor(name: string): string {
  const lower = name.toLowerCase()
  if (['src', 'source', 'app', 'core', 'main', 'renderer'].includes(lower)) return '#6366f1'
  if (['components', 'ui', 'views', 'pages', 'layouts', 'layout', 'widgets'].includes(lower))
    return '#0ea5e9'
  if (['assets', 'images', 'img', 'icons', 'public', 'static', 'resources', 'brand'].includes(lower))
    return '#10b981'
  if (['docs', 'doc', 'guide', 'guides'].includes(lower)) return '#8b5cf6'
  if (['test', 'tests', '__tests__', 'spec', 'scripts', 'tools'].includes(lower)) return '#f59e0b'
  if (['.github', '.vscode', 'config', 'configs', 'shared', 'types', 'include'].includes(lower))
    return '#64748b'
  if (['node_modules', 'dist', 'out', 'build', 'target', '.sandbox'].includes(lower)) return '#94a3b8'
  return '#7c8598'
}

/**
 * Sleek two-tone folder icon with semantic tint and distinct open/closed geometry.
 */
export const FolderTypeIcon = React.memo(function FolderTypeIcon({
  name,
  open = false,
  className
}: FolderIconProps) {
  const color = resolveFolderColor(name)
  const cls = cn('h-4 w-4 shrink-0', className)

  if (open) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
        <path
          d="M1.75 4.25A1.5 1.5 0 0 1 3.25 2.75h3.1l1.4 1.5h4.75a1.5 1.5 0 0 1 1.5 1.5V7H3.3L1.75 12.4V4.25Z"
          fill={color}
          fillOpacity="0.16"
          stroke={color}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M2.9 6.8h11.3a.8.8 0 0 1 .77 1.02l-1.3 4.55a1.25 1.25 0 0 1-1.2.88H2.55a.8.8 0 0 1-.77-1.02l1.12-5.43Z"
          fill={color}
          fillOpacity="0.28"
          stroke={color}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 16 16" fill="none" className={cls} aria-hidden="true">
      <path
        d="M1.75 4.25A1.5 1.5 0 0 1 3.25 2.75h3.05l1.45 1.5h5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-7.5Z"
        fill={color}
        fillOpacity="0.2"
        stroke={color}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  )
})
