<script lang="ts">
    import { onDestroy } from 'svelte';
    import type { MemoryBinding } from '../../../core/memory-scope';
    import { scanMemorySources, saveMemoryCandidate } from '../../../core/memory-import';
    import { rendererClient as client } from '../../plugin/renderer-client';
    export let verifyImportScope: (ids:string[], writing:boolean) => Promise<void>;
    export let binding: MemoryBinding;
    export let available: { id:string; name:string }[];
    export let writable: boolean;
    export let busy: boolean;
    export let t: (key:string) => string;
    export let review: () => void;
    let boxes = available.map(n => n.id);
    let selected: string[] = [];
    let result: Awaited<ReturnType<typeof scanMemorySources>> | undefined;
    let scanned = 0, saved = 0, page = 0;
    let error = '', cancelled = false;
    const pageSize = 8;
    const access = {
        refresh: verifyImportScope,
        read: (id:string) => !cancelled && available.some(n => n.id === id),
        write: () => !cancelled && writable,
    };
    onDestroy(() => { cancelled = true; });
    $: if (result && boxes.some(id => !available.some(n => n.id === id))) {
        result = undefined;
        selected = [];
        error = t('importAccess');
    }
    function fail(e:unknown) {
        const key = e instanceof Error ? e.message : '';
        error = cancelled ? t('importStopped') : t(['importAccess','moved','stale','duplicate','verify'].includes(key) ? key : 'importError');
    }
    async function scan() {
        busy = true;
        cancelled = false;
        error = '';
        selected = [];
        result = undefined;
        scanned = saved = page = 0;
        try {
            result = await scanMemorySources(client,binding,[...boxes],access,n => scanned = n);
        } catch (e) { fail(e); }
        finally { busy = false; }
    }
    async function save() {
        if (!result || !selected.length || busy) return;
        busy = true;
        cancelled = false;
        error = '';
        const batch = result.candidates.filter(c => selected.includes(c.source.id));
        try {
            for (const item of batch) {
                if (cancelled || !result) break;
                await saveMemoryCandidate(client,binding,access,item);
                saved++;
                selected = selected.filter(id => id !== item.source.id);
                if (result) result.candidates = result.candidates.filter(c => c !== item);
            }
            page = 0;
        } catch (e) { fail(e); page = 0; }
        finally { busy = false; }
    }
</script>
<h3>{t('build')}</h3>
<p>{t('buildInfo')}</p>
{#if !result}
    <div class="books">
        {#each available as book}
            <label><input type="checkbox" disabled={busy} value={book.id} bind:group={boxes}/>{book.name}</label>
        {/each}
    </div>
    <div class="row">
        <button class="b3-button" disabled={busy || !boxes.length} on:click={scan}>{t('scan')} · {boxes.length}</button>
        <button class="b3-button b3-button--outline" disabled={busy} on:click={() => boxes = boxes.length ? [] : available.map(n => n.id)}>{t(boxes.length ? 'clearBooks' : 'allBooks')}</button>
        {#if busy}<span role="status">{t('scanned')} {scanned}</span>{/if}
    </div>
{:else}
    <p role="status">{t('scanned')} {result.scanned} · {t('excluded')} {result.excluded} · {t('unchanged')} {result.unchanged} · {t('repeats')} {result.duplicates} · {t('failed')} {result.failed}</p>
    <div class="row">
        <strong>{t('candidates')} {result.candidates.length}</strong>
        <button class="b3-button b3-button--outline" disabled={busy} on:click={() => {result = undefined; selected = []; error = '';}}>{t('range')}</button>
    </div>
    {#if result.candidates.length}
        <p>{t('buildWarning')}</p>
        {#each result.candidates.slice(page*pageSize,(page+1)*pageSize) as item (item.source.id)}
            <article>
                <label><input type="checkbox" disabled={busy || !writable} value={item.source.id} bind:group={selected}/>
                    <strong>{item.source.title}</strong>
                </label>
                <p>{item.text}</p>
                <a href={'siyuan://blocks/'+item.source.id}>{available.find(n=>n.id===item.source.box)?.name} · {item.source.updated.slice(0,8)} ↗︎</a>
                {#if item.previous}<a href={'siyuan://blocks/'+item.previous}>{t('sourceChanged')} ↗︎</a>{/if}
            </article>
        {/each}
        <div class="row">
            {#if page>0}<button class="b3-button b3-button--outline" disabled={busy} on:click={()=>page--}>{t('prev')}</button>{/if}
            {#if (page+1)*pageSize<result.candidates.length}<button class="b3-button b3-button--outline" disabled={busy} on:click={()=>page++}>{t('next')}</button>{/if}
            <button class="b3-button" disabled={!writable || busy || !selected.length} on:click={save}>{t('toPending')} · {selected.length}</button>
        </div>
        {#if !writable}<p>{t('readonly')}</p>{/if}
    {:else}<p>{t('noneLeft')}</p>{/if}
{/if}
{#if busy}<button class="b3-button b3-button--outline" disabled={cancelled} on:click={()=>cancelled=true}>{t('stopScan')}</button>{/if}
{#if error}<p role="alert">{error}</p>{/if}
{#if saved}<div class="row" role="status">{t('sent')} {saved}<button class="b3-button b3-button--outline" disabled={busy} on:click={review}>{t('organize')} ›</button></div>{/if}
<style>
    .books {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(175px,100%),1fr));gap:12px;margin:16px 0}
    label,.row {display:flex;align-items:center;gap:10px;min-width:0}
    input {flex:none;margin:0}
    .row {flex-wrap:wrap;margin:14px 0}
    p {color:var(--mcp-config-caption-color);line-height:1.65;margin:8px 0}
    article {border-top:1px solid var(--mcp-config-border);padding:14px 0}
    a {color:var(--b3-theme-primary);margin-right:14px}
    [role=alert] {color:var(--b3-card-error-color)}
</style>
