import type { HandleFetch } from '@sveltejs/kit';
import { answerPagesReadOf, isMusicPagesRead } from '$lib/server/musicPages';

// The Song Library's pages, rendered on the server, read the music service through its binding, not
// over the internet ($lib/server/musicPages.ts). Every other fetch goes as it would.
export const handleFetch: HandleFetch = async ({ event, request, fetch }) =>
  isMusicPagesRead(new URL(request.url)) ? answerPagesReadOf(request, event) : fetch(request);
