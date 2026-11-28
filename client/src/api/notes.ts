import { authFetch } from './client'
import type { Note } from '../types/note'

export async function getNotes(): Promise<Note[]> {
  const response = await authFetch('/notes')
  if (!response.ok) throw new Error('Failed to load notes')
  return response.json()
}

export async function createNote(
  title: string,
  content: string,
  isBookmarked = false,
): Promise<Note> {
  const response = await authFetch('/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, content, isBookmarked }),
  })
  if (!response.ok) throw new Error('Failed to create note')
  return response.json()
}

export async function updateNote(note: Note): Promise<void> {
  const response = await authFetch(`/notes/${note.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(note),
  })
  if (!response.ok) throw new Error('Failed to update note')
}

export async function deleteNote(id: number): Promise<void> {
  const response = await authFetch(`/notes/${id}`, { method: 'DELETE' })
  if (!response.ok && response.status !== 404) throw new Error('Failed to delete note')
}

// A note from the server trash, with the moment it was deleted
export interface ServerTrashedNote extends Note {
  deletedAt: string
}

export async function getTrashedNotes(): Promise<ServerTrashedNote[]> {
  const response = await authFetch('/notes/trash')
  if (!response.ok) throw new Error('Failed to load trash')
  return response.json()
}

// false = the server doesn't have this note in its trash (404)
export async function restoreNote(id: number): Promise<boolean> {
  const response = await authFetch(`/notes/${id}/restore`, { method: 'POST' })
  if (response.status === 404) return false
  if (!response.ok) throw new Error('Failed to restore note')
  return true
}

export async function deleteNotePermanently(id: number): Promise<void> {
  const response = await authFetch(`/notes/${id}/permanent`, { method: 'DELETE' })
  // 404 = already gone, same as deleteNote
  if (!response.ok && response.status !== 404) throw new Error('Failed to delete note')
}