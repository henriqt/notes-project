import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import './NotesPage.css'
import {
  getLocalNotes,
  createLocalNote,
  updateLocalNote,
  deleteLocalNote,
  toggleLocalBookmark,
  clearLocalData,
  getSyncEnabled,
  saveSyncEnabled,
  getTrash,
  restoreFromTrash,
  deleteFromTrash,
  addImportedNotes,
  getUiState,
  saveUiState,
  getTombstones,
  type TrashedNote,
} from '../api/localStore'
import type { Note, NoteSource } from '../types/note'
import { NoteList } from '../components/notes/NoteList'
import { NoteEditor, type EditorMode } from '../components/notes/NoteEditor'
import { useAuth } from '../auth/useAuth'
import { AUTH_EXPIRED_EVENT, getTokenUsername } from '../api/client'
import { restoreNote, deleteNote, deleteNotePermanently } from '../api/notes'
import {
  planSync,
  applySync,
  keepDeletedNotes,
  sendOnlyPlan,
  countUnsyncedNotes,
  syncTrash,
  type SyncConflict,
  type SyncPlan,
} from '../api/syncService'
import { SyncConflictModal } from '../components/sync/SyncConflictModal'
import { SyncDeleteConfirmModal } from '../components/sync/SyncDeleteConfirmModal'
import { LogoutModal } from '../components/account/LogoutModal'
import { ServerUnreachableModal } from '../components/sync/ServerUnreachableModal'
import { SyncToggle } from '../components/sync/SyncToggle'
import { LoginForm } from '../components/account/LoginForm'
import { RegisterForm } from '../components/account/RegisterForm'
import { EmptyState } from '../components/notes/EmptyState'
import { usePageContext } from '../hooks/usePageContext'
import { uniqueTitle } from '../utils/noteTitle'
import { downloadBackup, parseBackup, MAX_BACKUP_BYTES } from '../utils/backup'
import { TrashList } from '../components/notes/TrashList'
import { BackupModal } from '../components/common/BackupModal'

// One status value instead of several booleans
type SyncStatus = 'idle' | 'syncing' | 'done' | 'offline' | 'error'

// Wait this long after a save before sending it to the server
const AUTO_SYNC_DELAY_MS = 2000
// While offline, run a full check again this often
const OFFLINE_RETRY_MS = 15000

// Titles shown in the "confirm deletions" modal
interface PendingDeletions {
  fromServer: string[]
  fromDevice: string[]
}

function hasDeletions(plan: SyncPlan): boolean {
  return plan.toDeleteOnServer.length > 0 || plan.toDeleteLocally.length > 0
}

function trashErrorMessage(err: unknown, fallback: string): string {
  // fetch throws a TypeError when there is no connection
  return err instanceof TypeError ? "Can't reach the server. Try again in a moment." : fallback
}

// Deletes a trashed note for good, on the server too if it ever got there
async function purgeTrashedNote(item: TrashedNote): Promise<void> {
  const serverId = item.note.serverId

  if (serverId !== undefined) {
    const pending = (await getTombstones()).some((t) => t.serverId === serverId)
    // Deleted here and not sent yet: the server still has it active, so it goes to the trash first
    if (pending) await deleteNote(serverId)
    await deleteNotePermanently(serverId)
  }

  await deleteFromTrash(item.note.id)
}

export function NotesPage() {
  const [notes, setNotes] = useState<Note[]>([])
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [authNotice, setAuthNotice] = useState('')
  const { isAuthenticated, login, logout } = useAuth()
  const page = usePageContext()
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle')
  const [syncEnabled, setSyncEnabled] = useState(false)
  const [pendingConflicts, setPendingConflicts] = useState<SyncConflict[] | null>(null)
  const [pendingDeletions, setPendingDeletions] = useState<PendingDeletions | null>(null)
  const [logoutPrompt, setLogoutPrompt] = useState<{ unsyncedCount: number } | null>(null)
  const [serverUnreachable, setServerUnreachable] = useState(false)
  // Which auth form is open (null = the notes screens)
  const [authView, setAuthView] = useState<'login' | 'register' | null>(null)
  // The notes drawer starts open, so the panel opens on the list
  const [drawerOpen, setDrawerOpen] = useState(true)
  // Remembers the last Edit/Preview choice, so switching notes or a sync reload keeps it
  const [editorMode, setEditorMode] = useState<EditorMode | null>(null)
  const [trash, setTrash] = useState<TrashedNote[]>([])
  const [trashOpen, setTrashOpen] = useState(false)
  const [backupMenuOpen, setBackupMenuOpen] = useState(false)
  // Result of the last backup import, shown in the drawer for a few seconds
  const [importNotice, setImportNotice] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)

  // Timers and listeners read the ref, because their state would be stale
  const syncEnabledRef = useRef(false)
  // Only one sync at a time (full check or auto-send)
  const busyRef = useRef(false)
  const autoSyncTimer = useRef<number | undefined>(undefined)

  // Changes after every full sync. It is part of the NoteEditor key, so the editor
  // reloads the note (it only reads the content when it mounts).
  // Not updatedAt: that changes on every autosave and would remount while typing.
  // The auto-send never bumps it, or the editor would remount while typing.
  const [syncVersion, setSyncVersion] = useState(0)

  function handleSelectNote(id: number) {
    setSelectedNoteId(id)
    setDrawerOpen(false)
  }

  async function handleCreateNote() {
    try {
      const existing = await getLocalNotes()
      const title = uniqueTitle('New note', existing.map((n) => n.title))
      const newNote = await createLocalNote(title, '')
      setNotes(await getLocalNotes())
      setSelectedNoteId(newNote.id)
      setDrawerOpen(false)
    } catch {
      setError('Failed to create note')
    }
  }

  // Creates a note anchored to the page in the active tab
  async function handleCreatePageNote() {
    if (!page) return

    const source: NoteSource = { url: page.url }

    try {
      // The note title is the page title (max 200, same as the API)
      const title = page.title.trim().slice(0, 200) || page.domain
      const newNote = await createLocalNote(title, '', source)
      setNotes(await getLocalNotes())
      setSelectedNoteId(newNote.id)
      setDrawerOpen(false)
    } catch {
      setError('Failed to create note')
    }
  }

  async function handleSaveNote(updated: Note) {
    try {
      await updateLocalNote(updated)

      const refreshed = await getLocalNotes()
      setNotes(refreshed)

      scheduleAutoSync()
    } catch {
      setError('Failed to save note')
    }
  }

  async function handleDeleteNote(id: number) {
    try {
      await deleteLocalNote(id)
      setTrash(await getTrash())
      setNotes((prev) => prev.filter((n) => n.id !== id))
      if (selectedNoteId === id) setSelectedNoteId(null)
    } catch {
      setError('Failed to delete note')
    }
  }

  async function handleRestoreNote(id: number) {
    try {
      let keepServerLink = false
      const serverId = trash.find((t) => t.note.id === id)?.note.serverId

      if (serverId !== undefined) {
        // Deleted here and not sent yet: the server still has the note, so nothing to ask it
        const pending = (await getTombstones()).some((t) => t.serverId === serverId)

        if (!pending) {
          // The deletion already reached the server, so the note is in its trash
          if (!isAuthenticated) {
            setError('Log in to restore this note.')
            return
          }
          keepServerLink = await restoreNote(serverId)
        }
      }

      await restoreFromTrash(id, keepServerLink)
      setNotes(await getLocalNotes())
      setTrash(await getTrash())
      scheduleAutoSync()
    } catch (err) {
      setError(trashErrorMessage(err, 'Failed to restore note'))
    }
  }

  async function handleDeleteForever(id: number) {
    const item = trash.find((t) => t.note.id === id)
    if (!item) return

    if (item.note.serverId !== undefined && !isAuthenticated) {
      setError('Log in to delete this note for good.')
      return
    }

    try {
      await purgeTrashedNote(item)
      setTrash(await getTrash())
    } catch (err) {
      setError(trashErrorMessage(err, 'Failed to delete note'))
    }
  }

  async function handleEmptyTrash() {
    // Notes that reached the server are deleted there too, so it needs a login
    if (!isAuthenticated && trash.some((t) => t.note.serverId !== undefined)) {
      setError('Log in to empty the trash: some of these notes are also on the server.')
      return
    }

    try {
      for (const item of trash) await purgeTrashedNote(item)
    } catch (err) {
      setError(trashErrorMessage(err, 'Failed to empty the trash'))
    } finally {
      // Notes already purged leave the list, even if a later one failed
      setTrash(await getTrash())
    }
  }

  async function handleBackup() {
    try {
      const current = await getLocalNotes()
      if (current.length === 0) {
        setImportNotice('No notes to back up')
        window.setTimeout(() => setImportNotice(''), 6000)
        return
      }
      downloadBackup(current)
    } catch {
      setError('Failed to save backup')
    }
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // lets the user pick the same file again
    if (!file) return

    let message: string
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('This file is too big to be a notes backup.')

      const { notes: parsed, invalid } = parseBackup(await file.text())
      const { imported, skipped } = await addImportedNotes(parsed)

      setNotes(await getLocalNotes())
      scheduleAutoSync()

      message = `Imported ${imported} ${imported === 1 ? 'note' : 'notes'}`
      if (skipped > 0) message += `, skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}`
      if (invalid > 0) message += `, ${invalid} invalid`
    } catch (err) {
      message = err instanceof Error ? err.message : 'Failed to import backup'
    }

    setImportNotice(message)
    window.setTimeout(() => setImportNotice(''), 6000)
  }

  async function handleToggleBookmark(id: number) {
    try {
      const updated = await toggleLocalBookmark(id)
      if (updated) {
        setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)))
        scheduleAutoSync()
      }
    } catch {
      setError('Failed to update bookmark')
    }
  }

  function handleLoggedIn() {
    login()
    setAuthView(null)
    setAuthNotice('')
    setDrawerOpen(true)
  }

  // Logout opens a modal first, so the user can also clear the local notes
  async function handleLogoutClick() {
    const unsyncedCount = await countUnsyncedNotes()
    setLogoutPrompt({ unsyncedCount })
  }

  async function handleLogoutConfirmed(clearLocalNotes: boolean) {
    setAuthNotice('')
    setLogoutPrompt(null)

    if (clearLocalNotes) {
      try {
        await clearLocalData()
        setNotes([])
        setTrash([])
        setSelectedNoteId(null)
        setSyncVersion((v) => v + 1)
      } catch {
        // Stay logged in if clearing fails
        setError('Failed to clear local notes')
        return
      }
    }

    await changeSyncEnabled(false)
    setSyncStatus('idle')
    logout()
  }

  // Turns "keep syncing" on or off, in memory and in storage
  async function changeSyncEnabled(value: boolean) {
    syncEnabledRef.current = value
    setSyncEnabled(value)
    if (!value) window.clearTimeout(autoSyncTimer.current)
    await saveSyncEnabled(value)
  }

  function handleSyncFailure(err: unknown) {
    console.error('sync failed', err)

    // fetch throws a TypeError when there is no connection
    const offline = err instanceof TypeError

    if (offline && syncEnabledRef.current) {
      setSyncStatus('offline')
      return
    }

      if (offline) {
      // The toggle was never turned on, so tell the user in a modal instead of a line of text
      setServerUnreachable(true)
      setSyncStatus('idle')
      return
    }

    setError('Failed to sync with the server')
    setSyncStatus('error')
  }

  // Applies the plan and refreshes the screen.
  // A full sync that works also turns the toggle on.
  async function applyPlan(plan: SyncPlan, resolutions: Array<'local' | 'server'>) {
    setSyncStatus('syncing')

    try {
      await applySync(plan, resolutions)
      const refreshed = await getLocalNotes()
      setNotes(refreshed)
      setSyncVersion((v) => v + 1)
      if (!syncEnabledRef.current) await changeSyncEnabled(true)
      await syncTrash(plan)
      setTrash(await getTrash())
      setSyncStatus('done')
    } catch (err) {
      handleSyncFailure(err)
    } finally {
      pendingPlan = null
      pendingResolutions = []
      busyRef.current = false
    }
  }

  // Deletions inside conflicts were already decided in the conflict modal,
  // so only ask about the others
  async function applyOrConfirm(plan: SyncPlan, resolutions: Array<'local' | 'server'>) {
    if (!hasDeletions(plan)) {
      await applyPlan(plan, resolutions)
      return
    }

    pendingPlan = plan
    pendingResolutions = resolutions
    setPendingDeletions({
      fromServer: plan.toDeleteOnServer.map((n) => n.title || 'Untitled'),
      fromDevice: plan.toDeleteLocally.map((n) => n.title || 'Untitled'),
    })
  }

  // Full check: plan, then conflict modal, then delete confirmation, then apply.
  // Runs when the toggle is turned on, when the panel opens and when the connection comes back.
  async function runFullSync() {
    if (busyRef.current) return
    busyRef.current = true

    setSyncStatus('syncing')
    setError('')

    try {
      const plan = await planSync()

      if (plan.conflicts.length > 0) {
        pendingPlan = plan
        setPendingConflicts(plan.conflicts)
        return // busyRef is released when the modals finish
      }

      await applyOrConfirm(plan, [])
    } catch (err) {
      handleSyncFailure(err)
      busyRef.current = false
    }
  }

  // Auto-send: only sends local changes, never opens a modal
  async function runQuietSync() {
    if (!syncEnabledRef.current) return

    if (busyRef.current) {
      scheduleAutoSync() // a full check is running, try again later
      return
    }

    busyRef.current = true
    setSyncStatus('syncing')

    try {
      const plan = await planSync()
      await applySync(sendOnlyPlan(plan), [])
      const refreshed = await getLocalNotes()
      setNotes(refreshed)
      setSyncStatus('done')
    } catch (err) {
      handleSyncFailure(err)
    } finally {
      busyRef.current = false
    }
  }

  function scheduleAutoSync() {
    if (!syncEnabledRef.current) return

    window.clearTimeout(autoSyncTimer.current)
    autoSyncTimer.current = window.setTimeout(runQuietSync, AUTO_SYNC_DELAY_MS)
  }

  async function handleToggleSync() {
    if (!isAuthenticated) {
      setAuthView('login')
      setDrawerOpen(false)
      return
    }

    if (syncEnabled) {
      await changeSyncEnabled(false)
      setSyncStatus('idle')
      return
    }

    await runFullSync()
  }

  async function handleConflictsResolved(resolutions: Array<'local' | 'server'>) {
    const plan = pendingPlan
    setPendingConflicts(null)
    if (!plan) {
      busyRef.current = false
      return
    }

    await applyOrConfirm(plan, resolutions)
  }

  async function handleDeletionsConfirmed() {
    const plan = pendingPlan
    const resolutions = pendingResolutions
    setPendingDeletions(null)
    if (!plan) {
      busyRef.current = false
      return
    }

    await applyPlan(plan, resolutions)
  }

  // "Keep": bring the notes back instead of deleting them
  async function handleDeletionsKept() {
    const plan = pendingPlan
    const resolutions = pendingResolutions
    setPendingDeletions(null)
    if (!plan) {
      busyRef.current = false
      return
    }

    await applyPlan(keepDeletedNotes(plan), resolutions)
  }

  // Cancelling a modal turns the toggle off. Nothing was applied, so the next
  // full check asks again. With it on, the auto-send could overwrite the server.
  async function handleSyncCancelled() {
    pendingPlan = null
    pendingResolutions = []
    busyRef.current = false
    setPendingConflicts(null)
    setPendingDeletions(null)
    setSyncStatus('idle')
    await changeSyncEnabled(false)
  }

  useEffect(() => {
    let cancelled = false

    async function init() {
      try {
        const data = await getLocalNotes()
        const trashed = await getTrash()
        const ui = await getUiState()
        if (cancelled) return
        setNotes(data)
        setTrash(trashed)

        if (ui) {
          // Only reopen a note that still exists
          setSelectedNoteId(data.some((n) => n.id === ui.selectedNoteId) ? ui.selectedNoteId : null)
          setEditorMode(ui.editorMode)
          setDrawerOpen(ui.drawerOpen)
          setTrashOpen(ui.trashOpen)
        }

        const enabled = await getSyncEnabled()
        if (cancelled) return

        if (enabled && isAuthenticated) {
          syncEnabledRef.current = true
          setSyncEnabled(true)
          runFullSync() // full check when the panel opens
        } else if (enabled) {
          await saveSyncEnabled(false) // there is no valid token anymore
        }
      } catch {
        if (!cancelled) setError('Failed to load notes')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    init()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Remembers the last screen, so the side panel reopens where the user left it.
  // Waits for loading to end, or the defaults would overwrite the saved screen.
  useEffect(() => {
    if (loading) return
    saveUiState({ selectedNoteId, editorMode, drawerOpen, trashOpen })
  }, [loading, selectedNoteId, editorMode, drawerOpen, trashOpen])

  // 401: authFetch fires this event, so the toggle goes off.
  // The notice below tells the user to log in again.
  useEffect(() => {
    function handleExpired() {
      syncEnabledRef.current = false
      saveSyncEnabled(false)
      setAuthNotice('Your session expired. Log in again.')
    }

    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired)

    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired)
      window.clearTimeout(autoSyncTimer.current)
    }
  }, [])

  // The background script saves notes (context menu) while the panel is open.
  // storage.onChanged tells the panel, so the list updates without reopening.
  useEffect(() => {
    function handleStorageChange(
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) {
      if (areaName !== 'local' || !changes.notes) return
      setNotes((changes.notes.newValue as Note[] | undefined) ?? [])
    }

    chrome.storage.onChanged.addListener(handleStorageChange)
    return () => chrome.storage.onChanged.removeListener(handleStorageChange)
  }, [])

  // Offline with the toggle on: full check again every few seconds
  // and as soon as the browser says the connection is back
  useEffect(() => {
    if (!syncEnabled || syncStatus !== 'offline') return

    const id = window.setInterval(runFullSync, OFFLINE_RETRY_MS)
    window.addEventListener('online', runFullSync)

    return () => {
      window.clearInterval(id)
      window.removeEventListener('online', runFullSync)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncEnabled, syncStatus])

  const selectedNote = notes.find((n) => n.id === selectedNoteId) ?? null

  // Sync toggle, status and login/logout. They live in the drawer footer.
  const syncControls = (
    <>
      <span className="topbar-sync">
        <SyncToggle
          checked={syncEnabled}
          disabled={syncStatus === 'syncing' && !syncEnabled}
          title={isAuthenticated ? 'Keep syncing' : 'Login to sync'}
          onChange={handleToggleSync}
        />
        <span>
          {syncStatus === 'syncing' && 'Syncing...'}
          {syncStatus === 'done' && syncEnabled && 'Synced'}
          {syncStatus === 'offline' && 'Offline, retrying...'}
        </span>
      </span>

      {isAuthenticated ? (
        <button onClick={handleLogoutClick}>Logout</button>
      ) : (
        <button
          onClick={() => {
            setAuthView('login')
            setDrawerOpen(false)
          }}
        >
          Log in
        </button>
      )}
    </>
  )

  if (loading) return <p>Loading...</p>

  return (
    <div className="notes-page">
      <div className="notes-body">
        <main className="notes-main">
          {error && <p role="alert">{error}</p>}
          {authNotice && !isAuthenticated && <p role="status">{authNotice}</p>}

          {trashOpen ? (
            <TrashList
              items={trash}
              onRestore={handleRestoreNote}
              onDeleteForever={handleDeleteForever}
              onEmpty={handleEmptyTrash}
              onBack={() => {
                setTrashOpen(false)
                setDrawerOpen(true)
              }}
            />
          ) : authView && !isAuthenticated ? (
            <div className="auth-screen">
              <div className="pane-header">
                <button
                  className="pane-action"
                  onClick={() => {
                    setAuthView(null)
                    setDrawerOpen(true)
                  }}
                  aria-label="Back to notes"
                  title="Back to notes"
                >
                  ←
                </button>
              </div>
              <div className="auth-screen-body">
                {authView === 'login' ? (
                  <LoginForm
                    onLoggedIn={handleLoggedIn}
                    onSwitchToRegister={() => setAuthView('register')}
                  />
                ) : (
                  <RegisterForm
                    onRegistered={() => setAuthView('login')}
                    onSwitchToLogin={() => setAuthView('login')}
                  />
                )}
              </div>
            </div>
          ) : selectedNote ? (
            <div className="notes-editor-wrap">
              <NoteEditor
                key={`${selectedNote.id}-${syncVersion}`}
                note={selectedNote}
                initialMode={editorMode ?? undefined}
                onModeChange={setEditorMode}
                onSave={handleSaveNote}
                onToggleBookmark={() => handleToggleBookmark(selectedNote.id)}
                onOpenDrawer={() => setDrawerOpen(true)}
              />
            </div>
          ) : (
            <EmptyState
              onCreateNote={handleCreateNote}
              headerRight={
                <button
                  className="pane-action"
                  onClick={() => setDrawerOpen(true)}
                  aria-label="Open notes"
                  title="Open notes"
                >
                  ☰
                </button>
              }
            />
          )}

          {drawerOpen && !(authView && !isAuthenticated) && (
            <>
              <div className="drawer-scrim" onClick={() => setDrawerOpen(false)} />
              <aside className="drawer">
                <div className="drawer-header">
                  <button
                    className="pane-action"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Close notes"
                    title="Close notes"
                  >
                    ✕
                  </button>
                  <span className="drawer-title">drawers</span>
                  <div className="drawer-header-actions">
                    <button
                      className="pane-action"
                      onClick={() => setBackupMenuOpen(true)}
                      aria-label="Backup"
                      title="Backup"
                    >
                      ↕
                    </button>
                    <button
                      className="pane-action"
                      onClick={() => {
                        setTrashOpen(true)
                        setDrawerOpen(false)
                      }}
                      aria-label="Recently deleted"
                      title={trash.length > 0 ? `Recently deleted (${trash.length})` : 'Recently deleted'}
                    >
                      🗑
                    </button>
                  </div>
                </div>

                {page && (
                  <div className="drawer-page">
                    <span className="drawer-page-domain" title={page.url}>
                      {page.domain}
                    </span>
                    <button
                      className="pane-action"
                      onClick={handleCreatePageNote}
                      aria-label="New note from this page"
                      title="New note from this page"
                    >
                      +
                    </button>
                  </div>
                )}

                <NoteList
                  notes={notes}
                  page={page}
                  selectedNoteId={selectedNoteId}
                  onSelectNote={handleSelectNote}
                  onCreateNote={handleCreateNote}
                  onDeleteNote={handleDeleteNote}
                />

                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={handleImportFile}
                />
                {importNotice && (
                  <p className="drawer-notice" role="status">
                    {importNotice}
                  </p>
                )}

                <p className="drawer-user">
                  {isAuthenticated ? `Signed in as ${getTokenUsername() ?? 'unknown'}` : 'Not signed in'}
                </p>
                
                <div className="drawer-footer">{syncControls}</div>
              </aside>
            </>
          )}
        </main>
      </div>
      
      {pendingConflicts && (
        <SyncConflictModal
          conflicts={pendingConflicts}
          onResolve={handleConflictsResolved}
          onCancel={handleSyncCancelled}
        />
      )}

      {pendingDeletions && (
        <SyncDeleteConfirmModal
          fromServer={pendingDeletions.fromServer}
          fromDevice={pendingDeletions.fromDevice}
          onConfirm={handleDeletionsConfirmed}
          onKeep={handleDeletionsKept}
          onCancel={handleSyncCancelled}
        />
      )}

      {serverUnreachable && (
        <ServerUnreachableModal
          onRetry={() => {
            setServerUnreachable(false)
            runFullSync()
          }}
          onClose={() => setServerUnreachable(false)}
        />
      )}

      {logoutPrompt && (
        <LogoutModal
          unsyncedCount={logoutPrompt.unsyncedCount}
          onConfirm={handleLogoutConfirmed}
          onCancel={() => setLogoutPrompt(null)}
        />
      )}

      {backupMenuOpen && (
        <BackupModal
          onSave={() => {
            setBackupMenuOpen(false)
            handleBackup()
          }}
          onImport={() => {
            setBackupMenuOpen(false)
            importInputRef.current?.click()
          }}
          onCancel={() => setBackupMenuOpen(false)}
        />
      )}
    </div>
  )
}

// Plan and choices kept between planSync() and applySync(), because the
// modals come in between. Module variables since only one sync runs at a time.
let pendingPlan: SyncPlan | null = null
let pendingResolutions: Array<'local' | 'server'> = []