import { it, expect, vi } from 'vitest';
import { eligibleSource, extractStatement, scanMemorySources, saveMemoryCandidate } from '@/core/memory-import';
import { createMockClient } from '../../helpers/mock-client';

const id = (n:number) => '20261221000000-'+String(n).padStart(7,'0');
const binding = {notebookId:id(1),rootId:id(2),core:id(3),projects:id(4),handoffs:id(5),pending:id(6),entries:[]};
const doc = {id:id(8),box:id(7),path:'/'+id(8)+'.sy',hpath:'/项目/评估流程',title:'评估流程',updated:'20261221000000'};
const body = '我喜欢把实验条件和结论分开记录。';
const perms = { read:()=>true,write:()=>true };
const folder = '/'+id(2)+'/'+id(6);
function fixture(rows=[doc],old:unknown[]=[],content=body){
    return createMockClient({request:async (url:string,args:any)=>{
        if (url.endsWith('/sql')) {
            if (args.stmt.includes('JOIN attributes')) return old;
            if (args.stmt.includes('LIMIT 1')) return [doc];
            return rows.filter(row=>row.id > args.stmt.split("d.id>'")[1].split("'")[0]).slice(0,50);
        }
        if (url.endsWith('/getBlockKramdown')) return {kramdown:content};
        if (url.endsWith('/getPathByID')) return args.id===doc.id ? {notebook:doc.box,path:doc.path} :
            {notebook:id(1),path:folder+(args.id===id(6)?'':'/'+id(9))+'.sy'};
        if (url.endsWith('/getHPathByID')) return '/AI 记忆/待确认';
        if (url.endsWith('/getIDsByHPath')) return args.path.endsWith('待确认')?[id(6)]:[];
        if (url.endsWith('/createDocWithMd')) return id(9);
        if (/flushTransaction|reloadFiletree|setBlockAttrs/.test(url)) return null;
        throw Error(url);
    }});
}
it.each(['/个人/证件','/daily note/2026','/归档/规则','/密码','/隐私/记录'])('skips %s',hpath=>{
    expect(eligibleSource({...doc,hpath},binding.rootId)).toBe(false);
});
it('skips the whole memory tree even when renamed',()=>{
    expect(eligibleSource({...doc,path:folder+doc.path},binding.rootId)).toBe(false);
});
it('keeps section context and drops unsafe, hypothetical and fenced text',()=>{
    expect(extractStatement('## 禁止主张\n### 结论\n'+body+'\n## 约定\n统一在发布前检查界面和交互。')).toBe('约定 · 统一在发布前检查界面和交互。');
    expect(extractStatement('~~~\n'+body+'\n~~~\n我喜欢把密码记录在我们的共享笔记里。')).toBeUndefined();
});
it('paginates, deduplicates and does not write during preview',async()=>{
    const rows=Array.from({length:53},(_,i)=>({...doc,id:id(i+10),path:'/'+id(i+10)+'.sy'}));
    const client=fixture(rows);
    const report=await scanMemorySources(client,binding,[doc.box],perms);
    expect([report.scanned,report.duplicates,report.candidates.length]).toEqual([53,52,1]);
    expect(client.requestWrite).not.toHaveBeenCalled();
});
it('skips unchanged sources and marks new versions without overwriting',async()=>{
    const scan=(version:string)=>scanMemorySources(fixture([doc],[{id:id(9),src:doc.id,version}]),binding,[doc.box],perms);
    expect((await scan(doc.updated)).unchanged).toBe(1);
    expect((await scan('20260101000000')).candidates[0].previous).toBe(id(9));
});
it('checks access and source content again before creating a linked pending note',async()=>{
    const client=fixture();
    const item=(await scanMemorySources(client,binding,[doc.box],perms)).candidates[0];
    const refresh=vi.fn().mockRejectedValue(new Error('revoked'));
    await expect(saveMemoryCandidate(client,binding,{...perms,refresh},item)).rejects.toThrow('revoked');
    await expect(saveMemoryCandidate(fixture([doc],[],'changed'),binding,perms,item)).rejects.toThrow('stale');
    expect(client.requestWrite).not.toHaveBeenCalled();
    expect(await saveMemoryCandidate(client,binding,perms,item)).toBe(id(9));
    expect(client.requestWrite).toHaveBeenCalledWith('/api/filetree/createDocWithMd',expect.objectContaining({
        path:'/AI 记忆/待确认/'+item.title,markdown:expect.stringContaining(doc.id)
    }));
    expect(client.requestWrite).toHaveBeenCalledWith('/api/attr/setBlockAttrs',expect.objectContaining({attrs:expect.objectContaining({'custom-memory-source':doc.id})}));
});
