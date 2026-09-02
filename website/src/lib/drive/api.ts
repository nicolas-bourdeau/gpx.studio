/**
 * Google Drive REST API v3 wrapper.
 * All functions use the current access token from auth.ts.
 * Only files created/opened by this app are touched (drive.file scope).
 */

import { getAccessToken } from './auth';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const GPX_MIME = 'application/gpx+xml';
const APP_FOLDER_NAME = 'gpx.studio';
export const DRIVE_ROOT_ID = 'root';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function authHeaders(): Promise<Record<string, string>> {
    const token = await getAccessToken();
    if (!token) throw new Error('Not connected to Google Drive');
    return { Authorization: 'Bearer ' + token };
}

async function driveRequest(input: RequestInfo, init: RequestInit = {}): Promise<Response> {
    const headers = await authHeaders();
    const resp = await fetch(input, {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), ...headers },
    });
    if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`Drive API ${resp.status}: ${body}`);
    }
    return resp;
}

// ---------------------------------------------------------------------------
// Folder management
// ---------------------------------------------------------------------------

export interface DriveFile {
    id: string;
    name: string;
    mimeType: string;
    modifiedTime?: string;
    parents?: string[];
}

/**
 * Find (or create) the app root folder in the user's Drive.
 * The folder name is `gpx.studio`.
 */
export async function getOrCreateAppFolder(): Promise<string> {
    const token = await getAccessToken();
    if (!token) throw new Error('Not connected to Google Drive');

    // Search for existing folder.
    const params = new URLSearchParams({
        q: `mimeType='application/vnd.google-apps.folder' and name='${APP_FOLDER_NAME}' and trashed=false`,
        fields: 'files(id,name)',
        spaces: 'drive',
    });
    const resp = await driveRequest(`${DRIVE_API}/files?${params}`);
    const { files } = (await resp.json()) as { files: DriveFile[] };
    if (files.length > 0) return files[0].id;

    // Create it.
    const create = await driveRequest(`${DRIVE_API}/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            name: APP_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
        }),
    });
    const folder = (await create.json()) as DriveFile;
    return folder.id;
}

/**
 * List GPX files inside a Drive folder.
 * Pass `folderId = null` to list from the app root folder.
 */
export async function listDriveFiles(folderId: string | null = null): Promise<DriveFile[]> {
    const resolvedFolder = folderId ?? (await getOrCreateAppFolder());
    const params = new URLSearchParams({
        q: `'${resolvedFolder}' in parents and mimeType='${GPX_MIME}' and trashed=false`,
        fields: 'files(id,name,mimeType,modifiedTime)',
        orderBy: 'name',
        spaces: 'drive',
    });
    const resp = await driveRequest(`${DRIVE_API}/files?${params}`);
    const { files } = (await resp.json()) as { files: DriveFile[] };
    return files;
}

/** List GPX files currently in the user's Drive Trash. */
export async function listTrashedDriveFiles(): Promise<DriveFile[]> {
    const params = new URLSearchParams({
        q: `mimeType='${GPX_MIME}' and trashed=true`,
        fields: 'files(id,name,mimeType,modifiedTime,parents)',
        orderBy: 'name',
        spaces: 'drive',
    });
    const resp = await driveRequest(`${DRIVE_API}/files?${params}`);
    const { files } = (await resp.json()) as { files: DriveFile[] };
    return files;
}

/**
 * List sub-folders inside a Drive folder.
 */
export async function listDriveFolders(folderId: string | null = null): Promise<DriveFile[]> {
    const resolvedFolder = folderId ?? (await getOrCreateAppFolder());
    const params = new URLSearchParams({
        q: `'${resolvedFolder}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
        fields: 'files(id,name,mimeType)',
        orderBy: 'name',
        spaces: 'drive',
    });
    const resp = await driveRequest(`${DRIVE_API}/files?${params}`);
    const { files } = (await resp.json()) as { files: DriveFile[] };
    return files;
}

/**
 * Create a sub-folder inside the given parent folder.
 */
export async function createDriveFolder(name: string, parentId: string | null = null): Promise<DriveFile> {
    const resolvedParent = parentId ?? (await getOrCreateAppFolder());
    const resp = await driveRequest(`${DRIVE_API}/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [resolvedParent],
        }),
    });
    return (await resp.json()) as DriveFile;
}

// ---------------------------------------------------------------------------
// File CRUD
// ---------------------------------------------------------------------------

/**
 * Download the raw GPX content of a file from Drive.
 */
export async function downloadDriveFile(fileId: string): Promise<string> {
    const params = new URLSearchParams({ alt: 'media' });
    const resp = await driveRequest(`${DRIVE_API}/files/${fileId}?${params}`);
    return resp.text();
}

/**
 * Upload a new GPX file to Drive (creates a new file, returns its Drive file ID).
 */
export async function uploadDriveFile(
    name: string,
    gpxContent: string,
    folderId: string | null = null
): Promise<string> {
    const resolvedFolder = folderId ?? (await getOrCreateAppFolder());
    const metadata = { name: name.endsWith('.gpx') ? name : `${name}.gpx`, mimeType: GPX_MIME, parents: [resolvedFolder] };
    const boundary = 'gpxstudio_boundary';
    const body = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        `--${boundary}`,
        `Content-Type: ${GPX_MIME}`,
        '',
        gpxContent,
        `--${boundary}--`,
    ].join('\r\n');

    const resp = await driveRequest(`${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
    });
    const { id } = (await resp.json()) as { id: string };
    return id;
}

/**
 * Update the content of an existing Drive file.
 */
export async function updateDriveFile(driveFileId: string, gpxContent: string): Promise<void> {
    await driveRequest(`${UPLOAD_API}/files/${driveFileId}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': GPX_MIME },
        body: gpxContent,
    });
}

/**
 * Rename a Drive file.
 */
export async function renameDriveFile(driveFileId: string, newName: string): Promise<void> {
    await driveRequest(`${DRIVE_API}/files/${driveFileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName.endsWith('.gpx') ? newName : `${newName}.gpx` }),
    });
}

/**
 * Move a file to a different folder.
 */
export async function moveDriveFile(driveFileId: string, newParentId: string, oldParentId: string): Promise<void> {
    const params = new URLSearchParams({
        addParents: newParentId,
        removeParents: oldParentId,
    });
    await driveRequest(`${DRIVE_API}/files/${driveFileId}?${params}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
    });
}

/**
 * Trash a Drive file (reversible delete).
 */
export async function trashDriveFile(driveFileId: string): Promise<void> {
    await driveRequest(`${DRIVE_API}/files/${driveFileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
    });
}

/** Restore a GPX file from Drive Trash. */
export async function restoreDriveFile(driveFileId: string): Promise<void> {
    await driveRequest(`${DRIVE_API}/files/${driveFileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: false }),
    });
}
