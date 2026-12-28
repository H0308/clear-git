import { Copy } from 'lucide-react'
import { Button } from '@renderer/components/ui/primitives'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAppStore } from '@renderer/stores/appStore'

export function CopyAiReplyButton({ text }: { text: string }) {
  const { t } = useI18n()
  const pushToast = useAppStore((s) => s.pushToast)

  const copy = async () => {
    try {
      await window.gitDesktop.copyToClipboard(text)
      pushToast({ kind: 'success', title: t.toast.copied })
    } catch {
      pushToast({ kind: 'error', title: t.ai.copyReplyFailed })
    }
  }

  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className="w-6 px-0"
      onClick={copy}
      title={t.ai.copyReply}
      aria-label={t.ai.copyReply}
    >
      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
    </Button>
  )
}
