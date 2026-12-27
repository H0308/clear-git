import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useI18n } from '@renderer/hooks/useI18n'

export function DialogCloseButton({
  disabled = false,
  runInBackground = false
}: {
  disabled?: boolean
  runInBackground?: boolean
}) {
  const { t } = useI18n()
  const label = runInBackground ? t.modals.runInBackground : t.modals.close

  return (
    <Dialog.Close asChild>
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted enabled:hover:bg-bg-hover enabled:hover:text-fg-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </Dialog.Close>
  )
}
