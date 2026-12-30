// Ищет названия фильмов в комментариях TikTok: зрители часто пишут их, когда автор промолчал.
// В ленту попадают только названия, а плагин сверяет их с базой фильмов.

const PARALLEL = 4;
const LIMIT = 3;
const TIME = 40_000;
const QUESTION = /\?|пож|плиз|please|прошу|(?:^|\s)п+ж+(?:\s|$)|подскаж|скажите|напиши|дайте|что за|как назыв|как называется/i;
const NOISE = /(?:^|[^а-яё])(?:это|фильма?|сериала?|мультик|мультфильма?|кино|название|называется|назва|серия|сезон|смотреть|film|movie|name)(?![а-яё])/gi;

function clean(text) {
    return text
        .replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, ' ')
        .replace(/\[[^\]]*\]|@\S+|#\S+/g, ' ')
        // Сезон и серия в название не входят, а номер части входит
        .replace(/\s\d+(?:-?[а-яё]{1,2})?\s*(?:сезон|сери)[а-яё]*.*$/i, '')
        .replace(/\sчасть$/i, '')
        .replace(/\s+/g, ' ')
        .replace(/^[\s:;,.\-–—"'«»()]+|[\s:;,.\-–—"'«»(]+$/g, '');
}

function key(text) {
    return text.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-яіїєґ0-9]+/g, ' ').trim();
}

/** Название, которое в комментарии сказано прямо, или null */
function stated(text) {
    const year = /(?:^|\D)((?:19|20)\d\d)(?!\d)/.exec(text);
    // «Советую ещё фильм, называется…» — это уже про другой фильм, поэтому слов впереди немного
    const named = /^(?:\S+\s+){0,3}?(?:называется|название|назва)(?![а-яё])(?:\s+(?:фильма|сериала|мультика|мультфильма)(?![а-яё]))?\s*[:\-–—]?\s*(.+)$/i.exec(text);
    const quoted = /[«"“]([^«»"“”]{2,60})[»"”]/.exec(text);
    let title = quoted && (named || year || /^(?:это\s+)?(?:фильм|сериал|мультфильм|мультик)?\s*[«"“]/i.test(text)) ? quoted[1] : named ? named[1] : year ? text.slice(0, text.indexOf(year[1])) : '';

    title = clean(title.replace(/\(?(?:19|20)\d\d\)?.*$/, ''));

    // «Название имеет», «название фильма»: самого названия тут нет
    if (key(title.replace(NOISE, ' ')).length < 3 || title.split(' ').length > 8) return null;

    return { title, year: year ? Number(year[1]) : 0 };
}

/** До трёх названий из комментариев, сначала те, что назвали больше зрителей */
export function readTitles(comments, author) {
    const found = new Map();

    function add(title, year, who, sure) {
        const id = key(title);
        if (!id) return;

        const item = found.get(id) ?? { title, year: 0, who: new Set(), sure: false };
        item.who.add(who);
        item.year ||= year;
        item.sure ||= sure;
        found.set(id, item);
    }

    for (const { text, user } of comments) {
        if (!text || user === author || text.length > 140 || QUESTION.test(text)) continue;

        const direct = stated(text);
        if (direct) {
            add(direct.title, direct.year, user, true);
            continue;
        }

        const short = clean(text.replace(NOISE, ' '));
        const words = short.split(' ').length;
        if (words >= 2 && words <= 6) add(short, 0, user, false);
    }

    // «Плохие парни» и «Плохие парни 2»: верим тому, кто назвал часть
    for (const [id, item] of found) {
        for (const [longer, exact] of found) {
            if (longer.startsWith(id + ' ') && /^\d/.test(longer.slice(id.length + 1))) {
                item.who.forEach((who) => exact.who.add(who));
                found.delete(id);
            }
        }
    }

    return [...found.values()]
        .filter((item) => item.sure || item.who.size > 1)
        .sort((a, b) => b.who.size - a.who.size || Number(b.sure) - Number(a.sure) || Number(b.year > 0) - Number(a.year > 0))
        .slice(0, LIMIT)
        .map(({ title, year }) => ({ title, year }));
}

async function load(id) {
    const comments = [];

    for (const cursor of [0, 50]) {
        const response = await fetch(`https://www.tiktok.com/api/comment/list/?aid=1988&aweme_id=${id}&count=50&cursor=${cursor}`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36' },
            signal: AbortSignal.timeout(9_000),
        });
        if (!response.ok) throw new Error(`TikTok ответил ${response.status}`);

        const page = await response.json();
        comments.push(...(page.comments ?? []).map((item) => ({ text: item.text ?? '', user: item.user?.unique_id })));
        if (!page.has_more) break;
    }

    return comments;
}

/** Дописывает роликам без узнанного фильма названия из комментариев. Не вышло — лента остаётся как была */
export async function addComments(feed) {
    const queue = feed.clips.filter((clip) => !clip.film && /^\d+$/.test(clip.id));
    const until = Date.now() + TIME;
    let failures = 0;

    await Promise.all(Array.from({ length: PARALLEL }, async () => {
        // Несколько отказов подряд значат, что TikTok просит подождать
        while (queue.length && failures < 3 && Date.now() < until) {
            const clip = queue.shift();

            try {
                const said = readTitles(await load(clip.id), clip.author);
                if (said.length) clip.said = said;
                failures = 0;
            } catch {
                failures++;
            }
        }
    }));

    return feed.clips.filter((clip) => clip.said).length;
}
