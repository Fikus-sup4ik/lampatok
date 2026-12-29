// Собирает ленту на домашнем компьютере и отправляет её на GitHub: домашнему адресу TikTok отдаёт всех авторов.
// Лента ложится одним коммитом в ветку feed, оттуда её забирает .github/workflows/feed.yml.
// Нужны git и gh, в котором выполнен вход. Итог каждого запуска пишется в home.log.
//
//   node home.mjs

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFeed, readAuthors } from './feed.mjs';
import { addComments } from './comments.mjs';
import { addTitles } from './titles.mjs';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const MIN_CLIPS = 20;

const run = (program, args, input) => execFileSync(program, args, { cwd: HERE, input, encoding: 'utf8', windowsHide: true, timeout: 120_000, stdio: ['pipe', 'pipe', 'pipe'] }).trim();

function log(text) {
    console.log(text);
    writeFileSync(new URL('home.log', import.meta.url), `${new Date().toLocaleString('ru')} ${text}\n`, { flag: 'a' });
}

async function send(feed) {
    await addTitles(feed);
    const said = await addComments(feed);

    // Коммит собираем в обход рабочей папки, чтобы не задеть файлы и текущую ветку
    const blob = run('git', ['hash-object', '-w', '--stdin'], JSON.stringify(feed));
    const tree = run('git', ['mktree'], `100644 blob ${blob}\tfeed.json\n`);
    const commit = run('git', ['commit-tree', tree, '-m', 'Лента']);

    run('git', ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', '--force', 'origin', `${commit}:refs/heads/feed`]);
    run('gh', ['workflow', 'run', 'feed.yml', '--ref', 'main']);

    return said;
}

try {
    const { feed, errors } = await buildFeed(await readAuthors());
    if (feed.clips.length < MIN_CLIPS) throw new Error(`роликов всего ${feed.clips.length}: ${errors[0] ?? ''}`);

    const said = await send(feed);
    log(`отправлено: ${feed.clips.length} роликов от ${Object.keys(feed.authors).length} авторов${errors.length ? `, пропущено ${errors.length}` : ''}, с названиями из комментариев ${said}`);
} catch (error) {
    log(`не получилось: ${error.stderr || error.message}`);
    process.exitCode = 1;
}
