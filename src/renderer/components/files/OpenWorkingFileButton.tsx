import { FileCode2 } from 'lucide-react'
import { AppTooltip, Button } from '@renderer/components/ui/primitives'
import { useI18n } from '@renderer/hooks/useI18n'
import { useAppStore } from '@renderer/stores/appStore'

export function OpenWorkingFileButton({ path }: { path: string }) {
  const { t } = useI18n()
  const openWorkingFile = useAppStore((s) => s.openWorkingFile)

  return (
    <AppTooltip content={t.changes.openWorkingFile}>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="shrink-0"
        aria-label={t.changes.openWorkingFile}
        onClick={() => void openWorkingFile(path)}
      >
        <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </AppTooltip>
  )
}
