// Названия фильмов для роликов, где автор его не написал: titles.json, ключ — номер ролика.

import { readFile } from 'node:fs/promises';

/** Добавляет роликам узнанные фильмы */
export async function addTitles(feed) {
    const titles = JSON.parse(await readFile(new URL('titles.json', import.meta.url), 'utf8'));

    for (const clip of feed.clips) if (titles[clip.id]) clip.film = titles[clip.id];
}
