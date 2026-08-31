<script lang="ts">
    import { onMount } from 'svelte';
    import { driveConnected } from '$lib/drive/auth';
    import { listDriveFiles, listDriveFolders, createDriveFolder, type DriveFile } from '$lib/drive/api';
    import { getSavedFolderId, saveFolderId } from '$lib/drive/sync';
    import { loadFiles } from '$lib/logic/file-actions';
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

    onMount(refresh);

    function navigateInto(folder: DriveFile) {
        folderStack = [...folderStack, { id: currentFolderId ?? '__root__', name: currentFolderId ? (folderStack.at(-1)?.name ?? 'Root') : 'Root' }];
        currentFolderId = folder.id;
        refresh();
    }

    function navigateBack() {
        const parent = folderStack.at(-1);
        if (!parent) return;
        folderStack = folderStack.slice(0, -1);
        currentFolderId = parent.id === '__root__' ? null : parent.id;
        refresh();
    }

    function setAsDefault() {
        if (currentFolderId) saveFolderId(currentFolderId);
    }

    async function handleCreateFolder() {
        if (!newFolderName.trim()) return;
        await createDriveFolder(newFolderName.trim(), currentFolderId);
        newFolderName = '';
        showNewFolder = false;
        await refresh();
    }

    async function openDriveFile(file: DriveFile) {
        const { downloadDriveFile } = await import('$lib/drive/api');
        const gpxContent = await downloadDriveFile(file.id);
        const blob = new Blob([gpxContent], { type: 'application/gpx+xml' });
        const f = new File([blob], file.name, { type: 'application/gpx+xml' });
        await loadFiles([f] as unknown as FileList);
        onClose?.();
    }
</script>

<div class="flex flex-col gap-2 p-4 min-w-[320px]">
    <div class="flex items-center justify-between mb-2">
        <h3 class="font-semibold text-sm">Google Drive — gpx.studio</h3>
        {#if onClose}
            <Button variant="ghost" size="icon" onclick={onClose}><X size="16" /></Button>
        {/if}
    </div>

    <!-- Breadcrumb -->
    {#if folderStack.length > 0}
        <button class="text-xs text-muted-foreground flex items-center gap-1 hover:underline" onclick={navigateBack}>
            ← Back
        </button>
    {/if}

    {#if loading}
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
            {#if currentFolderId}
                <Button size="sm" variant="outline" onclick={setAsDefault}>Use as default</Button>
            {/if}
        </div>
    {/if}
</div>
