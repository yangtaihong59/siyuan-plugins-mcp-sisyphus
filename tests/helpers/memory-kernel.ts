import { createRequire } from 'node:module';
import { expect } from 'vitest';
import { createMockClient } from './mock-client';

const id = (n: number) => '20261220000000-' + String(n).padStart(7, '0');
const notebookId = id(1);
export const binding = { notebookId, rootId: id(2), core: id(3), projects: id(4), handoffs: id(5), pending: id(20),
    entries: [{ name: 'A', project: id(6), handoff: id(7) }, { name: 'AA', project: id(8), handoff: id(9) }] };

export function orderedMemoryKernel(body: string, sectionID = binding.core, kramdown = body) {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE blocks (id TEXT PRIMARY KEY, root_id, box, path, type, content TEXT, updated, sort, hash)');
    db.exec('CREATE TABLE refs (box, root_id, def_block_root_id)');
    const livePaths = new Map<string, string>();
    const bodies = new Map<string, string>();
    const insert = db.prepare('INSERT INTO blocks VALUES(?,?,?,?,?,?,?,?,?)');
    let nextBlock = 500;
    function addDocument(note: { documentID: string; title: string; body: string; sectionID?: string;
        projectID?: string; kramdown?: string; updated?: number }) {
        const folderPath = '/' + [binding.rootId, note.sectionID ?? binding.core, note.projectID].filter(Boolean).join('/');
        const path = folderPath + '/' + note.documentID + '.sy';
        const updated = note.updated ?? 1;
        livePaths.set(note.projectID ?? note.sectionID ?? binding.core, folderPath + '.sy');
        livePaths.set(note.documentID, path);
        bodies.set(note.documentID, note.kramdown ?? note.body);
        insert.run(note.documentID, note.documentID, notebookId, path, 'd', note.title, updated, 0, 'rev1');
        for (const part of note.body.split('\n\n')) {
            const heading = part.startsWith('## ');
            insert.run(id(nextBlock--), note.documentID, notebookId, path, heading ? 'h' : 'p',
                heading ? part.slice(3) : part, updated, heading ? 5 : 10, 'blockRev');
        }
    }
    const documentID = id(10);
    addDocument({ documentID, title: '交接', body, sectionID, kramdown });
    const client = createMockClient({ request: async (endpoint: string, args: any) => {
        if (endpoint === '/api/query/sql') return db.prepare(args.stmt).all();
        if (endpoint === '/api/block/getBlockKramdown') return { id: args.id, kramdown: bodies.get(args.id) };
        if (endpoint === '/api/search/semanticSearchBlock') return { blocks: [] };
        expect(endpoint).toBe('/api/filetree/getPathByID');
        return { notebook: notebookId, path: livePaths.get(args.id) };
    } });
    return { db, client, livePaths, documentID, addDocument };
}
