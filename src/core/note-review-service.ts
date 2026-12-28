import type { SiYuanClient } from '../api/client';
import { getBlockAttrs, setBlockAttrs } from '../api/block';
import { readReviewThreads, reviewAttrs, type ReviewThread } from '../shared/note-review';

export async function loadReviews(client: SiYuanClient, documentID: string) {
    return readReviewThreads(await getBlockAttrs(client, documentID));
}

export async function saveReviews(client: SiYuanClient, documentID: string, threads: ReviewThread[]) {
    if (threads.length) await setBlockAttrs(client, documentID, reviewAttrs(threads));
}
