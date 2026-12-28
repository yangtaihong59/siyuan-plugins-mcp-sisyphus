import {it, expect, vi} from 'vitest';
import {parseArgs} from '@/cli/args';
import {planMemoryHook, processMemoryHook} from '@/cli/memory-hook';
import {memoryHookSettings} from '@/ui/setting/mcp-config/memory-logic';

const prompt = (text: string) => ({hook_event_name:'UserPromptSubmit', prompt:text});
it('plans bounded, deterministic and pending suggestions only', () => {
    const e = prompt('我喜欢先看结论。我喜欢先看结论。我们决定使用中文。');
    const plans = planMemoryHook(e,'A');
    expect(plans).toHaveLength(2);
    expect(plans[0]).toMatchObject({action:'remember',pending:true});
    expect(plans).toEqual(planMemoryHook(e,'A'));
    expect(plans).not.toEqual(planMemoryHook(e,'B'));
    expect(parseArgs(['memory-hook','--project','A','--dry-run'])).toMatchObject({command:'memory-hook',project:'A',dryRun:true});
});
it.each(['我喜欢中文回答，不要保存','我喜欢中文回答。密码 123','I prefer API keys','我喜欢 a@b.com','我喜欢中文吗？','随便聊聊','我喜欢 <script>abc','我喜欢中文。请保密'])('skips risky or non-durable input %s',text=>{
    expect(planMemoryHook(prompt(text),'A')).toEqual([]);
});
it('only emits shell-safe per-project command settings',()=>{
    expect(memoryHookSettings('x";touch abc')).toBe('');
    expect(Object.keys(JSON.parse(memoryHookSettings('项目 A')).hooks)).toEqual(['SessionStart','UserPromptSubmit','Stop']);
});
it('does not save ordinary responses, tool output or recursive stops',()=>{
    const e={hook_event_name:'Stop',last_assistant_message:'已完成单元测试\n下一步验证集成\n未标记的内容'};
    expect(planMemoryHook(e,'A')[0]).toMatchObject({action:'summarize',project:'A',markdown:'已完成单元测试 · 下一步验证集成'});
    expect(planMemoryHook({...e,stop_hook_active:true},'A')).toEqual([]);
    expect(planMemoryHook({...e,hook_event_name:'PostToolUse'},'A')).toEqual([]);
});
it('refuses unbound projects and unexpected commit payloads',async()=>{
    const invoke=vi.fn().mockResolvedValueOnce({projects:[]});
    await expect(processMemoryHook(prompt('我喜欢中文回答'),'A',invoke)).rejects.toThrow();
    invoke.mockResolvedValueOnce({projects:['A']}).mockResolvedValueOnce({writeAttempted:false,preflight:{commitArgs:{requestId:'abcd',action:'approve'}}});
    await expect(processMemoryHook(prompt('我喜欢中文回答'),'A',invoke)).rejects.toThrow();
    expect(invoke).toHaveBeenCalledTimes(3);
});
it('supports common startup before a project is bound and never writes a global handoff',async()=>{
    expect(parseArgs(['memory-hook','--project','001']).project).toBe('001');
    expect(Object.keys(JSON.parse(memoryHookSettings('',false)).hooks)).toEqual(['SessionStart']);
    const invoke=vi.fn().mockResolvedValue({items:[{source:'core',excerpt:'先看结论'}]});
    const result=await processMemoryHook({hook_event_name:'SessionStart'},'',invoke);
    expect(invoke).toHaveBeenCalledWith({action:'boot'});
    expect(result.hookSpecificOutput?.additionalContext).toContain('先看结论');
    expect(planMemoryHook({hook_event_name:'Stop',last_assistant_message:'已完成测试'},'')).toEqual([]);
});

it('exposes titles and truncation in the startup hook context', async () => {
    const documentID = '20261220000000-0000010';
    const invoke = vi.fn().mockResolvedValue({
        items: [{source: 'core', documentID, title: '长期偏好', excerpt: ''}],
        truncated: true,
    });
    const result = await processMemoryHook({hook_event_name: 'SessionStart'}, '', invoke);
    const [, context] = result.hookSpecificOutput!.additionalContext.split('\n');
    expect(JSON.parse(context)).toEqual({
        items: [{source: 'core', documentID, title: '长期偏好', excerpt: ''}],
        truncated: true,
    });
});
