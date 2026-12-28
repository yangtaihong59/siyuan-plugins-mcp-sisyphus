<script lang="ts">
    import { onMount } from 'svelte';
    import { reviewMemory, moveReviewedMemory } from '../../../core/memory-review';
    import type { MemoryBinding } from '../../../core/memory-scope';
    import type { Folder } from '../../../core/memory-folders';
    import { rendererClient as client } from '../../plugin/renderer-client';

    export let binding: MemoryBinding;
    export let permission: string;
    export let t: (key: string) => string;
    export let busy: boolean;
    let queue: Folder = 'pending';
    let project = '';
    let result: Awaited<ReturnType<typeof reviewMemory>> | undefined;
    let confirm = '';
    let error = '';
    const perms = {
        canRead: (id: string) => id === binding.notebookId && permission !== 'none',
        canWrite: () => ['rw','rwd'].includes(permission),
        canDelete: () => permission === 'rwd',
    };
    async function load(page = 1, move?: { documentID: string; updated: string; revision: string }) {
        busy = true;
        error = confirm = '';
        result = undefined;
        try {
            if (move) await moveReviewedMemory(client, binding, perms, queue, move, project || undefined);
            result = await reviewMemory(client, perms, binding, {queue, project: queue === 'active' && project || undefined, page});
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            error = ['duplicate','moved','stale','verify','write'].includes(msg) ? t(msg) : msg;
        } finally { busy = false; }
    }
    onMount(() => { void load(); });
    $: action = queue === 'active' ? 'forget' : queue === 'pending' ? 'approve' : 'restore';
</script>

<h3>{t('organize')}</h3>
<p>{t('reviewHint')}</p>
<div class="sisy-review-row">
    <select aria-label={t('organize')} class="b3-select" bind:value={queue} disabled={busy} on:change={() => {project = ''; void load();}}>
        <option value="pending">{t('pending')}</option>
        <option value="active">{t('published')}</option>
        <option value="archive">{t('archive')}</option>
    </select>
    {#if binding.entries.length}
        <label>{t(queue === 'active' ? 'scopeLabel' : 'publishTo')}
            <select class="b3-select" bind:value={project} disabled={busy} on:change={() => {confirm = ''; if (queue === 'active') void load();}}>
                <option value="">{t('common')}</option>
                {#each binding.entries as entry}<option value={entry.name}>{entry.name}</option>{/each}
            </select>
        </label>
    {/if}
    <button class="b3-button b3-button--outline" disabled={busy} on:click={() => load()}>{t('refresh')}</button>
</div>
{#if error}<p role="alert">{error}</p>{/if}
{#if result}
    {#each result.items as item}
        <article>
            <a href={'siyuan://blocks/' + item.documentID}>{item.title} ↗︎</a>
            <p class="sisy-review-excerpt">{item.excerpt}</p>
            {#if item.truncated}<p><strong>{t('reviewTruncated')}</strong></p>{/if}
            {#each item.suggestions as suggestion}
                {#if suggestion.otherID}<a href={'siyuan://blocks/' + suggestion.otherID}>{t(suggestion.kind)} ↗︎</a>
                {:else}<small>{t(suggestion.kind)}</small>{/if}
            {/each}
            {#if permission === 'rwd' || (permission === 'rw' && queue !== 'active')}
                <div class="sisy-review-row">
                    {#if confirm === item.documentID}
                        <span>{item.title} → {queue === 'active' ? t('archive') : project || t('common')}</span>
                        <button class="b3-button" on:click={() => load(1,item)}>{t('confirmMove')}</button>
                        <button class="b3-button b3-button--outline" on:click={() => confirm = ''}>{t('cancel')}</button>
                    {:else}
                        <button class="b3-button b3-button--outline" on:click={() => confirm = item.documentID}>{t('action_' + action)}</button>
                    {/if}
                </div>
            {/if}
        </article>
    {:else}<p>{t('queueEmpty')}</p>{/each}
    <div class="sisy-review-row">
        {#if result.page > 1}<button class="b3-button b3-button--outline" on:click={() => load(result.page - 1)}>{t('prev')}</button>{/if}
        {#if result.hasMore}<button class="b3-button b3-button--outline" on:click={() => load(result.page + 1)}>{t('next')}</button>{/if}
    </div>
{/if}

<style>
    .sisy-review-row {display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin-top:12px}
    select {max-width:100%}
    article {border-top:1px solid var(--mcp-config-border); margin-top:16px; padding-top:16px}
    p,small {color:var(--mcp-config-caption-color); line-height:1.6; overflow-wrap:anywhere}
    .sisy-review-excerpt {white-space:pre-wrap}
    a {color:var(--b3-theme-primary)}
    [role=alert] {color:var(--b3-card-error-color)}
</style>
