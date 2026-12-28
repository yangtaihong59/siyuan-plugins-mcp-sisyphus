import { expect, it } from 'vitest';
import { buildDefaultToolConfig } from '@/core/config';
import { WriteSafetyCoordinator } from '@/mcp/write-safety-coordinator';
import { readReviewThreads, reviewAttrs } from '@/shared/note-review';
import { callAnnotationTool } from '@/tools/annotation';
import type { TransactionOperation } from '@/api/transaction';
import { createMockClient } from '../../helpers/mock-client';
import { createMockPermissionManager } from '../../helpers/mock-permissions';
import { parseResult } from '../../helpers/parse-result';

const target = {
    documentID: '20261211000000-doc0001',
    id: '20261211000000-par0001',
    reviewId: '20261211000000-rev0001',
    round: '20261211000000-rnd0001',
};
const notebook = '20261211000000-nb00001';

function annotationEditor() {
    const files = new Map<string, string>();
    let paragraph = '原文保留，原文待改。';
    let attrs = reviewAttrs([{
        id: target.reviewId, blockID: target.id, state: 'pending',
        turns: [{ paragraph, start: 5, quote: '原文待改', comment: 'Clarify', round: target.round }],
    }]);
    const operations: TransactionOperation[] = [];
    const dom = () => '<div data-node-id="' + target.id + '" data-type="NodeParagraph">' +
        '<div contenteditable="true">' + paragraph + '</div></div>';
    const client = createMockClient({
        readFile: async (file: string) => files.get(file) ?? '',
        writeFile: async (file: string, data: string) => { files.set(file, data); },
        request: async (endpoint: string, args: { id?: string; stmt?: string;
            transactions?: { doOperations: TransactionOperation[] }[] }) => {
            const location = { box: notebook, notebook, rootID: target.documentID, path: '/' + target.documentID + '.sy' };
            switch (endpoint) {
                case '/api/query/sql': return [{
                    ...location, root_id: target.documentID,
                    id: args.stmt?.includes(target.id) ? target.id : target.documentID,
                    type: args.stmt?.includes(target.id) ? 'p' : 'd',
                }];
                case '/api/filetree/getPathByID':
                case '/api/block/getBlockInfo': return location;
                case '/api/block/checkBlockExist': return true;
                case '/api/attr/getBlockAttrs': return args.id === target.documentID ? attrs : {};
                case '/api/block/getBlockDOM': return { dom: dom() };
                case '/api/block/getBlockKramdown': return { kramdown: paragraph };
                case '/api/block/getChildBlocks': return [];
                case '/api/transactions':
                    for (const operation of args.transactions![0].doOperations) {
                        operations.push(operation);
                        if (operation.action === 'setAttrs') attrs = JSON.parse(String(operation.data));
                        if (operation.action === 'update') {
                            paragraph = /contenteditable="true">([^<]*)</.exec(String(operation.data))![1];
                        }
                    }
                    return [];
                case '/api/sqlite/flushTransaction':
                case '/api/ui/reloadProtyle': return null;
                default: throw new Error('Unexpected endpoint ' + endpoint);
            }
        },
    });
    const permMgr = Object.assign(createMockPermissionManager(), { getAll: () => ({ [notebook]: 'rwd' }) });
    const coordinator = new WriteSafetyCoordinator(client);
    const config = buildDefaultToolConfig().annotation;
    const run = (args: Record<string, unknown>) => coordinator.run({
        category: 'annotation', action: String(args.action), args, strictMode: true, client, permMgr,
        execute: (safe, tracked) => callAnnotationTool(tracked ?? client, safe, config, permMgr),
    });
    return { client, run, operations, paragraph: () => paragraph, thread: () => readReviewThreads(attrs)[0] };
}

it.each([
    { label: 'a reply with replacement', args: { action: 'reply', reply: 'Revised', replacement: '新文' },
        operations: ['update', 'setAttrs'], text: '原文保留，新文。', state: 'answered', turn: { reply: 'Revised' } },
    { label: 'a reply without replacement', args: { action: 'reply', reply: 'Explained' },
        operations: ['setAttrs'], text: '原文保留，原文待改。', state: 'answered', turn: { reply: 'Explained' } },
    { label: 'a revised author comment', args: { action: 'update', comment: 'Clarify the source' },
        operations: ['setAttrs'], text: '原文保留，原文待改。', state: 'pending',
        turn: { comment: 'Clarify the source', originalComment: 'Clarify' } },
])('commits and replays $label without reloading the editor', async ({ args, operations, text, state, turn }) => {
    const editor = annotationEditor();
    const preview = parseResult(await editor.run({ ...target, ...args, validateOnly: true }));
    expect(preview.preflight?.commitArgs, JSON.stringify(preview)).toBeDefined();
    expect(editor.client.requestWrite).not.toHaveBeenCalled();
    const commit = preview.preflight.commitArgs;
    const result = parseResult(await editor.run(commit));
    expect(result, JSON.stringify(result)).toMatchObject({
        success: true, id: target.id, reviewId: target.reviewId, round: target.round,
        safety: { transactionState: 'committed', replayed: false },
    });
    expect(editor.operations.map(op => op.action)).toEqual(operations);
    expect(editor.paragraph()).toBe(text);
    expect(editor.thread()).toMatchObject({ state, turns: [{ round: target.round, ...turn }] });

    const replay = parseResult(await editor.run(commit));
    expect(replay.safety ?? replay).toMatchObject({ replayed: true });
    expect(editor.operations.map(op => op.action)).toEqual(operations);
    expect(editor.client.requestWrite.mock.calls.filter(([endpoint]) => endpoint === '/api/transactions')).toHaveLength(1);
    expect(editor.client.requestWrite.mock.calls.some(([endpoint]) => endpoint === '/api/ui/reloadProtyle')).toBe(false);
    expect(result).not.toHaveProperty('uiRefresh');
    expect(replay).not.toHaveProperty('uiRefresh');
});
