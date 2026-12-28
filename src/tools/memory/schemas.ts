import { z } from 'zod';

const project = z.string().trim().min(1).describe('Exact name from projects. Omit for common memory.');
const id = z.string().regex(/^\d{14}-[a-z0-9]{7}$/);
const title = z.string().trim().min(1).max(80).regex(/^(?!\.{1,2}$)[^\/\\\x00-\x1f]+$/);
const markdown = z.string().trim().min(1).max(8000).describe('Concise note, conclusion first. No secrets or raw chat transcripts.');
const scope = { project: project.optional() };
const destination = { ...scope, handoff: z.boolean().optional().describe('Use the specified project’s handoff folder.') };
export const boot = z.object({ action: z.literal('boot'), ...scope });
export const recall = z.object({ action: z.literal('recall'), ...scope, query: z.string().trim().min(1).max(160),
    semantic: z.boolean().optional().describe('Also search the configured SiYuan embedding index.'),
    linked: z.boolean().optional().describe('Include scoped one-hop references.') });
export const projects = z.object({ action: z.literal('projects') });
export const remember = z.object({ action: z.literal('remember'), title, markdown, ...scope,
    pending: z.boolean().optional().describe('Defaults to true. Use false only for user-confirmed facts.') });
export const summarize = z.object({ action: z.literal('summarize'), project, title, markdown });
export const update = z.object({ action: z.literal('update'), ...destination, documentID: id, blockID: id,
    markdown: markdown.refine(text => text.length <= 4000 && !/[\r\n]/.test(text), 'One paragraph, up to 4000 characters.') });
export const link = z.object({ action: z.literal('link'), ...scope, documentID: id, targetID: id });
export const review = z.object({ action: z.literal('review'), ...destination,
    queue: z.enum(['pending','archive','active']).optional(), page: z.number().int().min(1).max(10000).optional() });
export const approve = z.object({ action: z.literal('approve'), documentID: id, ...scope });
export const forget = z.object({ action: z.literal('forget'), documentID: id, ...destination, pending: z.boolean().optional() });
export const restore = z.object({ action: z.literal('restore'), documentID: id, ...destination });
