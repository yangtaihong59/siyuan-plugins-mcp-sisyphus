<script lang="ts">
    import MemoryImport from './MemoryImport.svelte';
    import MemoryReview from './MemoryReview.svelte';
    import type { ToolConfig } from '../../../core/config';
    import { bindMemory, previewMemory, type MemoryPreview } from '../../../core/memory-setup';
    import { getHPathByID } from '../../../api/document';
    import { rendererClient as client } from '../../plugin/renderer-client';
    import { queryMemory } from '../../../core/memory-query';
    import { addCoreNote, memoryHookSettings } from './memory-logic';

    export let verifyImportScope: (ids:string[], writing:boolean) => Promise<void>;
    export let memory: ToolConfig['memory'];
    export let notebooks: { id: string; name: string; closed?: boolean }[];
    export let permissions: Record<string, string>;
    export let getLabel: (key: string, fallback: string) => string;
    export let save: (next: ToolConfig['memory']) => Promise<void>;
    export let onPermissions: () => void;
    export let onTools: () => void;
    const t = (key: string) => getLabel('memory_' + key, key);
    const link = (id: string) => 'siyuan://blocks/' + id;
    let hookProject = '';
    $: if (binding && !binding.entries.some(e => e.name === hookProject)) hookProject = binding.entries[0]?.name ?? '';
    let chosen = '';
    let root = '';
    let loaded = '';
    let plan: MemoryPreview | undefined;
    let busy = false;
    let error = '';
    let notice = '';
    let semantic = false, linked = false;
    let view: 'import' | 'review' | 'home' | 'add' | 'preview' | 'projects' | 'unlink' = 'home';
    let project = '', query = '', title = '', body = '', draft = '', created = '';
    let names: string[] = [];
    let result: Awaited<ReturnType<typeof queryMemory>> | undefined;
    $: binding = memory.binding;
    $: available = notebooks.filter(n => !n.closed && permissions[n.id] !== 'none');
    $: notebook = available.find(n => n.id === (binding?.notebookId ?? chosen));
    $: writable = !!notebook && ['rw', 'rwd'].includes(permissions[notebook.id]);
    $: needsWrite = plan?.rows.some(row => !row.id);
    $: if (binding && notebook && loaded !== binding.rootId) {
        loaded = binding.rootId;
        root = '';
        void run(async () => { root = await getHPathByID(client, loaded); });
    }
    $: if (!memory.enabled || !notebook) result = undefined;

    async function run(task: () => Promise<void>) {
        busy = true;
        error = notice = '';
        try { await task(); }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            error = getLabel('memory_' + msg, msg);
            plan = undefined;
        } finally { busy = false; }
    }
    function show(next: typeof view) {
        view = next;
        plan = result = undefined;
        error = notice = draft = query = project = created = '';
        names = binding?.entries.map(entry => entry.name) ?? [];
        if (next === 'preview' && memory.actions.boot) void check();
    }
    async function persist(next: ToolConfig['memory']) {
        await save(next);
        show('home');
        if (!next.binding) chosen = loaded = root = title = body = '';
        notice = next.enabled ? t('done') : '';
    }
    function choose(id: string) {
        chosen = id;
        plan = undefined;
        error = '';
        if (id) void run(async () => { plan = await previewMemory(client, id, '/AI 记忆', []); });
    }
    function enable() {
        return run(async () => {
            if (!plan || !notebook || plan.notebookId !== notebook.id) return;
            const next = await bindMemory(client, plan, () => writable);
            await persist({ ...memory, binding: next, enabled: true });
        });
    }
    function check() {
        return run(async () => {
            result = undefined;
            result = await queryMemory(client, {canRead: id => notebook?.id === id}, memory, {
                action: query.trim() ? 'recall' : 'boot', project: project || undefined, query, semantic, linked,
            });
        });
    }
    function add() {
        return run(async () => {
            const current = binding!;
            const id = await addCoreNote(client, current, () => writable && memory.binding === current && memory.enabled, title, body);
            show('home');
            title = body = '';
            created = id;
        });
    }
    function changeProjects(next: string[]) {
        return run(async () => {
            const current = binding!;
            const preview = await previewMemory(client, current.notebookId, root, next);
            for (const [index, name] of next.entries()) {
                const previous = current.entries.find(entry => entry.name === name);
                if (previous && (preview.rows[6 + index * 2].id !== previous.project ||
                    preview.rows[7 + index * 2].id !== previous.handoff)) throw new Error('moved');
            }
            if (preview.rows[0].id !== current.rootId || preview.rows[1].id !== current.core ||
                preview.rows[2].id !== current.projects || preview.rows[3].id !== current.handoffs) throw new Error('moved');
            names = next;
            draft = '';
            plan = preview;
        });
    }
</script>

<div class="sisy-memory-panel" aria-busy={busy}>
    {#if !binding}
        <section>
            <h3>{t('pick')}</h3>
            <p>{t('hint')}</p>
            <div class="sisy-memory-row">
                <select class="b3-select" aria-label={t('pick')} value={chosen} disabled={busy} on:change={e => choose(e.currentTarget.value)}>
                    <option value="">{t('choose')}</option>
                    {#each available as n}
                        <option value={n.id}>{n.name}{available.some(other => other.name === n.name && other.id !== n.id) ? ' · ' + n.id : ''}</option>
                    {/each}
                </select>
                <button class="b3-button" disabled={busy || !plan || !notebook || (needsWrite && !writable)} on:click={enable}>{t('confirm')}</button>
            </div>
            {#if !available.length}<p>{t('none')}</p>{/if}
            {#if plan && notebook}
                <p>{t('destination')}　{notebook.name} › AI 记忆</p>
                {#if plan.rows[0].id}<p>{t('reuse')}</p>{/if}
                <details><summary>{t('preview')}</summary>
                    {#each plan.rows as row}<p>{t(row.id ? 'existing' : 'missing')}　{row.path}</p>{/each}
                </details>
            {/if}
            {#if error && chosen}<button class="sisy-memory-plain" disabled={busy} on:click={() => choose(chosen)}>{t('retry')}</button>{/if}
        </section>
    {:else}
        <section class="sisy-memory-status">
            <div>
                <h3><i class:sisy-memory-active={memory.enabled && notebook}></i>{t(!notebook ? 'unavailable' : memory.enabled ? 'active' : 'off')}</h3>
                {#if notebook}
                    <p>{t('destination')}　<a href={link(binding.rootId)}>{notebook.name} › {root.slice(1) || 'AI 记忆'}</a></p>
                {/if}
            </div>
            <input class="b3-switch" type="checkbox" aria-label={t('tool_title')} checked={memory.enabled}
                disabled={busy || (!notebook && !memory.enabled)}
                on:change={e => { e.currentTarget.checked = memory.enabled; void run(() => persist({...memory, enabled: !memory.enabled})); }}/>
        </section>
        {#if !notebook}
            <p>{t('none')}</p>
        {:else if !memory.enabled}
            <p>{t('paused')}</p>
        {:else}
            {#if notice}<p role="status">{notice}</p>{/if}
            {#if created}<p role="status">{t('saved')}　<a href={link(created)}>{t('original')} ↗︎</a></p>{/if}
            {#if !memory.actions.boot || !memory.actions.recall}
                <p>{t('restricted')} <button class="sisy-memory-plain" on:click={onTools}>{t('tools')}</button></p>
            {/if}
            {#if view === 'home'}
                <section>
                    <h3>{t('common')}</h3>
                    <p>{t('guide')}</p>
                    {#if !writable}<p>{t('readonly')} <button class="sisy-memory-plain" on:click={onPermissions}>{t('permissions')} ›</button></p>{/if}
                    <div class="sisy-memory-row">
                        {#if writable}<button class="b3-button" disabled={busy} on:click={() => show('add')}>＋ {t('add')}</button>{/if}
                        <a href={link(binding.core)}>{t('open')} ↗︎</a>
                    </div>
                    <div class="sisy-memory-split">
                        <div><h3>{t('test')}</h3><p>{t('testHint')}</p></div>
                        <button class="b3-button b3-button--outline" disabled={busy || (!memory.actions.boot && !memory.actions.recall)} on:click={() => show('preview')}>{t('look')}</button>
                    </div>
                </section>
                <section class="sisy-memory-status">
                    <div><h3>{t('projectTitle')} · {binding.entries.length}</h3><p>{t('projectHint')}</p></div>
                    <button class="sisy-memory-plain" disabled={busy || !root} on:click={() => show('projects')}>{t('manage')} ›</button>
                </section>
                <section class="sisy-memory-status">
                    <div><h3>{t('organize')}</h3><p>{t('organizeHint')}</p></div>
                    <button class="sisy-memory-plain" disabled={busy} on:click={() => show('review')}>{t('organize')} ›</button>
                </section>
                <section class="sisy-memory-status">
                    <div><h3>{t('build')}</h3><p>{t('buildHint')}</p></div>
                    <button class="sisy-memory-plain" disabled={busy} on:click={() => show('import')}>{t('chooseRange')} ›</button>
                </section>
                <details><summary>{t('auto')}</summary>
                    <p>{t('autoHint')}</p>
                    {#if !binding.entries.length}
                        <p>{t('autoCommon')}</p>
                        <textarea class="b3-text-field" readonly rows="6" aria-label="Claude Code hooks" on:focus={e => e.currentTarget.select()} value={memoryHookSettings('', memory.actions.remember)}></textarea>
                        <button class="sisy-memory-plain" disabled={busy || !root} on:click={() => show('projects')}>{t('manage')} ›</button>
                    {:else}
                        {#if !memory.actions.boot || !memory.actions.projects || !memory.actions.remember || !memory.actions.summarize}
                            <p>{t('autoTools')} <button class="sisy-memory-plain" on:click={onTools}>{t('tools')} ›</button></p>
                        {/if}
                        <label>{t('projectTitle')}<select class="b3-select" bind:value={hookProject}>
                            {#each binding.entries as entry}<option value={entry.name}>{entry.name}</option>{/each}
                        </select></label>
                        {#if memoryHookSettings(hookProject)}
                            <p>{t('autoConfig')}</p>
                            <textarea class="b3-text-field" readonly rows="7" aria-label="Claude Code hooks" on:focus={e => e.currentTarget.select()} value={memoryHookSettings(hookProject)}></textarea>
                        {:else}<p>{t('autoName')}</p>{/if}
                    {/if}
                </details>
                <details><summary>{t('access')}</summary><p>{t('accessHint')}</p>
                    <button class="sisy-memory-plain" on:click={onTools}>{t('tools')} ›</button>
                </details>
            {:else if view !== 'unlink'}
                <section>
                    <button class="sisy-memory-plain" disabled={busy} on:click={() => show('home')}>‹ {t('back')}</button>
                    {#if view === 'import'}
                        <MemoryImport {verifyImportScope} {binding} {available} {writable} {t} bind:busy review={() => show('review')}/>
                    {:else if view === 'review'}
                        <MemoryReview {binding} permission={permissions[notebook.id] ?? 'r'} {t} bind:busy/>
                    {:else if view === 'add'}
                        <h3>{t('add')}</h3>
                        <p>{t('manual')}</p>
                        <label>{t('title')}<input class="b3-text-field" maxlength="80" bind:value={title} disabled={busy} placeholder={t('titleEx')}/></label>
                        <label>{t('content')}<textarea class="b3-text-field" rows="4" bind:value={body} disabled={busy} placeholder={t('bodyEx')}></textarea></label>
                        <div class="sisy-memory-row"><button class="b3-button" disabled={busy || !writable || !title.trim() || !body.trim()} on:click={add}>{t('store')}</button>
                            <button class="sisy-memory-plain" disabled={busy} on:click={() => {title = body = ''; show('home');}}>{t('cancel')}</button></div>
                    {:else if view === 'preview'}
                        <h3>{t('test')}</h3>
                        <p>{t('scope')}</p>
                        {#if binding.entries.length}
                            <select class="b3-select" disabled={busy} aria-label={t('project')} bind:value={project} on:change={() => {result = undefined; query = ''; if (memory.actions.boot) void check();}}>
                                <option value="">{t('core')}</option>
                                {#each binding.entries as entry}<option value={entry.name}>{entry.name}</option>{/each}
                            </select>
                        {/if}
                        <form class="sisy-memory-row" on:submit|preventDefault={() => {if (query.trim() && !busy) void check();}}>
                            {#if memory.actions.recall}
                                <input class="b3-text-field" disabled={busy} maxlength="160" placeholder={t('query')} bind:value={query} on:input={() => result = undefined}/>
                                <button class="b3-button" disabled={busy || !query.trim()}>{t('search')}</button>
                            {/if}
                            {#if memory.actions.boot}<button type="button" class="sisy-memory-plain" disabled={busy} on:click={() => {query = ''; void check();}}>{t('recent')}</button>{/if}
                        </form>
                        {#if memory.actions.recall}
                            <div class="sisy-memory-row">
                                <label class="sisy-memory-option"><input type="checkbox" bind:checked={semantic} disabled={busy} on:change={() => result = undefined}/>{t('semantic')}</label>
                                <label class="sisy-memory-option"><input type="checkbox" bind:checked={linked} disabled={busy} on:change={() => result = undefined}/>{t('linked')}</label>
                            </div>
                        {/if}
                        {#if result}
                            {#if result.warnings?.length}<p>{t('fallback')}</p>{/if}
                            {#each result.items as item}
                                <article><a href={link(item.blockID)}>{item.title} ↗︎</a>　<small>{t(item.source === 'core' ? 'common' : item.source)}</small><p>{item.excerpt}</p></article>
                            {:else}<p>{t(query ? 'noMatch' : 'empty')}</p>{/each}
                            {#if result.truncated}<small>{t('limited')}</small>{/if}
                        {/if}
                    {:else}
                        <h3>{t('manage')}</h3><p>{t('projectHelp')}</p>
                        {#each names as name}
                            {@const entry = binding.entries.find(e => e.name === name)}
                            <div class="sisy-memory-project">
                                <strong>{name}</strong>
                                {#if entry}<a href={link(entry.project)}>{t('notes')} ↗︎</a><a href={link(entry.handoff)}>{t('handoff')} ↗︎</a>{/if}
                                <button class="sisy-memory-plain" disabled={busy} on:click={() => changeProjects(names.filter(n => n !== name))}>{t('remove')}</button>
                            </div>
                        {/each}
                        <form class="sisy-memory-row" on:submit|preventDefault={() => changeProjects([...names, draft.trim()])}>
                            <input class="b3-text-field" disabled={busy} bind:value={draft} placeholder={t('projectName')}/>
                            <button class="b3-button b3-button--outline" disabled={busy || !draft.trim() || names.includes(draft.trim()) || names.length >= 20}>{t('include')}</button>
                        </form>
                        {#if plan}
                            {#each plan.rows.filter(r => !r.id) as row}<p>{t('missing')}　{row.path}</p>{/each}
                            <div class="sisy-memory-row"><button class="b3-button" disabled={busy || !!draft.trim() || (needsWrite && !writable)} on:click={enable}>{t('save')}</button></div>
                        {/if}
                    {/if}
                </section>
            {/if}
        {/if}
        {#if view === 'unlink'}
            <section><h3>{t('unlink')}</h3><p>{t('keep')}</p>
                <div class="sisy-memory-row"><button class="b3-button b3-button--outline" disabled={busy} on:click={() => run(() => persist({enabled: false, actions: memory.actions}))}>{t('clear')}</button>
                    <button class="sisy-memory-plain" disabled={busy} on:click={() => show('home')}>{t('cancel')}</button></div>
            </section>
        {:else if view === 'home'}
            <details><summary>{t('storage')}</summary><p>{t('keep')}</p><button class="sisy-memory-plain" disabled={busy} on:click={() => show('unlink')}>{t('unlink')}</button></details>
        {/if}
    {/if}
    {#if !available.length || (binding && !notebook) || ((needsWrite || (binding && memory.enabled && view === 'add')) && !writable)}
        <p role="alert">{notebook ? t('write') : ''} <button class="sisy-memory-plain" on:click={onPermissions}>{t('permissions')} ›</button></p>
    {/if}
    {#if busy}<p role="status">{t('loading')}</p>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
</div>

<style lang="scss">@use "./MemoryPanel";</style>
