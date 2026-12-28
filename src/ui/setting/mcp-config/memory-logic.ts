import type { SiYuanClient } from '../../../api/client';
import { createDoc, getHPathByID, getIDsByHPath, getPathByID } from '../../../api/document';
import type { MemoryBinding } from '../../../core/memory-scope';
import { isReadableMemoryDocument } from '../../../core/memory-scope';

// A manual settings action only. MCP actions use the separate strict-write coordinator.
export async function addCoreNote(client: SiYuanClient, binding: MemoryBinding, canWrite: () => boolean,
    title: string, content: string): Promise<string> {
    const { notebookId, rootId, core } = binding;
    const name = title.trim();
    if (!canWrite() || !content.trim() || !name || name.length > 80 || /[\/\\\x00-\x1f]|^\.{1,2}$/.test(name)) {
        throw new Error('invalid');
    }
    const location = await getPathByID(client, core);
    if ((location.notebook ?? location.box) !== notebookId || !location.path.endsWith('/' + rootId + '/' + core + '.sy')) {
        throw new Error('moved');
    }
    const folder = await getHPathByID(client, core);
    const parents = await getIDsByHPath(client, folder, notebookId);
    if (!folder || parents?.length !== 1 || parents[0] !== core) throw new Error('moved');
    const path = folder + '/' + name;
    if ((await getIDsByHPath(client, path, notebookId))?.length) throw new Error('duplicate');
    if (!canWrite()) throw new Error('write');
    const id = await createDoc(client, notebookId, path, content.trim());
    if (!await isReadableMemoryDocument(client, { canRead: canWrite }, { notebookId, rootId, sectionId: core }, id)) {
        throw new Error('verify');
    }
    return id;
}

// Generate a command for POSIX and Windows shells only for simple literal names.
export function memoryHookSettings(name: string, capture = true) {
    if (name && !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(name)) return '';
    const command = 'siyuan-sisyphus memory-hook' + (name ? ' --project "' + name + '"' : '');
    const events = ['SessionStart'];
    if (capture) events.push('UserPromptSubmit');
    if (name) events.push('Stop');
    return JSON.stringify({hooks: Object.fromEntries(events.map(event =>
        [event, [{hooks: [{type:'command', command, timeout:20}]}]]))}, null, 2);
}
