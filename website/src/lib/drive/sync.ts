/**
 * Drive sync: debounced autosave + autoload helpers.
 *
 * The mapping between app file IDs (local UUIDs) and Drive file IDs is stored
 * in IndexedDB via a `driveFileIds` table added to the Dexie database.
 *
 * Autosave is debounced per file (default: 3 seconds after the last change).
 */

import { get, writable } from 'svelte/store';
import { driveConnected } from './auth';
import { uploadDriveFile, updateDriveFile, downloadDriveFile, trashDriveFile } from './api';
import { db } from '$lib/db';
import type { GPXFile } from 'gpx';
import { buildGPX, parseGPX } from 'gpx';

// ---------------------------------------------------------------------------
// Sync status store (for UI feedback)
// ---------------------------------------------------------------------------

export type SyncStatus = 'idle' | 'syncing' | 'error' | 'offline';

export const syncStatus = writable<SyncStatus>('idle');

const syncErrors = writable<Record<string, string>>({});

export function getSyncError(fileId: string): string | undefined {
    return get(syncErrors)[fileId];
}

// ---------------------------------------------------------------------------
// Debounce registry
// ---------------------------------------------------------------------------

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const DEBOUNCE_MS = 3_000;

// ---------------------------------------------------------------------------
// Drive ↔ local ID mapping
// ---------------------------------------------------------------------------

/** Look up the Drive file ID for a given app file ID. */
async function getDriveId(appFileId: string): Promise<string | null> {
    const row = await db.driveFileIds.get(appFileId).catch(() => null);
    return row?.driveFileId ?? null;
}

/** Persist the Drive file ID for a given app file ID. */
async function setDriveId(appFileId: string, driveFileId: string): Promise<void> {
    await db.driveFileIds.put({ appFileId, driveFileId }).catch(() => null);
}

/** Remove the Drive file ID mapping for a given app file ID. */
async function removeDriveId(appFileId: string): Promise<void> {
    await db.driveFileIds.delete(appFileId).catch(() => null);
}

// ---------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------

/**
 * Schedule a debounced save for the given file to Google Drive.
 * Should be called after every change to a file.
 */
export function scheduleSave(appFileId: string, getFile: () => GPXFile | undefined) {
    if (!get(driveConnected)) return;

    const existing = pendingTimers.get(appFileId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(async () => {
        pendingTimers.delete(appFileId);
        await saveFileToDrive(appFileId, getFile);
    }, DEBOUNCE_MS);

    pendingTimers.set(appFileId, timer);
}

/** Immediately flush all pending saves (e.g. on app unload). */
export async function flushPendingSaves(getFile: (id: string) => GPXFile | undefined) {
    const ids = Array.from(pendingTimers.keys());
    for (const id of ids) {
        clearTimeout(pendingTimers.get(id));
        pendingTimers.delete(id);
        await saveFileToDrive(id, () => getFile(id));
    }
}

async function saveFileToDrive(
    appFileId: string,
    getFile: () => GPXFile | undefined
): Promise<void> {
    if (!get(driveConnected)) return;
    const file = getFile();
    if (!file) return;

    syncStatus.set('syncing');
    try {
        const gpxContent = buildGPX(file, []);
        const name = file.metadata?.name ?? appFileId;
        const driveId = await getDriveId(appFileId);

        if (driveId) {
            await updateDriveFile(driveId, gpxContent);
        } else {
            const newDriveId = await uploadDriveFile(name, gpxContent);
            await setDriveId(appFileId, newDriveId);
        }

        syncErrors.update((e) => {
            const copy = { ...e };
            delete copy[appFileId];
            return copy;
        });
        syncStatus.set('idle');
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        syncErrors.update((e) => ({ ...e, [appFileId]: msg }));
        syncStatus.set('error');
        console.error(`[Drive] save failed for ${appFileId}:`, err);
    }
}

// ---------------------------------------------------------------------------
// Autoload
// ---------------------------------------------------------------------------

/**
 * Attempt to load a GPX file from Google Drive when it is not in IndexedDB.
 * Returns the parsed GPXFile or null.
 */
export async function loadFileFromDrive(appFileId: string): Promise<GPXFile | null> {
    if (!get(driveConnected)) return null;
    const driveId = await getDriveId(appFileId);
    if (!driveId) return null;

    try {
        syncStatus.set('syncing');
        const gpxContent = await downloadDriveFile(driveId);
        const parsed = parseGPX(gpxContent);
        syncStatus.set('idle');
        return parsed;
    } catch (err) {
        console.error(`[Drive] load failed for ${appFileId}:`, err);
        syncStatus.set('error');
        return null;
    }
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

/**
 * Trash a file on Drive when it is deleted locally.
 */
export async function deleteFileFromDrive(appFileId: string): Promise<void> {
    if (!get(driveConnected)) return;
    const driveId = await getDriveId(appFileId);
    if (!driveId) return;
    try {
        await trashDriveFile(driveId);
        await removeDriveId(appFileId);
    } catch (err) {
        console.error(`[Drive] delete failed for ${appFileId}:`, err);
    }
}

// ---------------------------------------------------------------------------
// Folder preference
// ---------------------------------------------------------------------------

const FOLDER_KEY = 'gpxstudio_drive_folder';

export function getSavedFolderId(): string | null {
    try {
        return localStorage.getItem(FOLDER_KEY);
    } catch {
        return null;
    }
}

export function saveFolderId(id: string) {
    try {
        localStorage.setItem(FOLDER_KEY, id);
    } catch {}
}
