import type { Config } from 'tailwindcss'

const config: Config = {
  darkMode: ['class', '[data-theme="dark"]'],
  content: ['./src/renderer/index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: {
          app: 'var(--bg-app)',
          rail: 'var(--bg-rail)',
          sidebar: 'var(--bg-sidebar)',
          surface: 'var(--bg-surface)',
          elevated: 'var(--bg-elevated)',
          hover: 'var(--bg-hover)',
          active: 'var(--bg-active)',
          selected: 'var(--bg-selected)'
        },
        fg: {
          primary: 'var(--fg-primary)',
          secondary: 'var(--fg-secondary)',
          muted: 'var(--fg-muted)',
          subtle: 'var(--fg-subtle)',
          inverse: 'var(--fg-inverse)'
        },
        border: {
          subtle: 'var(--border-subtle)',
          DEFAULT: 'var(--border-default)',
          strong: 'var(--border-strong)'
        },
        accent: {
          DEFAULT: 'var(--accent)',
          hover: 'var(--accent-hover)',
          soft: 'var(--accent-soft)',
          fg: 'var(--accent-fg)',
          /** Fill for accent buttons/badges that carry `text-accent-fg` */
          solid: 'var(--accent-solid)'
        },
        status: {
          added: 'var(--status-added)',
          addedBg: 'var(--status-added-bg)',
          modified: 'var(--status-modified)',
          modifiedBg: 'var(--status-modified-bg)',
          deleted: 'var(--status-deleted)',
          deletedBg: 'var(--status-deleted-bg)',
          deletedSolid: 'var(--status-deleted-solid)',
          renamed: 'var(--status-renamed)',
          renamedBg: 'var(--status-renamed-bg)',
          untracked: 'var(--status-untracked)',
          untrackedBg: 'var(--status-untracked-bg)',
          conflict: 'var(--status-conflict)',
          conflictBg: 'var(--status-conflict-bg)'
        }
      },
      fontFamily: {
        sans: ['var(--font-sans, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif)'],
        mono: ['var(--font-mono, "JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, "PingFang SC", "Microsoft YaHei UI", monospace)'],
        code: ['var(--font-code, "JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, "PingFang SC", "Microsoft YaHei UI", monospace)']
      },
      fontSize: {
        '2xs': ['calc(var(--ui-font-size, 13px) - 2px)', { lineHeight: '1.45' }],
        xs: ['calc(var(--ui-font-size, 13px) - 1px)', { lineHeight: '1.48' }],
        sm: ['var(--ui-font-size, 13px)', { lineHeight: '1.5' }],
        base: ['calc(var(--ui-font-size, 13px) + 1px)', { lineHeight: '1.5' }]
      },
      boxShadow: {
        popover: 'var(--shadow-popover)',
        modal: 'var(--shadow-modal)'
      }
    }
  },
  plugins: []
}

export default config
