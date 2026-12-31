const types = [
  { description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown', '.txt'] } },
]

// The DOM types include file handles but not the user-facing pickers.
interface LocalFile extends FileSystemFileHandle {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}
const browser = window as Window & {
  showOpenFilePicker?(options: { types: typeof types }): Promise<LocalFile[]>
  showSaveFilePicker?(options: { types: typeof types; suggestedName: string }): Promise<LocalFile>
}

export const canSync = !!(browser.showOpenFilePicker && browser.showSaveFilePicker)

export async function pickFile(suggestedName?: string) {
  const handle = suggestedName
    ? await browser.showSaveFilePicker!({ types, suggestedName })
    : (await browser.showOpenFilePicker!({ types }))[0]
  if (!suggestedName && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted')
    throw new Error('Write permission denied')
  return { handle, value: await (await handle.getFile()).text() }
}

export type SyncStatus = 'Synced' | 'Saving…' | 'File conflict' | 'Sync failed'

export function syncFile(
  handle: FileSystemFileHandle,
  baseline: string,
  current: () => string,
  reload: (value: string) => void,
  status: (state: SyncStatus) => void,
) {
  let timer: number
  let running: Promise<void> | undefined
  let stopped = false
  const read = async () => (await handle.getFile()).text()
  const dirty = () => current() !== baseline

  function stop() {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('focus', check)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('beforeunload', warn)
  }
  function warn(event: BeforeUnloadEvent) {
    if (dirty() || writing) event.preventDefault()
  }
  let writing = false

  function schedule() {
    clearTimeout(timer)
    status(dirty() || writing ? 'Saving…' : 'Synced')
    if (dirty() || !document.hidden) timer = window.setTimeout(check, dirty() ? 400 : 2000)
  }

  async function reconcile() {
    const disk = await read()
    if (disk === current()) {
      baseline = disk
      return
    }
    if (disk !== baseline) {
      if (dirty()) {
        stop()
        status('File conflict')
      } else {
        baseline = disk
        reload(disk)
      }
      return
    }

    // Stage a snapshot, then check for external edits again before committing it.
    const value = current()
    writing = true
    const stream = await handle.createWritable()
    try {
      await stream.write(value)
      if ((await read()) !== baseline) {
        await stream.abort()
        stop()
        status('File conflict')
        return
      }
      await stream.close()
      baseline = value
    } catch (error) {
      await stream.abort().catch(() => {})
      throw error
    } finally {
      writing = false
    }
  }

  // Focus, polling and edits share one operation, even during a slow write.
  function check() {
    if (stopped) return
    clearTimeout(timer)
    running ??= reconcile()
      .catch(() => {
        stop()
        status('Sync failed')
      })
      .finally(() => {
        running = undefined
        if (!stopped) schedule()
      })
    return running
  }

  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('beforeunload', warn)
  schedule()
  if (dirty()) check()

  return {
    changed: schedule,
    async disconnect() {
      while (!stopped && (running || dirty())) await check()
      if (stopped) return false
      stop()
      return true
    },
  }
}
