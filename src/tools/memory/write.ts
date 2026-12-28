import type { SiYuanClient } from '../../api/client';
import { appendBlock, getBlockKramdown, updateBlock } from '../../api/block';
import { createDoc, getHPathByID, getIDsByHPath, getPathByID, moveDocsByID } from '../../api/document';
import { flushTransaction, querySQL } from '../../api/search';
import type { ToolConfig } from '../../core/config';
import type { PermissionManager } from '../../core/permissions';
import { checkMemoryMove, memoryFolder } from '../../core/memory-folders';
import { isReadableMemoryDocument, parseMemoryBinding } from '../../core/memory-scope';
import { isRecord } from '../../shared/record';
import { createJsonResult } from '../internal/shared';
import { applyUiRefresh } from '../internal/ui-refresh';
import * as schemas from './schemas';

export async function prepareMemoryWrite(client: SiYuanClient, permissions: PermissionManager,
    config: ToolConfig['memory'], input: Record<string, unknown>, after = false) {
    const action = input.action as keyof typeof schemas;
    if (!config?.enabled || !config.actions[action]) throw new Error('Memory action disabled.');
    const binding = parseMemoryBinding(config.binding);
    if (!binding) throw new Error('Bind a memory space first.');
    const { notebookId } = binding;
    const check = () => {
        if (!permissions.canRead(notebookId) || !permissions.canWrite(notebookId)
            || (action === 'forget' && !permissions.canDelete(notebookId))) throw new Error('Insufficient memory notebook permission.');
    };
    check();
    const parsed = schemas[action].parse(input);
    const project = 'project' in parsed ? parsed.project : undefined;
    const handoff = action === 'summarize' || ('handoff' in parsed && parsed.handoff === true);
    const pending = action === 'remember' ? input.pending !== false : action === 'forget' && input.pending === true;
    if (pending && (project || handoff)) throw new Error('Pending is a shared queue. Omit project and handoff until approval.');
    const source = action === 'approve' || pending ? 'pending' : action === 'restore' ? 'archive' : 'active';
    const destination = action === 'forget' ? 'archive' : action === 'remember' && pending ? 'pending' : 'active';
    const from = await memoryFolder(client, binding, source, project, handoff);
    const to = source === destination ? from : await memoryFolder(client, binding, destination, project, handoff);
    const documentID = 'documentID' in parsed ? parsed.documentID : undefined;
    const ids = [from.id, to.id];
    const state: Record<string, unknown> = { box: notebookId, from, to };
    const verify = async (id: string, folder = from) => {
        if (!await isReadableMemoryDocument(client, permissions, folder.scope, id)) throw new Error('Note is outside the selected memory folder.');
    };
    let path = '';
    if (action === 'remember' || action === 'summarize') {
        const parent = await getHPathByID(client, to.id);
        const parents = await getIDsByHPath(client, parent, notebookId);
        if (!parent || parents?.length !== 1 || parents[0] !== to.id) throw new Error('Ambiguous memory folder.');
        if (!('title' in parsed)) throw new Error('Missing memory title.');
        path = parent + '/' + parsed.title;
        const matches = await getIDsByHPath(client, path, notebookId);
        state.path = path;
        state.matches = matches ?? [];
        if (!after && matches?.length) throw new Error('A note with that title already exists. Review it before updating.');
    } else if (documentID) {
        ids.push(documentID);
        await verify(documentID, after ? to : from);
        state.note = (await getBlockKramdown(client, documentID)).kramdown;
        if (action === 'update') {
            const blockID = String(input.blockID);
            if (!/^\d{14}-[a-z0-9]{7}$/.test(blockID)) throw new Error('Invalid paragraph ID.');
            const rows = await querySQL(client, `SELECT id FROM blocks WHERE id='${blockID}' AND root_id='${documentID}' AND box='${notebookId}' AND type='p' LIMIT 1`);
            if (!isRecord(rows[0]) || rows[0].id !== blockID) throw new Error('Select a paragraph belonging to this memory.');
            // A stale SQL row can survive a block move. Confirm the live owning document as well.
            const owner = await getPathByID(client, blockID);
            if ((owner.notebook ?? owner.box) !== notebookId || !owner.path.endsWith('/' + documentID + '.sy')) {
                throw new Error('Paragraph has moved. Read the note again.');
            }
            state.paragraph = (await getBlockKramdown(client, blockID)).kramdown;
            ids.push(blockID);
        } else if (action === 'link') {
            const targetID = String(input.targetID);
            if (documentID === targetID) throw new Error('Cannot link a memory to itself.');
            await verify(targetID);
            ids.push(targetID);
            if (!after && String(state.note).includes('((' + targetID)) throw new Error('Already linked.');
        } else {
            state.title = await checkMemoryMove(client, notebookId, documentID, to.id, after);
            state.location = after ? to.id : from.id;
        }
    } else throw new Error('Unknown memory mutation.');

    return {
        state, targetIds: [...new Set(ids)].sort(),
        async execute() {
            check();
            let id = documentID;
            const markdown = 'markdown' in parsed ? parsed.markdown : '';
            if (path) id = await createDoc(client, notebookId, path, markdown);
            else if (action === 'update') await updateBlock(client, 'markdown', markdown, String(input.blockID));
            else if (action === 'link') await appendBlock(client, 'markdown', '((' + input.targetID + '))', id!);
            else await moveDocsByID(client, [id!], to.id);
            await flushTransaction(client);
            await verify(id!, to);
            return applyUiRefresh(client, createJsonResult({ success: true, documentID: id, folderID: to.id,
                queue: destination, project, handoff }), [{ type: 'reloadFiletree' }, { type: 'reloadProtyle', id: id! }]);
        },
    };
}
