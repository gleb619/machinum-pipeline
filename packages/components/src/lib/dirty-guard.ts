/**
 * Browser guard for unsaved editor buffers: a dirty tab arms `beforeunload`, so a reload or a
 * tab close asks before throwing the buffer away. Returns a disposer.
 */
export function installDirtyGuard(isDirty: () => boolean): () => void {
  if (typeof window === 'undefined') return () => {}
  const listener = (event: BeforeUnloadEvent): void => {
    if (!isDirty()) return
    event.preventDefault()
    // Legacy browsers only show the prompt when `returnValue` is set.
    event.returnValue = ''
  }
  window.addEventListener('beforeunload', listener)
  return () => window.removeEventListener('beforeunload', listener)
}
