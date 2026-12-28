import { getDocInfo } from '../api/block';
import type { SiYuanClient } from '../api/client';
import { getHPathByID, getIDsByHPath, getPathByID, listDocsByPath } from '../api/document';
import type { MemoryBinding, MemoryScope } from './memory-scope';

export type Folder = 'active' | 'pending' | 'archive';
export async function memoryFolder(client: SiYuanClient, binding: MemoryBinding, kind: Folder,
    project?: string, handoff = false) {
    const { notebookId, rootId } = binding;
    const scope: MemoryScope = { notebookId, rootId, sectionId: binding.core };
    if (kind !== 'active') {
        // Older bindings did not persist the two queue IDs. Resolve only an unambiguous direct child.
        const saved = binding[kind];
        if (saved) scope.sectionId = saved;
        else {
            const root = await getHPathByID(client, rootId);
            const ids = await getIDsByHPath(client, root + (kind === 'pending' ? '/待确认' : '/归档'), notebookId);
            if (ids?.length !== 1 || !/^\d{14}-[a-z0-9]{7}$/.test(ids[0]) ||
                [binding.core, binding.projects, binding.handoffs].includes(ids[0])) throw new Error('Rebind the memory review folders.');
            scope.sectionId = ids[0];
        }
    } else if (project !== undefined || handoff) {
        const entry = binding.entries.find(e => e.name === project);
        if (!entry) throw new Error('Specify a known project.');
        scope.sectionId = handoff ? binding.handoffs : binding.projects;
        scope.projectId = handoff ? entry.handoff : entry.project;
    }
    const id = scope.projectId ?? scope.sectionId;
    const location = await getPathByID(client, id);
    const suffix = '/' + [rootId, scope.sectionId, scope.projectId].filter(Boolean).join('/') + '.sy';
    if ((location.notebook ?? location.box) !== notebookId || !location.path.endsWith(suffix)) {
        throw new Error('Memory folder moved outside its binding.');
    }
    return { scope, id, path: location.path };
}

/** Moving a memory must never move a nested subtree or shadow an existing note. */
export async function checkMemoryMove(client: SiYuanClient, notebookId: string, documentID: string,
    destination: string, after = false) {
    const info = await getDocInfo(client, documentID);
    const location = await getPathByID(client, documentID);
    if ((location.notebook ?? location.box) !== notebookId || !location.path.endsWith('/' + documentID + '.sy')) throw new Error('moved');
    const children = await listDocsByPath(client, notebookId, location.path, { showHidden: true });
    if (!Array.isArray(children?.files) || children.files.length || info.subFileCount) throw new Error('Moving notes with children is not supported.');
    const dest = await getHPathByID(client, destination);
    const existing = await getIDsByHPath(client, dest + '/' + info.name, notebookId);
    if (!after && existing?.length) throw new Error('duplicate');
    return info.name;
}
