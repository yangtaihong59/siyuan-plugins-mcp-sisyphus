import type { SiYuanClient } from '../api/client';
import { getBlockKramdown, setBlockAttrs } from '../api/block';
import { createDoc, getHPathByID, getIDsByHPath, getPathByID } from '../api/document';
import { flushTransaction, querySQL } from '../api/search';
import { reloadFiletree } from '../api/system';
import { isReadableMemoryDocument, type MemoryBinding } from './memory-scope';
import { memoryFolder } from './memory-folders';
import { isRecord } from '../shared/record';

const idPattern = /^\d{14}-[a-z0-9]{7}$/;
const risky = /个人事务总览|通讯录|健康档案|出生日期|薪资|合同金额|密码|密钥|口令|验证码|身份证|银行卡|联系方式|手机号|电话|地址|住址|病历|就医|健康|护照|证件|收款|凭证|账号|账户|联系人|出行|登录|隐私|保密|机密|不要.{0,5}(?:记住|保存|记录)|secret|passw(?:or)?d|token|api[ _-]?key|bearer|private key|credential|https?:|@|\d{8}|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9_-]{25}/i;
const excluded = /(?:^|\/)(?:daily note|日记|归档|\d+-归档|收纳箱|\d+-收纳箱|未命名(?:文档)?|测试|批注功能测试稿|\.trash)(?:\/|$)|duplicate|CJS-LIVE-|SSH|VPN|VPS|服务器管理/i;
const unsafeHeading = /禁止|假设|未经?验证|待验证|反例|错误示范|反面|作废|已废弃|例子|示例|example|hypothes|deprecated|do not/i;
const unsafeLine = /[<>{}\[\]\x00-\x1f`]|\(\(|!\(|ignore (all|previous)|忽略.{0,5}指令|system prompt|提示词|^\/|[?？]|(?:^|\s)(?:sudo|curl|rm|eval)\s/i;

export interface MemorySource { id:string; box:string; title:string; updated:string; path:string; hpath:string }
export interface MemoryCandidate {
    source: MemorySource;
    title: string;
    text: string;
    changed: boolean;
    previous?: string;
}
export interface ImportAccess {
    refresh?: (ids:string[], writing:boolean) => Promise<void>;
    read: (id: string) => boolean;
    write: () => boolean;
}

export function eligibleSource(doc: MemorySource, root: string) {
    return idPattern.test(doc.id) && idPattern.test(doc.box) && /^\d{14}$/.test(doc.updated)
        && doc.id !== root && !doc.path.includes('/' + root + '/') && doc.path.endsWith('/' + doc.id + '.sy')
        && !!doc.title.trim() && !risky.test(doc.hpath) && !risky.test(doc.title) && !excluded.test(doc.hpath);
}

// Extract complete, explicitly marked statements, preserving section context. Never execute note text.
export function extractStatement(markdown: string): string | undefined {
    const headings: string[] = [];
    let fence = '', best = '', score = 0;
    for (const raw of markdown.split(/\r?\n/)) {
        const line = raw.trim().replace(/\{:[^{}]*\}/g,'').trim();
        const marker = line.match(/^(`{3,}|~{3,})/);
        if (marker) {
            if (!fence) fence = marker[1];
            else if (line.startsWith(fence) && !line.slice(fence.length).trim()) fence = '';
            continue;
        }
        if (fence || !line) continue;
        const heading = line.match(/^(#{1,6})\s+(.+)/);
        if (heading) {
            headings.length = heading[1].length - 1;
            headings.push(heading[2]);
            continue;
        }
        if (headings.some(h => unsafeHeading.test(h) || risky.test(h) || unsafeLine.test(h))) continue;
        const value = line.replace(/^(?:[-+*]|\d+[.)、])\s+/, '').replace(/\*\*/g,'').trim();
        if (value.length < 12 || value.length > 200 || risky.test(value) || unsafeLine.test(value)
            || /^([>|#~]|图\s*\d|表\s*\d)/.test(value) || unsafeHeading.test(value)) continue;
        const rank = /^(?:我(?:习惯|喜欢|偏好|希望)|以后(?:请|统一|默认)|我们决定|本项目(?:约定|采用|统一)|I prefer|we decided)/i.test(value) ? 4
            : /(?:约定|维护原则|注意事项|规范|工作流程|决策|使用方式|结论|conclusions?|conventions?)/i.test(headings.join(' ')) ? 3
            : /^(?:核心问题|研究目标|结论|经验|约定|注意事项|原则|总结|项目目标|本项目|本研究|本笔记本|decision|conclusion|lessons? learned)/i.test(value) ? 2 : 0;
        if (rank > score) {
            score = rank;
            const section = headings.at(-1);
            best = section && section.length <= 36 ? section + ' · ' + value : value;
        }
    }
    return best || undefined;
}

const fields = 'd.id,d.box,d.path,d.hpath,d.updated,d.content AS title';
function source(row: unknown): MemorySource {
    if (!isRecord(row) || !['id','box','path','hpath','title','updated'].every(key => typeof row[key] === 'string'))
        throw new Error('invalid');
    return row as unknown as MemorySource;
}

async function previousImports(client: SiYuanClient, binding: MemoryBinding) {
    const data = new Map<string, {version:string; id:string}>();
    let cursor = '';
    do {
        const rows = await querySQL(client, `SELECT d.id,s.value AS src,v.value AS version FROM blocks d
            JOIN attributes s ON s.block_id=d.id AND s.name='custom-memory-source'
            JOIN attributes v ON v.block_id=d.id AND v.name='custom-memory-version'
            WHERE d.type='d' AND d.box='${binding.notebookId}' AND d.path LIKE '%/${binding.rootId}/%'
            AND d.id>'${cursor}' ORDER BY d.id LIMIT 50`);
        for (const row of rows) {
            if (!isRecord(row) || typeof row.id !== 'string' || !idPattern.test(row.id) || row.id <= cursor) throw new Error('invalid');
            cursor = row.id;
            const key = String(row.src), version = String(row.version);
            if ((data.get(key)?.version ?? '') < version) data.set(key,{version,id:cursor});
        }
        if (rows.length < 50) break;
    } while (true);
    return data;
}

export async function scanMemorySources(client: SiYuanClient, binding: MemoryBinding, boxes: string[], access: ImportAccess,
    progress: (count:number) => void = () => {}) {
    const check = () => {
        if (!access.read(binding.notebookId) || !boxes.length || boxes.some(id => !idPattern.test(id) || !access.read(id))) throw new Error('importAccess');
    };
    check();
    await access.refresh?.(boxes,false);
    const known = await previousImports(client, binding);
    const seen = new Set<string>();
    const candidates: MemoryCandidate[] = [];
    let scanned = 0, excluded = 0, unchanged = 0, duplicates = 0, failed = 0, cursor = '';
    do {
        check();
        const rows = await querySQL(client, `SELECT ${fields} FROM blocks d WHERE d.type='d'
            AND d.box IN ('${boxes.join("','")}') AND d.id>'${cursor}' ORDER BY d.id LIMIT 50`);
        for (const row of rows) {
            check();
            const doc = source(row);
            if (!idPattern.test(doc.id) || doc.id <= cursor || !boxes.includes(doc.box)) throw new Error('invalid');
            cursor = doc.id;
            progress(++scanned);
            if (!eligibleSource(doc,binding.rootId)) { excluded++; continue; }
            const prev = known.get(doc.id);
            if (prev && prev.version >= doc.updated) { unchanged++; continue; }
            let text: string | undefined;
            try {
                text = extractStatement((await getBlockKramdown(client,doc.id)).kramdown);
            } catch { failed++; continue; }
            check();
            if (!text) continue;
            const normalized = text.split(' · ').at(-1)!.toLowerCase().replace(/[\s\p{P}]/gu,'');
            if (seen.has(normalized)) { duplicates++; continue; }
            seen.add(normalized);
            const name = doc.title.replace(/[\/\\\x00-\x1f]/g,' ').slice(0,34);
            candidates.push({source:doc, title:name+' · '+doc.id.slice(-7)+'-'+doc.updated, text, changed:!!prev, previous:prev?.id});
        }
        if (rows.length < 50) break;
    } while (true);
    check();
    await access.refresh?.(boxes,false);
    check();
    return {scanned, excluded, unchanged, duplicates, failed, candidates};
}

// Explicit settings import. Recheck the source and pending folder before each create, never overwrite.
export async function saveMemoryCandidate(client: SiYuanClient, binding: MemoryBinding, access: ImportAccess, item: MemoryCandidate) {
    const doc = item.source;
    const allowed = () => access.read(doc.box) && access.read(binding.notebookId) && access.write();
    if (!allowed() || !eligibleSource(doc,binding.rootId)) throw new Error('importAccess');
    const previous = (await previousImports(client,binding)).get(doc.id);
    if (previous && previous.version >= doc.updated) throw new Error('duplicate');
    const folder = await memoryFolder(client,binding,'pending');
    const path = await getHPathByID(client,folder.id);
    const parents = await getIDsByHPath(client,path,binding.notebookId);
    if (!path || parents?.length !== 1 || parents[0] !== folder.id) throw new Error('moved');
    const target = path+'/'+item.title;
    if (/[\/\\\x00-\x1f]/.test(item.title) || !item.title.trim() || item.title.length>80) throw new Error('invalid');
    if ((await getIDsByHPath(client,target,binding.notebookId))?.length) throw new Error('duplicate');
    const [row] = await querySQL(client,`SELECT ${fields} FROM blocks d WHERE d.type='d' AND d.id='${doc.id}' AND d.box='${doc.box}' LIMIT 1`);
    const location = await getPathByID(client,doc.id);
    if (!row || source(row).updated !== doc.updated || source(row).hpath !== doc.hpath ||
        (location.notebook ?? location.box) !== doc.box || location.path !== doc.path ||
        extractStatement((await getBlockKramdown(client,doc.id)).kramdown) !== item.text) throw new Error('stale');
    await access.refresh?.([doc.box],true);
    if (!allowed()) throw new Error('importAccess');
    const id = await createDoc(client,binding.notebookId,target,
        item.text+'\n\n来源 (('+doc.id+" '查看原文')) · 原文更新 "+doc.updated.slice(0,8));
    await flushTransaction(client);
    if (!allowed() || !await isReadableMemoryDocument(client,{canRead:allowed},folder.scope,id)) throw new Error('verify');
    await setBlockAttrs(client,id,{icon:'1f4a1','custom-memory-source':doc.id,'custom-memory-version':doc.updated});
    await flushTransaction(client);
    await reloadFiletree(client).catch(()=>undefined);
    return id;
}
