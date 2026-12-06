// Dossier Google Drive d'un projet : « Mon Montage – Projets / <nom du projet> (<date de création>) ».
// On y range la fiche et l'article, les photos de la galerie, et les sous-dossiers « Rushes » et « Sauvegardes ».
import type { Project } from '../model/model'
import * as db from '../store/db'
import { store } from '../store/app'
import { projectFolder } from '../google/drive'

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90)

export const projectFolderName = (p: Project) => `${safe(p.name) || 'Projet'} (${new Date(p.createdAt).toISOString().slice(0, 10)})`

/** Dossier du projet (ouvert ou non), créé au besoin ; son identifiant est gardé dans le projet. */
export async function driveFolderFor(projectId: string): Promise<string> {
  const open = store.get().project.id === projectId
  const p = open ? store.get().project : await db.loadProject(projectId)
  if (!p) throw new Error('Projet introuvable.')
  const id = await projectFolder(projectFolderName(p), p.driveFolderId)
  if (id !== p.driveFolderId) {
    if (open) store.setDriveFolder(projectId, id)
    else await db.saveProject({ ...p, driveFolderId: id })
  }
  return id
}
