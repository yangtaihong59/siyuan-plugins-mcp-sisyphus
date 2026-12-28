import { z } from 'zod';
import { REVIEW_ID } from '../../shared/note-review';

const id = z.string().regex(REVIEW_ID);
const documentID = id.describe('Document root ID');
export const annotationTarget = {
    documentID,
    id: id.describe('First selected block ID'),
    reviewId: id.describe('Thread ID'),
    round: id.describe('Round ID'),
};

export const AnnotationListSchema = z.object({
    action: z.literal('list'),
    documentID,
    round: id.optional().describe('Submission round ID'),
    state: z.enum(['pending', 'answered', 'accepted']).default('pending').describe('Filter by state'),
});
export const AnnotationUpdateSchema = z.object({
    action: z.literal('update'),
    ...annotationTarget,
    comment: z.string().trim().min(1).max(4000).describe('Revised comment'),
});
export const AnnotationReplySchema = z.object({
    action: z.literal('reply'),
    ...annotationTarget,
    reply: z.string().trim().min(1).max(4000).describe('Reply text'),
    model: z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f\u007f\u2028\u2029]+$/).optional()
        .describe('Replying model name or ID'),
    replacement: z.string().max(12000).regex(/^[^\r\n\u0000]*$/).optional().describe('New text for the quote'),
});
