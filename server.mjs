// Lampa Tok на своём компьютере: настоящая Lampa, в которой плагин уже установлен.
//
//   node server.mjs          http://localhost:9118, доступно только с этого компьютера
//   node server.mjs --lan    то же для телефона и телевизора в домашней сети

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { buildAll } from './feed.mjs';
import { addComments } from './comments.mjs';
import { addTitles } from './titles.mjs';

const PORT = Number(process.env.PORT) || 9118;
const LAN = process.argv.includes('--lan');
const LAMPA = 'http://lampa.mx';
const FEED_FRESH = 60 * 60 * 1000;

// Lampa при первом запуске спрашивает язык и не знает о плагине: подсказываем до её загрузки
const SETUP = `<script>
(function () {
    var mine = location.origin + '/lampatok.js', list = [];
    try { list = JSON.parse(localStorage.getItem('plugins') || '[]'); } catch (e) {}
    if (!list.some(function (plugin) { return plugin.url === mine; })) list.push({ url: mine, status: 1, name: 'Lampa Tok', author: '' });
    localStorage.setItem('plugins', JSON.stringify(list));
    if (!localStorage.getItem('language')) localStorage.setItem('language', 'ru');
})();
</script>`;

let feed = null;

function freshFeed() {
    if (!feed || Date.now() - feed.time > FEED_FRESH) {
        const next = { time: Date.now(), body: collect() };

        next.body.catch(() => { if (feed === next) feed = null; });
        feed = next;
    }

    return feed.body;
}

async function collect() {
    const result = await buildAll();

    result.errors.forEach((line) => console.warn('пропущен', line));
    await addTitles(result.feed);
    if (!result.feed.clips.length) throw new Error('не пришло ни одного ролика');
    console.log(`лента: ${result.feed.clips.length} роликов`);

    // Комментарии читаются долго, поэтому лента их не ждёт: названия оттуда появятся при следующем открытии
    addComments(result.feed).then(() => { if (feed) feed.body = Promise.resolve(JSON.stringify(result.feed)); });

    return JSON.stringify(result.feed);
}

function send(response, status, type, body) {
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    response.end(body);
}

async function loadLampa(target, headers, attempts = 2) {
    try {
        const answer = await fetch(target, { headers, signal: AbortSignal.timeout(20_000) });

        return {
            status: answer.status,
            type: answer.headers.get('content-type') ?? 'application/octet-stream',
            body: Buffer.from(await answer.arrayBuffer()),
        };
    } catch (error) {
        if (attempts > 1) return loadLampa(target, headers, attempts - 1);
        throw error;
    }
}

async function proxyLampa(request, response) {
    const target = new URL(LAMPA + request.url);
    if (target.origin !== LAMPA) return send(response, 400, 'text/plain; charset=utf-8', 'Неверный адрес');

    // Отвечаем, только когда файл получен целиком: оборванный браузер запомнил бы на час
    const { status, type, body } = await loadLampa(target, {
        'user-agent': request.headers['user-agent'] ?? '',
        accept: request.headers.accept ?? '*/*',
    });

    if (type.includes('text/html')) return send(response, status, type, body.toString('utf8').replace(/<head[^>]*>/i, (tag) => tag + SETUP));

    response.writeHead(status, { 'content-type': type, 'cache-control': status === 200 ? 'max-age=3600' : 'no-store' });
    response.end(body);
}

const server = createServer(async (request, response) => {
    const path = request.url.split('?')[0];

    try {
        if (request.method !== 'GET') send(response, 405, 'text/plain; charset=utf-8', 'Только GET');
        else if (path === '/lampatok.js') send(response, 200, 'text/javascript; charset=utf-8', await readFile(new URL('lampatok.js', import.meta.url)));
        else if (path === '/feed.json') send(response, 200, 'application/json; charset=utf-8', await freshFeed());
        else await proxyLampa(request, response);
    } catch (error) {
        console.error(path, error.message);
        send(response, 502, 'text/plain; charset=utf-8', error.message);
    }
});

server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Порт ${PORT} занят. Другой порт задаёт переменная PORT.` : error.message);
    process.exit(1);
});

server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Lampa с плагином: http://localhost:${PORT}`);
    if (!LAN) return;

    for (const address of Object.values(networkInterfaces()).flat()) {
        if (address.family !== 'IPv4' || address.internal) continue;

        console.log(`Для телефона и телевизора: http://${address.address}:${PORT}`);
        console.log(`Только плагин, для своей Lampa: http://${address.address}:${PORT}/lampatok.js`);
    }
});
