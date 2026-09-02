<script lang="ts">
    import { connectDrive, disconnectDrive, driveConnected } from '$lib/drive/auth';
    import { syncStatus } from '$lib/drive/sync';
    import { Cloud, CloudOff, Loader } from '@lucide/svelte';
    import { Button } from '$lib/components/ui/button';

    let { onConnected, onManage }: { onConnected?: () => void; onManage?: () => void } = $props();
    const connected = driveConnected;
    const status = syncStatus;
</script>

{#if $connected}
    <Button
        variant="ghost"
        size="sm"
        onclick={onManage}
        title="Google Drive settings"
        class="gap-1"
    >
        {#if $status === 'syncing'}
            <Loader size="16" class="animate-spin text-blue-500" />
        {:else if $status === 'error'}
            <CloudOff size="16" class="text-red-500" />
        {:else}
            <Cloud size="16" class="text-green-500" />
        {/if}
        <span class="hidden md:block text-xs">Drive</span>
    </Button>
{:else}
    <Button
        variant="ghost"
        size="sm"
        onclick={() => connectDrive(onConnected)}
        title="Connect Google Drive for auto-save"
        class="gap-1"
    >
        <CloudOff size="16" class="text-muted-foreground" />
        <span class="hidden md:block text-xs">Connect Drive</span>
    </Button>
{/if}
