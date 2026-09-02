/**
 * Drive sync: debounced autosave + autoload helpers.
 *
 * The mapping between app file IDs (local UUIDs) and Drive file IDs is stored
 * in IndexedDB via a `driveFileIds` table added to the Dexie database.
 *
 * Autosave is debounced per file (default: 3 seconds after the last change).
 */

import { get, writable } from 'svelte/store';
import { browser } from '$app/environment';
import { driveConnected } from './auth';
import {
    uploadDriveFile,
    updateDriveFile,
    downloadDriveFile,
    trashDriveFile,
    type DriveFile,
} from './api';
import { db } from '$lib/db';
import type { GPXFile } from 'gpx';
import { buildGPX, parseGPX } from 'gpx';
import { fileActions, getFileIds } from '$lib/logic/file-actions';

// ---------------------------------------------------------------------------
// Sync status store (for UI feedback)
// ---------------------------------------------------------------------------

export type SyncStatus = 'idle' | 'syncing' | 'error' | 'offline';

export const syncStatus = writable<SyncStatus>('idle');
export const fileSyncStatus = writable<Record<string, SyncStatus>>({});

const syncErrors = writable<Record<string, string>>({});

function setFileSyncStatus(fileId: string, status: SyncStatus) {
    fileSyncStatus.update((states) => ({ ...states, [fileId]: status }));
}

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

    setFileSyncStatus(appFileId, 'syncing');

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
            const newDriveId = await uploadDriveFile(name, gpxContent, getSavedFolderId());
            await setDriveId(appFileId, newDriveId);
        }

        syncErrors.update((e) => {
            const copy = { ...e };
            delete copy[appFileId];
            return copy;
        });
        syncStatus.set('idle');
        setFileSyncStatus(appFileId, 'idle');
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        syncErrors.update((e) => ({ ...e, [appFileId]: msg }));
        syncStatus.set('error');
        setFileSyncStatus(appFileId, 'error');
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
        setFileSyncStatus(appFileId, 'syncing');
        const gpxContent = await downloadDriveFile(driveId);
        const parsed = parseGPX(gpxContent);
        syncStatus.set('idle');
        setFileSyncStatus(appFileId, 'idle');
        return parsed;
    } catch (err) {
        console.error(`[Drive] load failed for ${appFileId}:`, err);
        syncStatus.set('error');
        setFileSyncStatus(appFileId, 'error');
        return null;
    }
}

/** Download a Drive file into the local tree and preserve its Drive mapping. */
export async function loadDriveFile(file: DriveFile): Promise<string | null> {
    if (!get(driveConnected)) return null;

    setFileSyncStatus(file.id, 'syncing');
    syncStatus.set('syncing');
    try {
        const gpxContent = await downloadDriveFile(file.id);
        const parsed = parseGPX(gpxContent);
        parsed.metadata ??= {};
        parsed.metadata.name ||= file.name.replace(/\.gpx$/i, '');
        const appFileId = getFileIds(1)[0];
        parsed._data.id = appFileId;
        fileActions.add(parsed);
        await setDriveId(appFileId, file.id);
        setFileSyncStatus(file.id, 'idle');
        syncStatus.set('idle');
        return appFileId;
    } catch (err) {
        setFileSyncStatus(file.id, 'error');
        syncStatus.set('error');
        console.error(`[Drive] download failed for ${file.id}:`, err);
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
export const savedFolderId = writable<string | null>(null);

if (browser) savedFolderId.set(localStorage.getItem(FOLDER_KEY));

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
        savedFolderId.set(id);
    } catch {}
}

export function clearSavedFolderId() {
    try {
        localStorage.removeItem(FOLDER_KEY);
        savedFolderId.set(null);
    } catch {}
}

export async function getDriveMappings() {
    return db.driveFileIds.toArray().catch(() => []);
}
