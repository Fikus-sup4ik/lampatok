// Ролики YouTube Shorts: берёт их со страницы Shorts самого канала, ключ не нужен.

const DATA = /var ytInitialData = (\{.*?\});<\/script>/s;
const PER_CHANNEL = 12;
const TIMES = { тыс: 1e3, млн: 1e6, миллион: 1e6, млрд: 1e9, миллиард: 1e9 };

/** «…, 4,2 миллиона просмотров» → 4200000 */
function readViews(text) {
    const found = /([\d\u00a0 ]+(?:[.,]\d+)?)\s*(тыс|млн|млрд|миллион|миллиард)?[а-яё.]*\s+просмотр[а-яё]*[^а-яё]*$/i.exec(text);
    if (!found) return 0;

    return Math.round(Number(found[1].replace(/[\u00a0 ]/g, '').replace(',', '.')) * (TIMES[found[2]?.toLowerCase()] ?? 1)) || 0;
}

function collect(node, found) {
    if (!node || typeof node !== 'object') return;
    if (node.shortsLockupViewModel) found.push(node.shortsLockupViewModel);
    else Object.values(node).forEach((child) => collect(child, found));
}

/** Достаёт канал и его ролики из HTML страницы Shorts */
export function parseShorts(html, handle, now) {
    const state = DATA.exec(html);
    if (!state) throw new Error('на странице YouTube нет данных о роликах');

    const page = JSON.parse(state[1]);
    const about = page.metadata?.channelMetadataRenderer ?? {};
    const author = `yt-${handle}`;
    const items = [];
    collect(page.contents, items);

    const clips = items.map((item) => ({
        video: item.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId,
        text: item.overlayMetadata?.primaryText?.content ?? '',
        views: readViews(item.accessibilityText ?? ''),
    })).filter((item) => /^[\w-]{11}$/.test(item.video ?? '')).slice(0, PER_CHANNEL).map((item, index) => ({
        id: `yt-${item.video}`,
        author,
        text: item.text.trim(),
        width: 1080,
        height: 1920,
        views: item.views,
        // Дату YouTube в списке не пишет, только порядок: считаем, что канал выкладывает два ролика в день
        time: now - index * 12 * 3600,
        cover: `https://i.ytimg.com/vi/${item.video}/oardefault.jpg`,
        src: `https://www.youtube.com/shorts/${item.video}`,
    }));
    if (!clips.length) throw new Error('на канале нет Shorts');

    return { author: { id: author, name: about.title || handle, avatar: about.avatar?.thumbnails?.[0]?.url ?? '' }, clips };
}

export async function loadChannel(id, attempts = 2) {
    const handle = id.replace(/^yt-/, '');

    try {
        const response = await fetch(`https://www.youtube.com/@${encodeURIComponent(handle)}/shorts?hl=ru`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36',
                'Accept-Language': 'ru',
            },
            signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) throw new Error(`YouTube ответил ${response.status}`);

        return parseShorts(await response.text(), handle, Math.floor(Date.now() / 1000));
    } catch (error) {
        if (attempts > 1) return loadChannel(id, attempts - 1);
        throw error;
    }
}
