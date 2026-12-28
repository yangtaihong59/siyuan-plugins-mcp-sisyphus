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
    const folderPath = '/' + [binding.rootId, sectionID].join('/');
    const documentID = id(10);
    const path = folderPath + '/' + documentID + '.sy';
    const insert = db.prepare('INSERT INTO blocks VALUES(?,?,?,?,?,?,?,?,?)');
    insert.run(documentID, documentID, notebookId, path, 'd', '交接', 1, 0, 'rev1');
    body.split('\n\n').forEach((part, i) => {
        const heading = part.startsWith('## ');
        insert.run(id(500 - i), documentID, notebookId, path, heading ? 'h' : 'p',
            heading ? part.slice(3) : part, 1, heading ? 5 : 10, 'blockRev');
    });
    const livePaths = new Map([[sectionID, folderPath + '.sy'], [documentID, path]]);
    const client = createMockClient({ request: async (endpoint: string, args: any) => {
        if (endpoint === '/api/query/sql') return db.prepare(args.stmt).all();
        if (endpoint === '/api/block/getBlockKramdown') {
            expect(args.id).toBe(documentID);
            return { id: args.id, kramdown };
        }
        expect(endpoint).toBe('/api/filetree/getPathByID');
        return { notebook: notebookId, path: livePaths.get(args.id) };
    } });
    return { db, client, livePaths, documentID };
}
