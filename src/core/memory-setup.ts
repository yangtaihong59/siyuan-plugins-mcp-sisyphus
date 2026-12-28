import type { SiYuanClient } from '../api/client';
import { createDoc, getIDsByHPath } from '../api/document';
import { normalizeFsPath } from '../shared/siyuan-path';
import { parseMemoryBinding, type MemoryBinding } from './memory-scope';

export async function previewMemory(client: SiYuanClient, notebookId: string, input: string, names: string[]) {
    const root = normalizeFsPath(input);
    const projects = [...new Set(names.map(s => s.trim()).filter(Boolean))];
    if (!notebookId || root === '/' || projects.length > 20 ||
        [...root.slice(1).split('/'), ...projects].some(s => s.trim() !== s || /[\/\\\x00-\x1f]|^\.{1,2}$/.test(s))) {
        throw new Error('Invalid root or project name (maximum 20 projects).');
    }
    async function lookup(path: string) {
        const ids = await getIDsByHPath(client, path, notebookId);
        if (ids && ids.length > 1) throw new Error('Ambiguous path: ' + path + ' — ' + ids.join(', '));
        return ids?.[0];
    }
    const parent = root.slice(0, root.lastIndexOf('/'));
    if (parent && !await lookup(parent)) throw new Error('Missing parent: ' + parent);
    const paths = [root, ...['核心', '项目', '交接', '待确认', '归档'].map(s => root + '/' + s)];
    for (const name of projects) paths.push(root + '/项目/' + name, root + '/交接/' + name);
    const rows = [];
    for (const path of paths) rows.push({ path, id: await lookup(path) });
    return { notebookId, root, projects, rows };
}

export type MemoryPreview = Awaited<ReturnType<typeof previewMemory>>;

export async function bindMemory(client: SiYuanClient, plan: MemoryPreview, canWrite: () => boolean): Promise<MemoryBinding> {
    const { notebookId, root, projects, rows } = plan;
    const fresh = await previewMemory(client, notebookId, root, projects);
    if (JSON.stringify(fresh.rows) !== JSON.stringify(rows)) throw new Error('Tree changed. Preview again.');
    const ids: string[] = [];
    for (const { path, id } of rows) {
        if (id) { ids.push(id); continue; }
        if (!canWrite()) throw new Error('Write permission required.');
        const current = await getIDsByHPath(client, path, notebookId);
        if (current?.length) throw new Error('Tree changed. Preview again.');
        const created = await createDoc(client, notebookId, path, '');
        const actual = await getIDsByHPath(client, path, notebookId);
        if (actual?.length !== 1 || actual[0] !== created) throw new Error('Check created document: ' + path);
        ids.push(created);
    }
    const [rootId, core, projectFolder, handoffs] = ids;
    const binding = parseMemoryBinding({ notebookId, rootId, core, projects: projectFolder, handoffs, pending: ids[4], archive: ids[5],
        entries: projects.map((name, i) => ({ name, project: ids[6 + i * 2], handoff: ids[7 + i * 2] })) });
    if (!binding) throw new Error('Invalid memory binding.');
    return binding;
}
