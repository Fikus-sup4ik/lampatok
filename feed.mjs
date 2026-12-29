// Сборщик ленты для Lampa Tok. Node 18+, без зависимостей.
// Читает официальную страницу-встраивание TikTok (tiktok.com/embed/@автор):
// там лежат последние 8–13 роликов автора вместе с обложками и ссылками на mp4.
//
//   node feed.mjs [адрес прошлой ленты]    собрать dist/ (плагин + feed.json) для размещения на хостинге

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = new URL('./', import.meta.url);
const STATE = /<script id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/;
const PARALLEL = 6;
const MIN_CLIPS = 20;
// Ссылки TikTok живут двое суток: ролики из прошлой ленты берём, пока им меньше полутора
const KEEP = 36 * 3600;

class TooOften extends Error {}

/** Достаёт автора и его ролики из HTML страницы-встраивания. */
export function parseEmbed(html) {
    const state = STATE.exec(html);
    if (!state) throw new Error('на странице нет данных о роликах');

    const pages = Object.values(JSON.parse(state[1])?.source?.data ?? {});
    const page = pages.find((item) => item && Array.isArray(item.videoList));
    if (!page) throw new Error('на странице нет списка роликов');

    const user = page.userInfo ?? {};
    const clips = page.videoList
        // У фото-каруселей вместо видео лежит звук, закрытые ролики не проигрываются
        .filter((item) => !item.privateItem && item.width > 0 && /mime_type=video|\.mp4/.test(item.playAddr ?? ''))
        .map((item) => ({
            id: String(item.id),
            author: user.uniqueId ?? item.authorUniqueId,
            text: (item.desc ?? '').trim(),
            width: item.width,
            height: item.height,
            views: item.playCount ?? 0,
            cover: item.originCoverUrl || item.coverUrl || '',
            src: item.playAddr,
        }));

    return {
        author: { id: user.uniqueId, name: user.nickname || user.uniqueId, avatar: user.avatarThumbUrl ?? '' },
        clips,
    };
}

async function loadAuthor(id, attempts = 2) {
    try {
        const response = await fetch(`https://www.tiktok.com/embed/@${encodeURIComponent(id)}`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36' },
            signal: AbortSignal.timeout(20_000),
        });
        if (response.status === 429) throw new TooOften('TikTok просит не спрашивать так часто');
        if (!response.ok) throw new Error(`TikTok ответил ${response.status}`);

        return parseEmbed(await response.text());
    } catch (error) {
        if (attempts > 1 && !(error instanceof TooOften)) return loadAuthor(id, attempts - 1);
        throw error;
    }
}

export async function readAuthors() {
    return JSON.parse(await readFile(new URL('authors.json', HERE), 'utf8'));
}

/**
 * Собирает ленту. Кого TikTok не отдал, те попадают в errors, а их ролики берутся из прошлой ленты old.
 * Серверу GitHub TikTok отдаёт за раз не всех, поэтому первыми спрашиваем тех, кого не обновляли дольше.
 */
export async function buildFeed(ids, old = { authors: {}, clips: [] }) {
    const now = Math.floor(Date.now() / 1000);
    // В первых лентах у авторов нет своего времени, тогда считаем по времени всей ленты
    const updated = (id) => (old.authors[id] ? old.authors[id].updated ?? old.updated : 0);
    const queue = [...new Set(ids)].sort((a, b) => updated(a) - updated(b));
    const authors = {};
    const clips = [];
    const errors = [];

    function skip(id, reason) {
        const kept = now - updated(id) < KEEP;

        errors.push(`@${id}: ${reason}${kept ? ', ролики взяты из прошлой ленты' : ''}`);
        if (!kept) return;

        authors[id] = { ...old.authors[id], updated: updated(id) };
        clips.push(...old.clips.filter((clip) => clip.author === id));
    }

    await Promise.all(Array.from({ length: PARALLEL }, async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
            try {
                const found = await loadAuthor(id);
                authors[found.author.id] = { name: found.author.name, avatar: found.author.avatar, updated: now };
                clips.push(...found.clips);
            } catch (error) {
                skip(id, error.message);
                // Дальше спрашивать бесполезно: откажут и остальным
                if (error instanceof TooOften) queue.splice(0).forEach((rest) => skip(rest, 'не спрашивали'));
            }
        }
    }));

    clips.sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));

    return { feed: { version: 1, updated: now, authors, clips }, errors };
}

async function readOld(url) {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (response.ok) return await response.json();
        console.warn(`прошлой ленты нет: ${response.status}`);
    } catch (error) {
        console.warn(`прошлая лента не открылась: ${error.message}`);
    }
}

async function main() {
    const old = process.argv[2] ? await readOld(process.argv[2]) : undefined;
    const { feed, errors } = await buildFeed(await readAuthors(), old);

    errors.forEach((line) => console.warn('пропущен', line));
    // Пустую ленту не публикуем: пусть на хостинге останется прошлая рабочая
    if (feed.clips.length < MIN_CLIPS) throw new Error(`роликов всего ${feed.clips.length}, лента не собрана`);

    await mkdir(new URL('dist/', HERE), { recursive: true });
    await writeFile(new URL('dist/feed.json', HERE), JSON.stringify(feed));
    await copyFile(new URL('lampatok.js', HERE), new URL('dist/lampatok.js', HERE));

    console.log(`Готово: ${feed.clips.length} роликов от ${Object.keys(feed.authors).length} авторов → dist/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
