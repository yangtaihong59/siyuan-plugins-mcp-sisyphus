<script lang="ts">
    import { onDestroy, onMount, tick } from 'svelte';
    import type { ReviewState } from '../plugin/builtin-features';
    import type { InlineComparison } from './inline-comparison';
    import { readingDocument, confirmedText, readerKey } from './reading-document';
    import { inReadingFilter, loadReadingMarks, readingRows, saveReadingMark, stepReading,
        type ReadingFilter, type ReadingMarks, type ReadingParagraph, type ReadingRow, type ReadingStorage } from './reading-progress';

    export let documentID: string;
    export let sourceEditor: HTMLElement | null;
    export let storage: ReadingStorage;
    export let features: ReviewState;
    export let comparison: InlineComparison | undefined;
    export let reveal: (id: string) => Promise<void>;
    export let labels: Record<string, string>;

    const key = readerKey(documentID);
    let paragraphs: ReadingParagraph[] = [];
    let marks: ReadingMarks = {};
    let active = '';
    let filter: ReadingFilter = 'all';
    let list: HTMLElement;
    let filters: HTMLElement;
    let loaded = false, partial = false, busy = false, disposed = false;
    let error = '';
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const observer = new MutationObserver(schedule);
    $: {
        observer.disconnect();
        if (sourceEditor) observer.observe(sourceEditor, {subtree: true, childList: true, characterData: true});
    }
    $: rows = readingRows(paragraphs, marks);
    $: readCount = rows.filter(row => row.state === 'read').length;
    $: changed = new Map(rows.filter(row => row.state === 'changed').map(row => [row.id, row]));
    $: visible = rows.filter(row => inReadingFilter(row, filter));
    $: percent = rows.length ? Math.floor(readCount * 100 / rows.length) : 0;
    $: comparison?.setReading({changed, remind: features.remind, confirm: mark, select, handleKey});

    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(refresh, 750);
    }
    export async function refresh() {
        if (disposed) return;
        if (busy) { schedule(); return; }
        const request = ++generation;
        try {
            const [data, saved] = await Promise.all([readingDocument(documentID), loadReadingMarks(storage, key)]);
            if (disposed || request !== generation) return;
            paragraphs = data.paragraphs;
            partial = data.partial;
            marks = saved;
            loaded = true;
            error = '';
        } catch {
            if (!disposed && request === generation) error = labels.reading_load_failed;
        }
    }
    onMount(() => {
        void refresh();
        window.addEventListener('focus', schedule);
    });
    onDestroy(() => {
        disposed = true;
        clearTimeout(timer);
        observer.disconnect();
        window.removeEventListener('focus', schedule);
        comparison?.setReading();
    });

    async function mark(row: ReadingRow) {
        if (busy || disposed) return;
        generation++;
        busy = true;
        error = '';
        try {
            const next = await saveReadingMark(storage, key, row, () => confirmedText(sourceEditor, row.id));
            if (disposed) return;
            marks = next;
            active = row.id;
            await tick();
            if (document.activeElement === document.body || document.activeElement?.closest('.sisyphus-reread')) {
                filters?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll: true});
            }
        } catch (e) {
            if (disposed) return;
            if (e instanceof Error && e.message === 'reading_changed') {
                busy = false;
                await refresh();
                error = labels.reading_conflict;
            } else error = labels.reading_save_failed;
        } finally { busy = false; }
    }
    async function select(id: string) {
        active = id;
        await tick();
        if (disposed || active !== id) return;
        list?.querySelector('[data-reading-id="' + id + '"]')?.scrollIntoView({block: 'nearest'});
    }
    async function focus(row: ReadingRow) {
        if (!row) return;
        error = '';
        comparison?.showReading(row.id);
        await select(row.id);
        if (disposed || active !== row.id) return;
        if (document.activeElement?.closest('.sisyphus-round-changes')) {
            filters?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll: true});
        }
        try { await reveal(row.id); }
        catch { if (!disposed && active === row.id) error = labels.review_compare_missing; }
    }
    function choose(next: ReadingFilter) {
        filter = next;
        active = '';
        comparison?.showReading('');
        if (list) list.scrollTop = 0;
    }
    function step(next: ReadingFilter, direction: 1 | -1) {
        const row = stepReading(rows, next, active, direction);
        if (!row) return;
        filter = next;
        void focus(row);
    }
    export function handleKey(event: KeyboardEvent) {
        if ((!features.readKeys && event.key !== 'Escape') || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey
            || event.shiftKey || !['j', 'k', 'i', 'u', 'p', 'Escape'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') { choose('all'); return; }
        const next = event.key === 'i' ? 'changed' : ['u','p'].includes(event.key) ? 'unread' : filter;
        step(next, ['k','p'].includes(event.key) ? -1 : 1);
    }
</script>

{#if error}<p class="notice" role="alert">{error}</p>{/if}
{#if loaded}
    <div class="progress">
        <div class="ring" style:--progress={percent + '%'} aria-hidden="true"><span>{percent}%</span></div>
        <div class="stats">
            <strong aria-live="polite">{labels.reading_progress.replace('{read}', String(readCount)).replace('{total}', String(rows.length))}</strong>
            {#if features.remind && changed.size}
                <button class="changed" aria-keyshortcuts={features.readKeys ? "I" : undefined} title={(features.readDiff ? labels.reading_next_changed : labels.reading_changed) + (features.readKeys ? ' (I)' : '')}
                    on:click={() => step('changed', 1)}>{labels.reading_changed_count.replace('{n}', String(changed.size))} ›</button>
            {:else}
                <span>{rows.length && readCount === rows.length ? labels.reading_done : labels.reading_tip}</span>
            {/if}
        </div>
    </div>
    {#if partial}<p class="notice">{labels.reading_partial}</p>{/if}
    <div class="reading-filters" bind:this={filters}>
        <button aria-pressed={filter === 'all'} on:click={() => choose('all')}>{labels.reading_all}</button>
        <button aria-pressed={filter === 'unread'} title={labels.reading_unread + (features.readKeys ? ' (U / P)' : '')} on:click={() => choose('unread')}>{labels.reading_unread} {rows.length - readCount}</button>
        <button aria-pressed={filter === 'changed'} on:click={() => choose('changed')}>{labels.reading_changed_short} {changed.size}</button>
        <div class="steps">
            <button class="prev" disabled={!visible.length} title={labels.reading_prev + (features.readKeys ? ' (K)' : '')} aria-label={labels.reading_prev} on:click={() => step(filter, -1)}></button>
            <button class="next" disabled={!visible.length} title={labels.reading_next + (features.readKeys ? ' (J)' : '')} aria-label={labels.reading_next} on:click={() => step(filter, 1)}></button>
        </div>
    </div>
    <div class="reading-list" bind:this={list}>
        {#each visible as row (row.id)}
            {@const action = row.state === 'changed' ? labels.reading_reread : row.state === 'read' ? labels.reading_unmark : labels.reading_mark}
            <div class="paragraph" data-reading-id={row.id} data-state={!features.remind && row.state === 'changed' ? 'unread' : row.state} class:active={row.id === active}>
                <button class="passage" on:click={() => focus(row)} title={row.text}>
                    <span class="caption">{labels.reading_number.replace('{n}', String(row.number))}
                        {#if features.remind && row.state === 'changed'}<strong>{labels.reading_changed}</strong>
                        {:else if row.state === 'read'}<span>{labels.reading_read}</span>{/if}
                    </span>
                    <span class="snippet">{row.text}</span>
                </button>
                <button class="mark" aria-label={action} title={action} disabled={busy} on:click={() => mark(row)}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="m6 10 3 3 5-6"/></svg>
                </button>
            </div>
        {:else}
            <p class="notice">{!rows.length ? labels.reading_empty : filter === 'changed' ? labels.reading_no_changes : labels.reading_done}</p>
        {/each}
    </div>
{:else if !error}
    <p class="notice">{labels.reading_loading}</p>
{/if}
<style lang="scss">@use './ReadingPanel';</style>
