import { processMemoryHook } from '@/cli/memory-hook';
import { expect, it } from 'vitest';
import { ACTIONS_BY_CATEGORY, MCP_TOOLS_CONFIG_API_PATH, normalizeToolConfig } from '@/core/config';
import { moveReviewedMemory } from '@/core/memory-review';
import { callMemoryTool } from '@/tools/memory';
import { WriteSafetyCoordinator } from '@/mcp/write-safety-coordinator';
import { createMockClient } from '../../helpers/mock-client';
import { createMockPermissionManager } from '../../helpers/mock-permissions';
import { parseResult } from '../../helpers/parse-result';

const id = (n: number) => '20261221000000-' + String(n).padStart(7, '0');
const binding = { notebookId: id(1), rootId: id(2), core: id(3), projects: id(4), handoffs: id(5),
    pending: id(6), archive: id(7), entries: [{ name:'A', project:id(8), handoff:id(9) }] };
function fixture() {
    const config = normalizeToolConfig({memory:{enabled:true,binding,
        actions:Object.fromEntries(ACTIONS_BY_CATEGORY.memory.map(action => [action,true]))}});
    const files = new Map([[MCP_TOOLS_CONFIG_API_PATH, JSON.stringify(config)]]);
    const parents = new Map([[30,10],[10,3],[11,3],[12,8],[13,6],[14,7],[15,9]]);
    const content = new Map([[10,'before'],[11,'other']]);
    function path(n: number): string {
        const p = parents.get(n) ?? (n === 8 ? 4 : n === 9 ? 5 : 2);
        return (n === 2 ? '' : path(p)) + '/' + id(n);
    }
    let createdTitle = '';
    const key = (value: string) => Number(value.slice(-7));
    const client = createMockClient({
        readFile: async (name: string) => files.get(name) ?? '',
        writeFile: async (name: string, data: string) => files.set(name, data),
        request: async (endpoint: string, args: any) => {
            const n = args?.id ? key(args.id) : 0;
            switch (endpoint.split('/').pop()) {
                case 'getPathByID': return {notebook:id(1),path:path(n === 30 ? parents.get(30)! : n)+'.sy'};
                case 'getHPathByID': return '/folder'+n;
                case 'getIDsByHPath': {
                    const [,folder,title] = args.path.split('/');
                    const p = Number(folder.slice(6));
                    if (!title) return [id(p)];
                    return parents.get(20) === p && title === createdTitle ? [id(20)] : [];
                }
                case 'getBlockKramdown': return {kramdown:content.get(n === 30 ? 10 : n) ?? 'text'};
                case 'getDocInfo': return {name:'doc'+n};
                case 'listDocsByPath': return {files:[]};
                case 'sql':
                    if (args.stmt.includes('FROM blocks d JOIN') && args.stmt.includes(id(9)) && parents.get(20) === 9)
                        return [{id:id(40),root_id:id(20),title:createdTitle,excerpt:content.get(20)}];
                    if (args.stmt.startsWith('SELECT updated, hash')) return [{updated:'20261220121212',hash:'rev2'}];
                    return args.stmt.includes(id(30)) ? [{id:id(30)}] : [];
                case 'flushTransaction': return null;
                case 'createDocWithMd':
                    createdTitle = args.path.split('/').pop();
                    parents.set(20,Number(args.path.split('/')[1].slice(6)));
                    content.set(20,args.markdown);
                    return id(20);
                case 'moveDocsByID': parents.set(key(args.fromIDs[0]),key(args.toID)); return null;
                case 'appendBlock': content.set(10,content.get(10)+args.data); return [];
                case 'updateBlock': content.set(10,args.data); return [];
                default: if (endpoint.startsWith('/api/ui/')) return null;
                    throw new Error(endpoint);
            }
        },
    });
    const permMgr = Object.assign(createMockPermissionManager(), {getAll: () => ({[id(1)]:'rwd'})});
    const coordinator = new WriteSafetyCoordinator(client);
    const run = (args: Record<string,unknown>) => coordinator.run({
        category:'memory', action:String(args.action), args, client, permMgr, strictMode:true,
        execute: (safe, tracked) => callMemoryTool(tracked ?? client,safe,config.memory,permMgr),
    });
    return {run,parents,content,client,permMgr};
}

it.each([
    [{action:'remember',title:'new',markdown:'one'},20,6],
    [{action:'remember',title:'new',markdown:'one',pending:false,project:'A'},20,8],
    [{action:'summarize',title:'new',markdown:'one',project:'A'},20,9],
    [{action:'approve',documentID:id(13)},13,3],
    [{action:'forget',documentID:id(10)},10,7],
    [{action:'restore',documentID:id(14),project:'A'},14,8],
    [{action:'update',documentID:id(10),blockID:id(30),markdown:'corrected'},10,3],
    [{action:'link',documentID:id(10),targetID:id(11)},10,3],
] as const)('preflights, commits and replays %j', async (args,doc,folder) => {
    const f = fixture();
    const preview = parseResult(await f.run({...args,validateOnly:true}));
    expect(preview.writeAttempted,JSON.stringify(preview)).toBe(false);
    expect(f.client.requestWrite).not.toHaveBeenCalled();
    const commit = preview.preflight.commitArgs;
    const result = parseResult(await f.run(commit));
    expect(result.safety?.transactionState,JSON.stringify(result)).toBe('committed');
    expect(f.parents.get(doc)).toBe(folder);
    if (args.action === 'update') expect(f.content.get(10)).toBe('corrected');
    if (args.action === 'link') expect(f.content.get(10)).toContain(id(11));
    const count = f.client.requestWrite.mock.calls.length;
    const replay = parseResult(await f.run(commit));
    expect((replay.safety ?? replay).replayed,JSON.stringify(replay)).toBe(true);
    expect(f.client.requestWrite).toHaveBeenCalledTimes(count);
});

it('rejects an intervening edit, project mismatch, children of another document and permission revocation', async () => {
    const f = fixture();
    const args = {action:'update',documentID:id(10),blockID:id(30),markdown:'next',validateOnly:true};
    const preview = parseResult(await f.run(args));
    f.content.set(10,'changed');
    expect((await f.run(preview.preflight.commitArgs)).isError).toBe(true);
    expect((await f.run({...args,project:'A'})).isError).toBe(true);
    expect((await f.run({...args,blockID:id(31)})).isError).toBe(true);
    f.parents.set(30,11);
    expect((await f.run(args)).isError).toBe(true);
    f.parents.set(30,10);
    f.permMgr.canWrite.mockReturnValue(false);
    expect((await f.run(args)).isError).toBe(true);
    expect(f.client.requestWrite).not.toHaveBeenCalled();
});

it('requires a fresh revision before approving a pending memory in settings', async () => {
    const f = fixture();
    const approve = (revision: string) => moveReviewedMemory(f.client, binding, f.permMgr, 'pending',
        {documentID:id(13), updated:'20261220121212', revision});
    await expect(approve('rev1')).rejects.toThrow('stale');
    expect(f.client.requestWrite).not.toHaveBeenCalled();
    await approve('rev2');
    expect(f.parents.get(13)).toBe(3);
});

it('routes hook events through the memory handlers and strict coordinator, then resumes in a new session', async () => {
    const f=fixture();
    const invoke=async (args: Record<string,unknown>) => parseResult(await f.run(args));
    await processMemoryHook({hook_event_name:'UserPromptSubmit',prompt:'我喜欢先看结论。'},'A',invoke);
    expect(f.parents.get(20)).toBe(6);
    const stop={hook_event_name:'Stop',session_id:'first',last_assistant_message:'已完成接口验证。\n下一步检查按钮。'};
    await processMemoryHook(stop,'A',invoke);
    expect(f.parents.get(20)).toBe(9);
    const result=await processMemoryHook({hook_event_name:'SessionStart',session_id:'second'},'A',invoke);
    expect(result.hookSpecificOutput?.additionalContext).toContain('下一步检查按钮');
    expect(result.hookSpecificOutput?.additionalContext).not.toContain('先看结论');
});
