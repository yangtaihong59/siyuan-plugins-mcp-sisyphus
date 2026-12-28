import { describe, expect, it } from 'vitest';
import { editableReviewParagraph } from '@/tools/internal/annotation-handlers';
import { callAnnotationTool } from '@/tools/annotation';
import { buildDefaultToolConfig } from '@/core/config';
import { PermissionManager } from '@/core/permissions';
import { createMockClient } from '../../helpers/mock-client';
import { parseResult } from '../../helpers/parse-result';
import { displayedReviewAnchor, joinedReviewAnchor, locateReviewAnchor, readReviewThreads, reviewAttrs, reviewDiff, type ReviewThread } from '@/shared/note-review';

const paragraph = '原文甲，原文乙。';
const thread: ReviewThread = { id: '20261211000000-aaaaaaa', blockID: '20261211000000-bbbbbbb',
    state:'pending', turns:[{paragraph, start:4, quote:'原文乙', comment:'改写第二处'}] };

describe('note review anchors and receipts', () => {
    it('round-trips a durable thread as a document attribute', () => {
        expect(readReviewThreads(reviewAttrs([thread]))).toEqual([thread]);
    });
    it('checks segment identity, cell indices and offsets before restoring an annotation', () => {
        const segment = {blockID: thread.blockID, cell: 2, paragraph: '🌊水面', start: 2, quote: '水面'};
        const restore = (part: typeof segment) => readReviewThreads(reviewAttrs([
            {...thread, turns: [{...joinedReviewAnchor([part]), comment: '核对'}]},
        ]));
        expect(restore(segment)[0].turns[0].segments).toEqual([segment]);
        expect(() => restore({...segment, start: 1})).toThrow();
        expect(() => restore({...segment, cell: -1})).toThrow();
        expect(() => restore({...segment, blockID: '20261211000000-ccccccc'})).toThrow();
    });
    it('lists a historical reply without exposing the later follow-up as part of that round', async () => {
        const documentID = '20261211000000-doc0001';
        const older = '20261211000000-rnd0001', latest = '20261211000001-rnd0002';
        const answered = {...thread.turns[0], round: older, reply: '已核对', model: 'example/first-model'};
        const pending = {...thread.turns[0], round: latest, comment: '再检查一次', formatted: true};
        const client = createMockClient({
            readFile: async () => '',
            request: async (path: string) => {
                if (path === '/api/query/sql') return [{id: documentID, box: 'nb', path: '/' + documentID + '.sy'}];
                if (path === '/api/attr/getBlockAttrs') return reviewAttrs([{...thread, turns: [answered, pending]}]);
                throw new Error(path);
            },
        });
        const config = buildDefaultToolConfig().annotation;
        const permissions = new PermissionManager(client);
        async function list(filter: Record<string, string>) {
            const result = await callAnnotationTool(client, {action: 'list', documentID, ...filter}, config, permissions);
            return parseResult(result).annotations;
        }
        const ids = {id: thread.blockID, reviewId: thread.id};
        expect(await list({round: older, state: 'answered'})).toEqual([{...ids, ...answered, history: []}]);
        expect(await list({round: older})).toEqual([]);
        expect(await list({round: latest, state: 'answered'})).toEqual([]);
        expect(await list({})).toEqual([{...ids, ...pending, history: [answered]}]);
    });
    it('rebases a disjoint edit recorded on the same block', () => {
        const other: ReviewThread = {...thread, id:'20261211000000-ccccccc', state:'answered', turns:[{
            paragraph, start:0, quote:'原文甲', comment:'简化', reply:'已改', applied:{paragraph, start:0, quote:'原文甲',replacement:'甲'},
        }]};
        expect(locateReviewAnchor(thread, '甲，原文乙。', [other,thread])).toEqual({paragraph:'甲，原文乙。',start:2,quote:'原文乙'});
        expect(locateReviewAnchor(thread, '甲，原文乙。', [other,thread]).quote).toBe('原文乙');
        expect(() => locateReviewAnchor(other, '甲，原文乙。', [other,thread])).toThrow('review_anchor_changed');
    });
    it('connects the revised quote after another review changes an earlier occurrence', () => {
        const turn = {...thread.turns[0], applied: {paragraph, start: 4, quote: '原文乙', replacement: '原文甲'}};
        const rewritten = {...thread, turns: [turn]};
        const visible = displayedReviewAnchor(turn);
        const earlier = {...thread, id: '20261211000000-ccccccc', turns: [{...turn,
            applied: {paragraph: visible.paragraph, start: 0, quote: '原文甲', replacement: '甲'}}]};
        expect(locateReviewAnchor(rewritten, '甲，原文甲。', [rewritten, earlier], visible))
            .toEqual({paragraph: '甲，原文甲。', start: 2, quote: '原文甲'});
        expect(() => locateReviewAnchor(rewritten, '原文甲，甲。', [rewritten, earlier], visible)).toThrow('review_anchor_changed');
    });
    it('refuses to silently relocate a duplicate quote or a manual edit', () => {
        expect(() => locateReviewAnchor(thread, '原文乙，原文改。', [thread])).toThrow('review_anchor_changed');
    });
    it('changes only the editable text and renders the replacement literally', () => {
        const id = thread.blockID;
        const dom = '<div data-type="NodeParagraph" data-node-id="'+id+'" custom-x="keep"><div contenteditable="true">A &amp; B</div><div class="protyle-attr"></div></div>';
        const block = editableReviewParagraph(dom,id);
        expect(block.text).toBe('A & B');
        expect(block.replace('<b>')).toContain('contenteditable="true">&lt;b&gt;</div>');
        expect(block.replace('C')).toContain('custom-x="keep"');
        expect(() => editableReviewParagraph(dom.replace('A &amp; B','<span data-type="block-ref">ref</span>'), id)).toThrow();
        expect(() => editableReviewParagraph(dom.replace('A &amp; B','A <span data-type="strong">B</span>'), id)).toThrow('plain-text');
    });
    it('highlights inline changes without splitting emoji', () => {
        expect(reviewDiff('用🍐说明','用🍊说明')).toEqual({prefix:'用',removed:'🍐',added:'🍊',suffix:'说明'});
    });
});
