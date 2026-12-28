import { isRecord } from "../shared/record";
import type { SiYuanClient } from '../api/client';
import { getPathByID } from '../api/document';
import { stripSySuffix } from '../shared/siyuan-path';
import type { PermissionManager } from './permissions';

export interface MemoryScope {
    notebookId: string;
    rootId: string;
    sectionId: string;
    projectId?: string;
}

const isId = (id: unknown): id is string => typeof id === "string" && /^\d{14}-[a-z0-9]{7}$/.test(id);

/** Check a document against a trusted binding selected by the caller.
 * Navigation documents are excluded. API failures propagate to abort recall.
 */
export async function isReadableMemoryDocument(
    client: SiYuanClient,
    permissions: Pick<PermissionManager, 'canRead'>,
    scope: MemoryScope,
    documentId: string,
): Promise<boolean> {
    const { notebookId, rootId, sectionId, projectId } = scope;
    const chain = [rootId, sectionId];
    if (projectId !== undefined) chain.push(projectId);
    if (![notebookId, ...chain, documentId].every(isId) || !permissions.canRead(notebookId)) return false;

    // The kernel's storage path contains ancestor IDs, independent of display titles.
    const location = await getPathByID(client, documentId);
    if ((location.box ?? location.notebook) !== notebookId ||
        (location.notebook !== undefined && location.notebook !== notebookId)) return false;
    const path = location.path;
    if (!path.startsWith('/') || !path.endsWith('.sy')) return false;
    const ids = stripSySuffix(path)!.slice(1).split('/');
    if (ids.pop() !== documentId || !ids.every(isId) || new Set([...ids, documentId]).size !== ids.length + 1) return false;
    const start = ids.indexOf(rootId);
    return start >= 0 && start + chain.length === ids.length && chain.every((id, i) => ids[start + i] === id) && permissions.canRead(notebookId);
}

export interface MemoryBinding {
    notebookId: string;
    rootId: string;
    core: string;
    projects: string;
    handoffs: string;
    pending?: string;
    archive?: string;
    entries: { name: string; project: string; handoff: string }[];
}

export function parseMemoryBinding(value: unknown): MemoryBinding | undefined {
    if (!isRecord(value) || !Array.isArray(value.entries)) return;
    const { notebookId, rootId, core, projects, handoffs } = value;
    if (!isId(notebookId) || !isId(rootId) || !isId(core) || !isId(projects) || !isId(handoffs)) return;
    const ids = new Set([notebookId, rootId, core, projects, handoffs]);
    if (ids.size !== 5) return;
    const entries: MemoryBinding['entries'] = [];
    for (const item of value.entries) {
        if (!isRecord(item)) return;
        const { name, project, handoff } = item;
        if (typeof name !== 'string' || !name.trim() || entries.some(e => e.name === name)
            || !isId(project) || !isId(handoff) || ids.has(project) || ids.has(handoff) || project === handoff) return;
        ids.add(project);
        ids.add(handoff);
        entries.push({ name, project, handoff });
    }
    const result: MemoryBinding = { notebookId, rootId, core, projects, handoffs, entries };
    for (const key of ['pending', 'archive'] as const) {
        const folder = value[key];
        if (folder === undefined) continue;
        if (!isId(folder) || ids.has(folder)) return;
        ids.add(folder);
        result[key] = folder;
    }
    return result;
}
