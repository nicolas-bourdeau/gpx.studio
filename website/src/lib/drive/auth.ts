/**
 * Google Drive OAuth using Google Identity Services (GIS).
 * Works fully client-side — no server component required.
 * Uses the "token" (implicit) flow which is safe for static/SPA deployments.
 */

import { writable, get, derived } from 'svelte/store';
import { browser } from '$app/environment';
import { env } from '$env/dynamic/public';

export const DRIVE_SCOPES = 'https://www.googleapis.com/auth/drive';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface TokenInfo {
    access_token: string;
    expires_at: number; // ms epoch
}

export const driveToken = writable<TokenInfo | null>(null);
export const driveConnected = derived(driveToken, ($t) => $t !== null && Date.now() < $t.expires_at);

// Persist token across page refreshes (best-effort; user can revoke at any time).
const TOKEN_STORAGE_KEY = 'gpxstudio_drive_token';

function loadPersistedToken(): TokenInfo | null {
    if (!browser) return null;
    try {
        const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
        if (!raw) return null;
        const t = JSON.parse(raw) as TokenInfo;
        if (Date.now() >= t.expires_at) return null;
        return t;
    } catch {
        return null;
    }
}

function persistToken(t: TokenInfo | null) {
    if (!browser) return;
    if (t) {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(t));
    } else {
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
}

// Initialize from session storage on module load.
if (browser) {
    const persisted = loadPersistedToken();
    if (persisted) driveToken.set(persisted);
}

driveToken.subscribe(persistToken);

// ---------------------------------------------------------------------------
// GIS token client
// ---------------------------------------------------------------------------

declare global {
    interface Window {
        google?: {
            accounts: {
                oauth2: {
                    initTokenClient: (config: {
                        client_id: string;
                        scope: string;
                        callback: (response: { access_token: string; expires_in: number; error?: string }) => void;
                        error_callback?: (error: { type: string }) => void;
                    }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
                };
            };
        };
    }
}

type GISTokenClient = ReturnType<NonNullable<typeof window.google>['accounts']['oauth2']['initTokenClient']>;

let tokenClientPromise: Promise<GISTokenClient> | null = null;
const connectionCallbacks: (() => void)[] = [];

function ensureGISLoaded(): Promise<void> {
    if (!browser) return Promise.resolve();
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const existing = document.getElementById('gis-script');
        if (existing) {
            existing.addEventListener('load', () => resolve());
            existing.addEventListener('error', reject);
            return;
        }
        const script = document.createElement('script');
        script.id = 'gis-script';
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = () => resolve();
        script.onerror = reject;
        document.head.appendChild(script);
    });
}

function getClientId(): string {
    const id = env.PUBLIC_GOOGLE_CLIENT_ID;
    if (!id) {
        throw new Error('PUBLIC_GOOGLE_CLIENT_ID is not set. Add it to your .env file.');
    }
    return id;
}

async function getTokenClient() {
    if (tokenClientPromise) return tokenClientPromise;
    tokenClientPromise = (async () => {
        await ensureGISLoaded();
        return window.google!.accounts.oauth2.initTokenClient({
            client_id: getClientId(),
            scope: DRIVE_SCOPES,
            callback: (response) => {
                if (response.error) {
                    console.error('GIS token error:', response.error);
                    driveToken.set(null);
                    return;
                }
                const info: TokenInfo = {
                    access_token: response.access_token,
                    expires_at: Date.now() + response.expires_in * 1000 - 60_000, // 1-min buffer
                };
                driveToken.set(info);
                connectionCallbacks.splice(0).forEach((callback) => callback());
            },
            error_callback: (error) => {
                console.error('GIS error_callback:', error);
            },
        });
    })();
    return tokenClientPromise;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Open the Google consent popup to acquire an access token. */
export async function connectDrive(onConnected?: () => void) {
    if (onConnected) connectionCallbacks.push(onConnected);
    const client = await getTokenClient();
    client.requestAccessToken({ prompt: 'consent' });
}

/** Silently attempt a token refresh (no popup). */
export async function silentRefresh() {
    const client = await getTokenClient();
    client.requestAccessToken({ prompt: '' });
}

/** Disconnect / forget the current token. */
export function disconnectDrive() {
    driveToken.set(null);
}

/** Return a valid access token, triggering a silent refresh if near expiry. */
export async function getAccessToken(): Promise<string | null> {
    const token = get(driveToken);
    if (!token) return null;
    // Proactively refresh when less than 2 minutes remain.
    if (Date.now() >= token.expires_at - 120_000) {
        await silentRefresh();
        const refreshed = get(driveToken);
        return refreshed?.access_token ?? null;
    }
    return token.access_token;
}
