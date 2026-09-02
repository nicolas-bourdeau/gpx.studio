<script lang="ts">
    import { getContext, onMount } from 'svelte';
    import { Check, Cloud, CloudOff, File as FileDoc, FolderOpen, Loader, RefreshCw } from '@lucide/svelte';
    import { Button } from '$lib/components/ui/button';
    import { listDriveFiles, listDriveFolders, type DriveFile } from '$lib/drive/api';
    import { driveConnected } from '$lib/drive/auth';
    import { fileStateCollection } from '$lib/logic/file-state';
    import {
        fileSyncStatus,
        getDriveMappings,
        getSavedFolderId,
        savedFolderId,
        loadDriveFile,
    } from '$lib/drive/sync';

    let files = $state<DriveFile[]>([]);
    let folders = $state<DriveFile[]>([]);
    let folderId = $state<string | null>(getSavedFolderId());
    let folderStack = $state<Array<{ id: string | null; name: string }>>([]);
    let mappings = $state<Map<string, string>>(new Map());
    let loading = $state(false);
    let loadingFileId = $state<string | null>(null);
    let error = $state<string | null>(null);

    const connected = driveConnected;
    const orientation = getContext<'vertical' | 'horizontal'>('orientation');

    async function refresh() {
        if (!$connected) {
            files = [];
            folders = [];
            mappings = new Map();
            return;
        }

        loading = true;
        error = null;
        try {
            const [driveFolders, driveFiles, driveMappings] = await Promise.all([
                listDriveFolders(folderId),
                listDriveFiles(folderId),
                getDriveMappings(),
            ]);
            folders = driveFolders;
            files = driveFiles;
            mappings = new Map(driveMappings.map((mapping) => [mapping.driveFileId, mapping.appFileId]));
        } catch (err) {
            error = err instanceof Error ? err.message : String(err);
        } finally {
            loading = false;
        }
    }

    function navigateInto(folder: DriveFile) {
        folderStack = [...folderStack, { id: folderId, name: folderId ? 'Folder' : 'gpx.studio' }];
        folderId = folder.id;
        refresh();
    }

    function navigateBack() {
        const parent = folderStack.at(-1);
        if (!parent) return;
        folderStack = folderStack.slice(0, -1);
        folderId = parent.id;
        refresh();
    }

    async function loadRemoteFile(file: DriveFile) {
        loadingFileId = file.id;
        await loadDriveFile(file);
        await refresh();
        loadingFileId = null;
    }

    function statusFor(file: DriveFile) {
        const appFileId = mappings.get(file.id);
        if (appFileId && !fileStateCollection.getFile(appFileId)) return 'remote';
        const status = $fileSyncStatus[file.id] ?? (appFileId ? $fileSyncStatus[appFileId] : undefined);
        if (status === 'syncing') return 'syncing';
        if (status === 'error') return 'error';
        return appFileId ? 'synced' : 'remote';
    }

    onMount(() => {
        refresh();
        const unsubscribe = savedFolderId.subscribe((id) => {
            folderId = id;
            folderStack = [];
            refresh();
        });
        const interval = window.setInterval(refresh, 10_000);
        return () => {
            unsubscribe();
            window.clearInterval(interval);
        };
    });
</script>

{#if $connected && orientation === 'vertical'}
    <section class="border-t mt-2 pt-2" aria-label="Google Drive files">
        <div class="flex items-center gap-1 px-1 mb-1">
            <Cloud size="14" class="text-blue-500" />
            <span class="text-xs font-semibold flex-1">Google Drive</span>
            <Button variant="ghost" size="icon" class="size-6" onclick={refresh} disabled={loading} title="Refresh Google Drive files">
                <RefreshCw size="13" class={loading ? 'animate-spin' : ''} />
            </Button>
        </div>
        {#if folderStack.length > 0}
            <button class="text-xs text-muted-foreground px-2 pb-1 hover:underline" onclick={navigateBack}>
                Back to {folderStack.at(-1)?.name}
            </button>
        {:else}
            <div class="text-[11px] text-muted-foreground px-2 pb-1">{folderId ? 'Selected Drive folder' : 'gpx.studio root'}</div>
        {/if}

        {#if loading && files.length === 0}
            <div class="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
                <Loader size="13" class="animate-spin" /> Loading Drive files...
            </div>
        {:else if error}
            <div class="px-2 py-1 text-xs text-red-500" title={error}>Unable to load Drive files</div>
        {:else if folders.length === 0 && files.length === 0}
            <div class="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
                <FolderOpen size="13" /> No GPX files in the selected folder
            </div>
        {:else}
            {#each folders as folder (folder.id)}
                <button class="flex items-center gap-2 w-full text-left rounded px-2 py-1 text-xs hover:bg-accent" onclick={() => navigateInto(folder)}>
                    <FolderOpen size="14" class="shrink-0 text-yellow-500" />
                    <span class="truncate">{folder.name}</span>
                </button>
            {/each}
            {#each files as file (file.id)}
                {@const status = statusFor(file)}
                <button
                    class="flex items-center gap-2 w-full text-left rounded px-2 py-1 text-xs hover:bg-accent"
                    class:opacity-60={status === 'syncing'}
                    onclick={() => status === 'remote' ? loadRemoteFile(file) : undefined}
                    title={status === 'remote' ? 'Download from Google Drive' : status === 'synced' ? 'Loaded and synced' : status === 'syncing' ? 'Syncing' : 'Sync error'}
                >
                    <FileDoc size="14" class="shrink-0 text-blue-500" />
                    <span class="truncate flex-1">{file.name}</span>
                    {#if status === 'syncing' || loadingFileId === file.id}
                        <Loader size="14" class="shrink-0 animate-spin text-blue-500" />
                    {:else if status === 'synced'}
                        <Check size="14" class="shrink-0 text-green-500" />
                    {:else if status === 'error'}
                        <CloudOff size="14" class="shrink-0 text-red-500" />
                    {:else}
                        <Cloud size="14" class="shrink-0 text-muted-foreground" />
                    {/if}
                </button>
            {/each}
        {/if}
    </section>
{/if}
