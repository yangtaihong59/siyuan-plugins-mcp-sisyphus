import { z } from 'zod';
import { ANNOTATION_ACTIONS, type AnnotationAction } from '../../core/config';
import { ANNOTATION_ACTION_HINTS, ANNOTATION_GUIDANCE } from '../../core/help';
import { defineTool } from '../internal/define-tool';
import { createZodActionVariant, type ActionVariant } from '../internal/shared';
import { listAnnotations, writeAnnotation } from '../internal/annotation-handlers';
import { AnnotationListSchema, AnnotationReplySchema, AnnotationUpdateSchema } from '../internal/annotation-schemas';

export const ANNOTATION_VARIANTS: ActionVariant<AnnotationAction>[] = [
    createZodActionVariant('list', AnnotationListSchema, 'Read submitted annotations, quoted text and conversation history for one note.'),
    createZodActionVariant('update', AnnotationUpdateSchema, 'Revise the annotation comment while preserving the original.'),
    createZodActionVariant('reply', AnnotationReplySchema, 'Reply to an annotation and optionally revise the quoted passage in the note.'),
];

export const { listTools: listAnnotationTools, callTool: callAnnotationTool } = defineTool<AnnotationAction>({
    name: 'annotation',
    description: 'Read, revise and reply to note annotations.',
    variants: ANNOTATION_VARIANTS,
    actionSchema: z.enum(ANNOTATION_ACTIONS),
    aggregateOptions: { guidance: ANNOTATION_GUIDANCE, actionHints: ANNOTATION_ACTION_HINTS },
    handlers: { list: listAnnotations, update: writeAnnotation, reply: writeAnnotation },
});
