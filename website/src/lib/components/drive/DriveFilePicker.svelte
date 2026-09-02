<script lang="ts">
    import { onMount } from 'svelte';
    import { disconnectDrive, driveConnected } from '$lib/drive/auth';
    import { DRIVE_ROOT_ID, listDriveFiles, listDriveFolders, listTrashedDriveFiles, restoreDriveFile, createDriveFolder, type DriveFile } from '$lib/drive/api';
    import { clearSavedFolderId, getSavedFolderId, loadDriveFile, saveFolderId } from '$lib/drive/sync';
    import { Folder, File as FileDoc, Plus, ChevronRight, X } from '@lucide/svelte';
    import { Button } from '$lib/components/ui/button';

    let { onClose }: { onClose?: () => void } = $props();

    let currentFolderId = $state<string | null>(getSavedFolderId());
    let folderStack = $state<Array<{ id: string; name: string }>>([]);
    let folders = $state<DriveFile[]>([]);
    let files = $state<DriveFile[]>([]);
    let loading = $state(false);
    let newFolderName = $state('');
    let showNewFolder = $state(false);
    let browsingMyDrive = $state(false);
    let showTrash = $state(false);
    let trashedFiles = $state<DriveFile[]>([]);
    let restoringFileId = $state<string | null>(null);

    const connected = driveConnected;

    async function refresh() {
        if (!$connected) return;
        loading = true;
        try {
            [folders, files] = await Promise.all([
                listDriveFolders(currentFolderId),
                listDriveFiles(currentFolderId),
            ]);
        } finally {
            loading = false;
        }
    }

    async function refreshTrash() {
        loading = true;
        try {
            trashedFiles = await listTrashedDriveFiles();
        } finally {
            loading = false;
        }
    }

    async function restoreFile(file: DriveFile) {
        restoringFileId = file.id;
        await restoreDriveFile(file.id);
        trashedFiles = trashedFiles.filter((item) => item.id !== file.id);
        restoringFileId = null;
    }

    onMount(refresh);

    function navigateInto(folder: DriveFile) {
        folderStack = [...folderStack, { id: currentFolderId ?? '__root__', name: currentFolderId ? (folderStack.at(-1)?.name ?? 'Root') : 'Root' }];
        currentFolderId = folder.id;
        refresh();
    }

    function browseMyDrive() {
        browsingMyDrive = true;
        folderStack = [{ id: null, name: 'gpx.studio' }];
        currentFolderId = DRIVE_ROOT_ID;
        refresh();
    }

    function navigateBack() {
        const parent = folderStack.at(-1);
        if (!parent) return;
        folderStack = folderStack.slice(0, -1);
        currentFolderId = parent.id === '__root__' ? null : parent.id;
        if (currentFolderId === null) browsingMyDrive = false;
        refresh();
    }

    function setAsDefault() {
        if (currentFolderId) saveFolderId(currentFolderId);
        else clearSavedFolderId();
    }

    async function handleCreateFolder() {
        if (!newFolderName.trim()) return;
        await createDriveFolder(newFolderName.trim(), currentFolderId);
        newFolderName = '';
        showNewFolder = false;
        await refresh();
    }

    async function openDriveFile(file: DriveFile) {
        await loadDriveFile(file);
        onClose?.();
    }

    function toggleTrash() {
        showTrash = !showTrash;
        if (showTrash) refreshTrash();
    }
</script>

<div class="flex flex-col gap-2 p-4 min-w-[320px]">
    <div class="flex items-center justify-between mb-2">
        <h3 class="font-semibold text-sm">Google Drive — gpx.studio</h3>
        <div class="flex items-center gap-1">
            <Button size="sm" variant="ghost" onclick={disconnectDrive}>Disconnect</Button>
            {#if onClose}
                <Button variant="ghost" size="icon" onclick={onClose}><X size="16" /></Button>
            {/if}
        </div>
    </div>

    <!-- Breadcrumb -->
    {#if folderStack.length > 0}
        <button class="text-xs text-muted-foreground flex items-center gap-1 hover:underline" onclick={navigateBack}>
            ← Back
        </button>
    {/if}

    {#if showTrash}
        <div class="flex items-center justify-between">
            <button class="text-xs text-muted-foreground hover:underline" onclick={toggleTrash}>Back to folders</button>
            <span class="text-xs font-semibold">Drive Trash</span>
        </div>
        {#if loading}
            <p class="text-xs text-muted-foreground">Loading trash...</p>
        {:else if trashedFiles.length === 0}
            <p class="text-xs text-muted-foreground italic">No deleted GPX files found</p>
        {:else}
            {#each trashedFiles as file}
                <div class="flex items-center gap-2 text-sm rounded px-2 py-1">
                    <FileDoc size="16" class="text-blue-500" />
                    <span class="truncate flex-1">{file.name}</span>
                    <Button size="sm" variant="outline" onclick={() => restoreFile(file)} disabled={restoringFileId === file.id}>
                        {restoringFileId === file.id ? 'Restoring...' : 'Restore'}
                    </Button>
                </div>
            {/each}
        {/if}
    {:else if loading}
        <p class="text-xs text-muted-foreground">Loading…</p>
    {:else}
        <!-- Folders -->
        {#each folders as folder}
            <button
                class="flex items-center gap-2 text-sm hover:bg-accent rounded px-2 py-1 text-left"
                onclick={() => navigateInto(folder)}
            >
                <Folder size="16" class="text-yellow-500" />
                {folder.name}
                <ChevronRight size="14" class="ml-auto text-muted-foreground" />
            </button>
        {/each}

        <!-- Files -->
        {#each files as file}
            <button
                class="flex items-center gap-2 text-sm hover:bg-accent rounded px-2 py-1 text-left"
                onclick={() => openDriveFile(file)}
            >
                <FileDoc size="16" class="text-blue-500" />
                {file.name}
            </button>
        {/each}

        {#if folders.length === 0 && files.length === 0}
            <p class="text-xs text-muted-foreground italic">Empty folder</p>
        {/if}
    {/if}

    {#if !showTrash}
        <Button size="sm" variant="ghost" onclick={toggleTrash}>View Drive Trash</Button>
    {/if}

    <!-- New folder -->
    {#if showNewFolder}
        <div class="flex gap-1 mt-1">
            <input
                class="border rounded px-2 py-1 text-xs flex-1"
                bind:value={newFolderName}
                placeholder="Folder name"
                onkeydown={(e) => e.key === 'Enter' && handleCreateFolder()}
            />
            <Button size="sm" onclick={handleCreateFolder}>Create</Button>
            <Button size="sm" variant="ghost" onclick={() => { showNewFolder = false; }}>Cancel</Button>
        </div>
    {:else}
        <div class="flex gap-2 mt-1">
            <Button size="sm" variant="outline" onclick={() => { showNewFolder = true; }}>
                <Plus size="14" /> New folder
            </Button>
            <Button size="sm" variant="outline" onclick={setAsDefault}>
                {currentFolderId ? 'Use this folder for new files' : 'Use gpx.studio root for new files'}
            </Button>
            {#if !browsingMyDrive && !currentFolderId}
                <Button size="sm" variant="outline" onclick={browseMyDrive}>Browse My Drive</Button>
            {/if}
        </div>
    {/if}
</div>
