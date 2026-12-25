import { cn } from '@renderer/utils/cn'

/**
 * Exact vector mark from src/renderer/assets/brand/mark.svg.
 * Uses `currentColor` so it adapts cleanly to light/dark themes and user accent colors.
 */
export function ClearGitMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="currentColor"
      role="img"
      aria-label="ClearGit"
      className={cn('shrink-0', className)}
    >
      <path d="M25.5 4.25h-8.75C10.26 4.25 5 9.51 5 16s5.26 11.75 11.75 11.75h8.75v-3.5h-8.75a8.25 8.25 0 0 1 0-16.5h8.75z" />
      <path d="M6.3 19.75h2.03c1.74 0 2.43-.48 3.55-1.6l1.27-1.27c1.92-1.92 3.04-2.63 5.75-2.63h2.35v3.5H18.9c-1.5 0-2.02.42-3.28 1.68l-1.27 1.27c-1.87 1.87-3.44 2.55-6.02 2.55H7.7z" />
      <path d="M25.5 2.75a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 1 0 0-6.5zm-4.25 10a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 1 0 0-6.5zm4.25 10a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 1 0 0-6.5z" />
    </svg>
  )
}
