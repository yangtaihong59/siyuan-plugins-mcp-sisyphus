import { querySQL, semanticSearchBlock } from '../api/search';
import { isReadableMemoryDocument, parseMemoryBinding } from '../core/memory-scope';
import type { ToolConfig } from '../core/config';
import { isRecord } from '../shared/record';
import { escapeSqlString } from '../shared/sql';
import { measureApproxText } from '../shared/token-estimate';
import type { SiYuanClient } from '../api/client';
import type { PermissionManager } from './permissions';
import { memoryExcerptPrefix, readMemoryDocument } from './memory-document';

type MemoryItem = { source: string; via?: 'semantic' | 'reference'; documentID: string; blockID: string; title: string; excerpt: string };

const ITEM_LIMIT = 5;

export async function queryMemory(client: SiYuanClient, permMgr: Pick<PermissionManager, 'canRead'>,
    config: ToolConfig['memory'], args: { action?: string; project?: string; query?: string; semantic?: boolean; linked?: boolean }) {
    if (!config?.enabled || (args.action !== 'boot' && args.action !== 'recall') || !config.actions[args.action]) {
        throw new Error('Memory action disabled.');
    }
    const binding = parseMemoryBinding(config.binding);
    if (!binding) throw new Error('Bind a personal memory space in plugin settings first.');
    const { notebookId, rootId, entries } = binding;
    if (!permMgr.canRead(notebookId)) throw new Error('Memory notebook is not readable.');
    const entry = entries.find(e => e.name === args.project);
    if (args.project !== undefined && !entry) throw new Error('Unknown memory project.');
    const boot = args.action === 'boot';
    const query = args.query?.trim();
    if (!boot && (!query || query.length > 160 || /[\x00-\x1f]/.test(query))) throw new Error('Invalid memory query.');
    const items: MemoryItem[] = [];
    let truncated = false;
    const budget = boot ? 800 : 1500;
    const scopes = [
        ...(entry ? [{source: 'project', sectionId: binding.projects, projectId: entry.project}] : []),
        {source: 'core', sectionId: binding.core, projectId: undefined},
        ...(entry ? [{source: 'handoff', sectionId: binding.handoffs, projectId: entry.handoff}] : []),
    ];
    const seen = new Set<string>();
    const warnings: string[] = [];
    const fits = (item: MemoryItem) =>
        measureApproxText(JSON.stringify({ items: [...items, item], truncated: false })).approxTokens <= budget - 25;
    const withBootExcerpt = (item: MemoryItem, body: string) => {
        let low = 0;
        let high = Math.min(body.length, budget * 4);
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (fits({ ...item, excerpt: memoryExcerptPrefix(body, middle) })) low = middle;
            else high = middle - 1;
        }
        return memoryExcerptPrefix(body, low);
    };

    async function collect(source: string, sectionId: string, projectId?: string,
        via?: 'semantic' | 'reference', candidates: string[] = []) {
        if (!permMgr.canRead(notebookId)) throw new Error('Memory access revoked.');
        const scope = { notebookId, rootId, sectionId, projectId };
        const suffix = [rootId, sectionId, projectId].filter(Boolean).join('/');
        // Only direct child notes. Directory bodies and deeper, unselected subtrees are excluded.
        const docs = `WHERE d.box = '${notebookId}' AND d.type = 'd'
            AND d.path LIKE '%/${suffix}/${'_'.repeat(22)}.sy'`;
        const order = 'ORDER BY d.updated DESC, d.id';
        if (boot) {
            const limit = source === 'handoff' ? 1 : ITEM_LIMIT + 1;
            const rows = await querySQL(client, `SELECT d.id, substr(d.content,1,100) AS title FROM blocks d
                ${docs} AND EXISTS (SELECT 1 FROM blocks p WHERE p.root_id = d.id AND p.box = d.box
                    AND p.type != 'd' AND p.content != '')
                ${order} LIMIT ${limit}`);
            for (const row of rows) {
                if (!isRecord(row) || typeof row.id !== 'string' || seen.has(row.id)) continue;
                const item = { source, documentID: row.id, blockID: row.id, title: String(row.title ?? '').slice(0, 100), excerpt: '' };
                if (items.length >= ITEM_LIMIT || !fits(item)) {
                    if (await isReadableMemoryDocument(client, permMgr, scope, row.id)) { truncated = true; break; }
                    continue;
                }
                const document = await readMemoryDocument(client, permMgr, scope, row.id);
                if (!document) continue;
                seen.add(row.id);
                item.excerpt = withBootExcerpt(item, document.body);
                if (document.truncated || item.excerpt.length < document.body.length) truncated = true;
                if (item.excerpt || document.truncated) items.push(item);
            }
            return;
        }

        const needle = escapeSqlString(query!);
        const match = (alias: string) => `instr(lower(${alias}.content), lower('${needle}'))`;
        const selectors = candidates.filter(id => /^\d{14}-[a-z0-9]{7}$/.test(id)).map(id => "'" + id + "'");
        if (via && !selectors.length) return;
        const filter = via === 'semantic' ? 'AND p.id IN (' + selectors.join(',') + ')' :
            via ? '' : `AND (${match('p')} > 0 OR ${match('d')} > 0)`;
        const start = `max(1,${match('b')}-80)`;
        // Choose the most relevant block per note and record any body content omitted from the result.
        const rows = await querySQL(client, `SELECT b.id, b.root_id, substr(d.content,1,100) AS title,
            substr(b.content,${start},801) AS excerpt,
            (${start} > 1 OR length(b.content) > 800 OR EXISTS (
                SELECT 1 FROM blocks p WHERE p.root_id = d.id AND p.box = d.box
                AND p.id != b.id AND p.type != 'd' AND p.content != ''
            )) AS omitted
            FROM blocks d JOIN blocks b ON b.id = (
                SELECT p.id FROM blocks p WHERE p.root_id = d.id AND p.box = d.box
                AND p.type IN ('p','h','c') AND p.content != '' ${filter}
                ORDER BY ${match('p')} DESC, p.id LIMIT 1
            )
            ${docs} ${via === 'reference' ? 'AND d.id IN (' + selectors.join(',') + ')' : ''}
            ${order} LIMIT ${ITEM_LIMIT + 1}`);

        for (const row of rows) {
            if (!isRecord(row) || typeof row.root_id !== 'string' || typeof row.id !== 'string'
                || typeof row.excerpt !== 'string' || seen.has(row.root_id)) continue;
            if (!await isReadableMemoryDocument(client, permMgr, scope, row.root_id)) continue;
            const excerpt = memoryExcerptPrefix(row.excerpt, 800);
            const item = { source, ...(via ? { via } : {}), documentID: row.root_id, blockID: row.id, title: String(row.title ?? '').slice(0, 100), excerpt };
            if (items.length >= ITEM_LIMIT || !fits(item)) { truncated = true; break; }
            seen.add(row.root_id);
            if (Number(row.omitted) || excerpt.length < row.excerpt.length) truncated = true;
            items.push(item);
        }
        if (rows.length > ITEM_LIMIT) truncated = true;
    }
    if (entry && boot) await collect('handoff', binding.handoffs, entry.handoff);
    if (entry && !boot) await collect('project', binding.projects, entry.project);
    await collect('core', binding.core);
    if (entry && !boot) await collect('handoff', binding.handoffs, entry.handoff);
    if (!boot && args.semantic) {
        // Only use IDs from the vector index. Pull the current text from authorized note rows.
        let ids: string[] = [];
        try {
            const search = await semanticSearchBlock(client, {query: query!, paths: [notebookId], page: 1, pageSize: 65});
            ids = (search.blocks ?? []).flatMap(b => isRecord(b) && typeof b.id === 'string' ? [b.id] : []);
        } catch { warnings.push('semantic_unavailable'); }
        if (ids.length > 64) truncated = true;
        for (const s of scopes) await collect(s.source, s.sectionId, s.projectId, 'semantic', ids.slice(0, 64));
    }
    if (!boot && args.linked && items.length) {
        const seeds = items.map(item => "'" + escapeSqlString(item.documentID) + "'").join(',');
        const refs = await querySQL(client, `SELECT DISTINCT def_block_root_id AS id FROM refs
            WHERE box='${notebookId}' AND root_id IN (${seeds})
            UNION SELECT DISTINCT root_id AS id FROM refs WHERE box='${notebookId}' AND def_block_root_id IN (${seeds}) LIMIT 65`);
        const ids = refs.flatMap(r => isRecord(r) && typeof r.id === 'string' ? [r.id] : []);
        if (ids.length > 64) truncated = true;
        for (const s of scopes) await collect(s.source, s.sectionId, s.projectId, 'reference', ids.slice(0, 64));
    }
    if (!permMgr.canRead(notebookId)) throw new Error('Memory access revoked.');
    return { items, truncated, ...(warnings.length ? { warnings } : {}) };
}
