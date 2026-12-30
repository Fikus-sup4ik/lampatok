/**
 * Lampa Tok: лента коротких вертикальных роликов в Lampa. Сцены из фильмов и сериалов, источники: TikTok и YouTube Shorts.
 *
 * Один файл без сборки, ES5 и простой CSS: плагин должен работать и на телевизорах с Chrome 38.
 * Какие ролики показывать, описано в feed.json. Его собирает feed.mjs и кладёт рядом с этим файлом.
 */
(function () {
    'use strict';

    if (window.lampatok_ready) return;
    window.lampatok_ready = true;

    var ID = 'lampatok';
    var NAME = 'Lampa Tok';
    var SCRIPT = document.currentScript ? document.currentScript.src : '';

    var FEED_FRESH = 60 * 60 * 1000;   // ссылки на видео живут двое суток, через час ленту пора перечитать
    var FILM_RETRY = 3 * 24 * 60 * 60 * 1000;
    var SEEN_LIMIT = 600;
    var SAVED_LIMIT = 200;
    var FILMS_LIMIT = 600;
    var FILMS_WAIT = 8000;       // сколько ждать базу фильмов перед показом ленты
    var FILMS_ENOUGH = 5;        // если узнали меньше, показываем все ролики

    var ICONS = {
        app: '<svg viewBox="0 0 38 38" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="11.5" y="4.5" width="15" height="29" rx="4.5" stroke="currentColor" stroke-width="3"/><path d="M17 15v8c0 .7.8 1.1 1.3.7l5.3-4c.4-.3.4-1 0-1.3l-5.3-4c-.5-.5-1.3-.1-1.3.6z" fill="currentColor"/><path d="M6.4 12.2L3.2 10M5.6 19H2M6.4 25.8L3.2 28M31.6 12.2l3.2-2.2M32.4 19H36M31.6 25.8l3.2 2.2" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
        heart: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 20.3S3.2 15.4 3.2 9.2A4.7 4.7 0 0 1 12 6.9a4.7 4.7 0 0 1 8.8 2.3c0 6.2-8.8 11.1-8.8 11.1z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
        more: '<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
        search: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
        play: '<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 5.6v12.8c0 .9 1 1.5 1.8 1l10-6.4c.7-.5.7-1.5 0-2l-10-6.4c-.8-.5-1.8.1-1.8 1z"/></svg>',
        back: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        sound: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
        silent: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M16 9.5l5 5M21 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    };

    // ------------------------------------------------------------------ Помощники

    function t(key) {
        return Lampa.Lang.translate(ID + '_' + key);
    }

    function recall(name, empty) {
        return Lampa.Storage.get(ID + '_' + name, empty);
    }

    function remember(name, value) {
        Lampa.Storage.set(ID + '_' + name, value);
    }

    function recallList(name) {
        var value = recall(name, '[]');

        return Array.isArray(value) ? value : [];
    }

    function el(tag, className, parent) {
        var node = document.createElement(tag);

        if (className) node.className = className;
        if (parent) parent.appendChild(node);

        return node;
    }

    /** Lampa вставляет пункты меню как HTML, а имена авторов приходят из сети */
    function safe(text) {
        return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    }

    function first(list, test) {
        for (var i = 0; i < list.length; i++) {
            if (test(list[i])) return list[i];
        }

        return null;
    }

    function setTransform(node, value) {
        node.style.webkitTransform = value;
        node.style.transform = value;
    }

    function setTransition(node, value) {
        node.style.webkitTransition = value;
        node.style.transition = value;
    }

    function childProfile() {
        var permit = Lampa.Account && Lampa.Account.Permit;

        return Boolean(permit && permit.child);
    }

    // ------------------------------------------------------------------ Лента роликов

    var Catalog = (function () {
        var feed = null;
        var loadedAt = 0;
        var waiting = [];

        /** Адрес плагина без параметров: Lampa дописывает к нему почту и признак входа, дальше им нельзя */
        function pluginUrl() {
            var url = SCRIPT;

            // Из своего кеша Lampa запускает плагин без адреса, тогда ищем его в списке установленных
            if (!/lampatok\.js/.test(url)) {
                var installed = Lampa.Storage.get('plugins', '[]');
                var mine = Array.isArray(installed) && first(installed, function (plugin) {
                    return plugin && /lampatok\.js/.test(plugin.url || '');
                });

                url = mine ? mine.url : recall('base', '');
            }

            url = String(url || '').split('#')[0].split('?')[0];
            if (url && url !== recall('base', '')) remember('base', url);

            return url;
        }

        function address() {
            var custom = String(recall('feed_url', '') || '').trim();

            if (custom) return /^https?:\/\//.test(custom) ? custom : 'http://' + custom;

            return pluginUrl().replace(/[^\/]*$/, 'feed.json');
        }

        function link(url) {
            return /^https?:\/\//.test(url || '') ? url : '';
        }

        function youtubeId(clip) {
            return String(clip.id).indexOf('yt-') === 0 ? String(clip.id).slice(3) : '';
        }

        function parse(data) {
            var authors = (data && data.authors) || {};
            var clips = [];

            ((data && data.clips) || []).forEach(function (clip) {
                if (!clip || !/^(?:\d+|yt-[\w-]{11})$/.test(clip.id) || !clip.author || !(clip.width > 0) || !(clip.height > 0)) return;

                var author = authors[clip.author] || {};

                clips.push({
                    id: String(clip.id),
                    youtube: youtubeId(clip),
                    // У TikTok время выхода зашито в номер ролика
                    time: parseInt(clip.time, 10) || Math.floor(Number(clip.id) / 4294967296) || 0,
                    author: String(clip.author),
                    name: String(author.name || clip.author),
                    avatar: link(author.avatar),
                    text: String(clip.text || ''),
                    width: clip.width,
                    height: clip.height,
                    views: parseInt(clip.views, 10) || 0,
                    cover: link(clip.cover),
                    src: link(clip.src),
                    film: clip.film && clip.film.title ? {
                        title: String(clip.film.title),
                        original: String(clip.film.original || ''),
                        year: parseInt(clip.film.year, 10) || 0,
                        kind: clip.film.kind === 'tv' ? 'tv' : 'movie'
                    } : null,
                    said: (Array.isArray(clip.said) ? clip.said : []).slice(0, 3).filter(function (guess) {
                        return guess && guess.title;
                    }).map(function (guess) {
                        return { title: String(guess.title), year: parseInt(guess.year, 10) || 0 };
                    })
                });
            });

            return clips.length ? { clips: clips } : null;
        }

        function finish(fresh) {
            var queue = waiting;

            if (fresh) {
                feed = fresh;
                loadedAt = Date.now();
            }

            waiting = [];
            queue.forEach(function (call) {
                if (feed) call.ok(feed);
                else call.fail();
            });
        }

        return {
            load: function (ok, fail) {
                if (feed && Date.now() - loadedAt < FEED_FRESH) return ok(feed);

                waiting.push({ ok: ok, fail: fail });
                if (waiting.length > 1) return;

                var network = new Lampa.Reguest();

                network.timeout(15000);
                network.silent(address(), function (data) {
                    finish(parse(data));
                }, function () {
                    finish(null);
                }, false, { dataType: 'json' });
            },
            forget: function () {
                feed = null;
            }
        };
    })();

    /** Порядок ленты, первый стоит по умолчанию */
    var ORDERS = ['popular', 'new', 'mixed'];

    /** Перемешивает ролики так, чтобы один автор не шёл два раза подряд */
    function shuffle(clips) {
        var piles = Object.create(null);
        var result = [];
        var last = '';

        clips.forEach(function (clip) {
            (piles[clip.author] = piles[clip.author] || []).push(clip);
        });

        while (result.length < clips.length) {
            var total = 0;
            var names = Object.keys(piles).filter(function (name) {
                return piles[name].length && name !== last;
            });

            if (!names.length) names = [last];

            names.forEach(function (name) {
                total += piles[name].length;
            });

            // Чем больше роликов осталось у автора, тем выше шанс: хвоста из одного автора не остаётся
            var ticket = Math.random() * total;
            var chosen = names[names.length - 1];

            for (var i = 0; i < names.length; i++) {
                ticket -= piles[names[i]].length;
                if (ticket < 0) {
                    chosen = names[i];
                    break;
                }
            }

            result.push(piles[chosen].splice(Math.floor(Math.random() * piles[chosen].length), 1)[0]);
            last = chosen;
        }

        return result;
    }

    /** Расставляет по выбранному порядку, но один автор по возможности не идёт два раза подряд */
    function arrange(clips) {
        var order = Lampa.Storage.field(ID + '_order');

        if (order === 'mixed') return shuffle(clips);

        var rest = clips.slice().sort(function (a, b) {
            return (order === 'new' ? 0 : b.views - a.views) || b.time - a.time;
        });
        var result = [];

        while (rest.length) {
            var index = 0;

            while (result.length && index < rest.length && rest[index].author === result[result.length - 1].author) index++;

            result.push(rest.splice(index < rest.length ? index : 0, 1)[0]);
        }

        return result;
    }

    /** Сначала то, чего зритель ещё не видел */
    function mix(clips) {
        var seen = recallList('seen');

        function isSeen(clip) {
            return seen.indexOf(clip.id) >= 0;
        }

        return arrange(clips.filter(function (clip) {
            return !isSeen(clip);
        })).concat(arrange(clips.filter(isSeen)));
    }

    function markSeen(clip) {
        var seen = recallList('seen');

        if (seen.indexOf(clip.id) >= 0) return;

        remember('seen', seen.concat(clip.id).slice(-SEEN_LIMIT));
    }

    function isSaved(clip) {
        return Boolean(first(recallList('saved'), function (item) {
            return item.id === clip.id;
        }));
    }

    function toggleSaved(clip) {
        var saved = isSaved(clip);
        var rest = recallList('saved').filter(function (item) {
            return item.id !== clip.id;
        });

        remember('saved', saved ? rest : [clip].concat(rest).slice(0, SAVED_LIMIT));

        return !saved;
    }

    // ------------------------------------------------------------------ Подпись и фильм

    /** Подпись без хештегов: хвост из них убираем целиком, внутри текста оставляем сами слова */
    function caption(text) {
        var parts = String(text || '').split(/(#+[^\s#]+)/);
        var end = parts.length;

        while (end > 1 && (parts[end - 1].match(/[^\s|\/,.]+/g) || []).length <= 2) end -= 2;

        return parts.slice(0, end).join('').replace(/#/g, '').split('|').map(function (part) {
            return part.replace(/\s+/g, ' ').replace(/^[\s\/]+|[\s\/]+$/g, '');
        }).filter(Boolean).join('\n');
    }

    function normal(title) {
        return String(title || '').toLowerCase()
            .replace(/[ёэ]/g, 'е')
            .replace(/[^a-zа-яіїєґ0-9]+/g, ' ')
            .replace(/^ | $/g, '');
    }

    /**
     * Названия, которые автор мог иметь в виду, от надёжных к догадкам (weight).
     * Каждое потом проверяется по базе TMDB, поэтому лишнее не страшно: без точного совпадения оно отпадёт.
     */
    function guessTitles(text) {
        var line = String(text || '')
            .replace(/[“”„‟″]/g, '"')
            .replace(/#+[^\s#]+/g, ' # ')
            .replace(/\s+/g, ' ');
        var guesses = [];
        var found;

        function add(title, before, after, weight) {
            var series = /(?:сериал|дорам|аниме)[^\s:]*[\s:—–-]*$/i.test(before) || /^\s*\(?\s*сериал/i.test(after) || /\(\s*сериал/i.test(title);
            var movie = /(?:фильм|мульт)[^\s:]*[\s:—–-]*$/i.test(before);
            var year = /^[^#|]{0,14}?((?:19|20)\d\d)(?!\d)/.exec(after);

            title = title
                .replace(/^\s*(?:названи[ея]\s*)?(?:(?:сериал|фильм|мультфильм|дорам)[а-яё]*\s*:?\s+)?/i, '')
                .replace(/\(.*$/, '')
                .replace(/\s+(?:смотр[а-яё]*|уже в кино|[нв]а? ки?он|[нв]а? kion)(?:\s.*)?$/i, '')
                .replace(/^[^A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9]+|[^A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9!?]+$/g, '');

            var plain = normal(title);
            var words = plain.split(' ').length;

            if (plain.length < 2 || words > 9) return;
            // «67458» — код для бота автора, а «12 12 12» с годом — настоящее название
            if (/^[\d ]+$/.test(plain) && !(year && (series || movie))) return;
            if (/^(?:кион|kion|кинопоиск|окко|okko|иви|ivi|винк|wink|premier|премьер|start|старт|tiktok|тикток|telegram|телеграм)$/.test(plain)) return;
            if (/^(?:по ссылке|в профил|в шапке|в описани|в комментар|на профил|в тгк|у нас)/.test(plain)) return;

            var guess = first(guesses, function (item) {
                return normal(item.title) === plain;
            });

            if (!guess) guesses.push(guess = { title: title, kind: '', year: 0, weight: 0 });

            guess.kind = guess.kind || (series ? 'tv' : movie ? 'movie' : '');
            guess.year = guess.year || (year ? parseInt(year[1], 10) : 0);
            guess.weight = Math.max(guess.weight, weight && weight + (guess.kind ? 2 : 0) + (guess.year ? 1 : 0));
        }

        function scan(pattern, weight) {
            found = pattern.exec(line);

            if (found) {
                var start = found.index + found[0].indexOf(found[1]);

                add(found[1], line.slice(0, start), line.slice(start + found[1].length), weight);
            }
        }

        // Сериал «Отпечатки», 📽 "Айда", 2026, сериал Бар "Один звонок"
        var quoted = /[«"]([^«»"#|]{2,70})[»"]/g;

        while ((found = quoted.exec(line))) {
            var before = line.slice(0, found.index);
            var after = line.slice(quoted.lastIndex);
            var head = /((?:сериал|фильм)[а-яё]*\s+)([А-ЯЁ][^«»"#|,.:]{1,20}) $/.exec(before);

            if (head) add(head[2] + ' ' + found[1], head[1], after, 2);
            add(found[1], before, after, 1);
        }

        // Название: Первая ракетка, Название сериала: След Чикатило (2026)
        scan(/названи[ея]\s*(?:сериала|фильма|мультфильма|дорамы)?\s*:\s*([^#|"«]{2,80})/i, 4);
        // Смотрите на КИОН названием Первый номер
        scan(/названием\s+([^#|"«]{2,60})/i, 3);
        // Фильм Мотылёк (2017) Страна, Сериал Первый номер смотри в КИОН
        scan(/(?:[Сс]ериал|[Фф]ильм|[Мм]ультфильм|[Дд]орама)\s+([А-ЯЁA-Z0-9][^#|"«(]{0,60}?)\s*(?:\(|смотр|[нв]а? К|[нв]а? K|#|\||$)/, 3);
        // 🍿Плетёный муж (2026г)
        scan(/([A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9 ,.:!?'’&-]{0,60}?)\s*\(\s*(?:19|20)\d\d/, 2);

        // Горячие головы 2 в конце подписи. Если автор прячет название в профиле, искать в тексте нечего
        if (!guesses.length && !/код|kod|[кk]0d|назван|профил|шапк|ссылк/i.test(line)) {
            var plainText = line.split(/[#|]/)[0].replace(/[^A-Za-zА-Яа-яЁё0-9 ,.:!?'’&-]+/g, ' ').trim();
            var sentences = plainText.split(/[.!?]+\s+/).filter(Boolean);

            if (sentences.length > 1) add(sentences[sentences.length - 1], '', '', 0);
            if (plainText && plainText.split(' ').length <= 4) add(plainText, '', '', 0);
        }

        return guesses.sort(function (a, b) {
            return b.weight - a.weight;
        });
    }

    var Films = (function () {
        var network = null;

        /** Сколько букв надо поменять, чтобы из одной строки вышла другая */
        function distance(a, b) {
            var row = [];

            for (var i = 0; i <= b.length; i++) row[i] = i;

            for (var y = 1; y <= a.length; y++) {
                var corner = row[0];

                row[0] = y;

                for (var x = 1; x <= b.length; x++) {
                    var above = row[x];

                    row[x] = Math.min(above + 1, row[x - 1] + 1, corner + (a[y - 1] === b[x - 1] ? 0 : 1));
                    corner = above;
                }
            }

            return row[b.length];
        }

        function isTypo(a, b) {
            var allowed = b.length >= 20 ? 2 : b.length >= 8 ? 1 : 0;

            // Цифры опечаткой не считаем: «Ёлки 8» и «Ёлки 9» — разные фильмы
            return allowed > 0 && Math.abs(a.length - b.length) <= allowed && a.replace(/\D/g, '') === b.replace(/\D/g, '') && distance(a, b) <= allowed;
        }

        /** 2: названия совпали, 1: почти, 0: это другой фильм */
        function likeness(name, guess, sameYear) {
            var whole = normal(name);
            var plain = normal(guess.title);

            // Названия иероглифами normal() стирает целиком, их сверяем как есть
            if (name && name === guess.title) return 2;
            if (!whole) return 0;
            if (whole === plain) return 2;

            var parts = String(name).split(/[:.]\s/).map(normal);

            // «Слово пацана» и «Слово пацана. Кровь на асфальте», «Не время умирать» и «007: Не время умирать»
            if (plain.indexOf(' ') > 0 && parts.indexOf(plain) >= 0) return 1;
            // «Дюна 3» и «Дюна: Часть третья» того же года
            if (sameYear && / \d$/.test(plain) && parts[0] === plain.replace(/ \d$/, '')) return 1;

            return guess.weight && isTypo(whole, plain) ? 1 : 0;
        }

        function pick(results, guess) {
            var best = null;
            var bestScore = 0;

            (results || []).forEach(function (item) {
                var tv = item.media_type === 'tv';

                if (!tv && item.media_type !== 'movie') return;
                if (guess.kind === 'tv' && !tv) return;
                if (!guess.weight && !(item.vote_count >= 20)) return;

                var year = parseInt(item.release_date || item.first_air_date, 10) || 0;
                var sameYear = Boolean(year) && year === guess.year;
                var names = [item.title, item.name, item.original_title, item.original_name];
                var fit = Math.max.apply(null, names.map(function (name) {
                    return likeness(name, guess, sameYear);
                }));

                if (!fit) return;
                // У сериала автор пишет год нового сезона, у фильма год выхода
                if (guess.year && year && (tv ? year > guess.year + 1 : Math.abs(year - guess.year) > 1)) return;

                // Среди тёзок важнее всего тип и год, дальше российское производство и известность
                var score = fit * 2 + (guess.kind === item.media_type ? 4 : 0) + (sameYear ? 3 : 0)
                    + (item.original_language === 'ru' ? 0.7 : 0)
                    + ((item.title || item.name || '').toLowerCase() === guess.title.toLowerCase() ? 0.3 : 0)
                    + Math.min(1, Math.log((item.vote_count || 0) + 1) / Math.LN10 / 4);

                if (score > bestScore) {
                    bestScore = score;
                    best = item;
                }
            });

            if (!best) return null;

            return {
                id: best.id,
                method: best.media_type,
                title: best.title || best.name,
                original: best.original_title || best.original_name || '',
                date: best.release_date || best.first_air_date || '',
                poster: best.poster_path || ''
            };
        }

        function store(key, value) {
            var known = recall('films', '{}');
            var keys = Object.keys(known);

            if (keys.length >= FILMS_LIMIT) delete known[keys[0]];

            known[key] = value;
            remember('films', known);
        }

        function check(guess, done) {
            var key = [normal(guess.title), guess.kind, guess.year || ''].join('|');
            var known = recall('films', '{}')[key];

            if (known && known.id) return done(known);
            if (known && known.missed && Date.now() - known.missed < FILM_RETRY) return done(null);

            if (!network) {
                network = new Lampa.Reguest();
                network.timeout(10000);
            }

            // Подписи русские, поэтому и названия сверяем с русскими, какой бы язык ни стоял в Lampa
            var url = 'search/multi?api_key=' + Lampa.TMDB.key() + '&language=ru&query=' + encodeURIComponent(guess.title);

            network.silent(Lampa.TMDB.api(url), function (data) {
                var film = pick(data && data.results, guess);

                store(key, film || { missed: Date.now() });
                done(film);
            }, function () {
                done(null);
            });
        }

        /** Фильм, который узнан заранее: ищем по оригинальному названию, у него меньше тёзок, потом по русскому */
        function filmGuesses(film) {
            return [film.original, film.title].filter(Boolean).map(function (title) {
                return { title: title, kind: film.kind, year: film.year, weight: 5 };
            });
        }

        /** done(фильм или null, название для поиска вручную) */
        function find(clip, done) {
            var guesses = clip.film ? filmGuesses(clip.film) : guessTitles(clip.text).slice(0, 3);
            var hint = guesses.length && guesses[0].weight ? guesses[0].title : '';

            // Подпись надёжнее комментариев. Без года зрителям верим, только если фильм известный
            if (!clip.film) guesses = guesses.concat((clip.said || []).map(function (said) {
                return { title: said.title, year: said.year, weight: said.year ? 3 : 0 };
            }));

            (function next(index) {
                if (index >= guesses.length) return done(null, hint);

                check(guesses[index], function (film) {
                    if (film) done(film, film.title);
                    else next(index + 1);
                });
            })(0);
        }

        /**
         * Ролики, где фильм известен. Ответы базы запоминаются, поэтому долго бывает только в первый раз.
         * Если база молчит или почти никого не узнала, отдаёт все ролики: лента без карточек лучше пустой.
         */
        function onlyKnown(clips, done) {
            var known = {};
            var index = 0;
            var busy = 0;
            var timer = setTimeout(finish, FILMS_WAIT);

            function finish() {
                if (!timer) return;

                clearTimeout(timer);
                timer = 0;

                var rest = clips.filter(function (clip) {
                    return known[clip.id];
                });

                done(rest.length < Math.min(FILMS_ENOUGH, clips.length) ? clips : rest);
            }

            function one(clip) {
                busy++;
                find(clip, function (film) {
                    busy--;
                    if (film) known[clip.id] = true;
                    if (timer) next();
                });
            }

            function next() {
                while (busy < 8 && index < clips.length) one(clips[index++]);
                if (!busy && index >= clips.length) finish();
            }

            next();
        }

        return { find: find, onlyKnown: onlyKnown };
    })();

    // ------------------------------------------------------------------ Проигрыватель

    var sound = {
        off: false,        // выключил сам зритель
        blocked: false     // браузер не дал включить звук без касания
    };

    var hinted = false;        // подсказку показываем один раз за запуск
    var onAir = null;          // экран, который сейчас виден: Lampa уничтожает старый позже, чем запускает новый

    var slots = null;

    /**
     * Два общих тега <video> на все экраны: iPhone разрешает звук только тегам, которые уже включали касанием.
     * owner: чей плеер сейчас занял тег. Закрытый экран не должен трогать тег, который уже взял другой.
     */
    function getSlots() {
        if (!slots) {
            slots = [0, 1].map(function () {
                var tag = el('video', 'ltok__video');

                tag.setAttribute('playsinline', '');
                tag.setAttribute('webkit-playsinline', '');
                tag.setAttribute('disableremoteplayback', '');
                tag.preload = 'auto';

                // tag: что играет сейчас, <video> или плеер YouTube
                return { tag: tag, video: tag, frame: null, clip: null, broken: false, owner: null };
            });
        }

        return slots;
    }

    /** Официальный плеер YouTube. Библиотеку грузим, только когда дошло до первого такого ролика */
    var youtube = { asked: false, dead: false };

    function withYoutube(ok, fail) {
        var tries = 0;

        if (!youtube.asked && !(window.YT && window.YT.Player)) {
            var script = el('script', '', document.head);

            youtube.asked = true;
            script.onerror = function () {
                youtube.dead = true;
            };
            script.src = 'https://www.youtube.com/iframe_api';
        }

        // Lampa могла сама уже загружать эту библиотеку, поэтому её общий обработчик готовности не трогаем
        (function check() {
            if (window.YT && window.YT.Player) return ok();
            if (youtube.dead || tries++ > 100) {
                youtube.dead = youtube.asked = false;
                return fail();
            }

            setTimeout(check, 100);
        })();
    }

    /** Плеер YouTube, который для Player ведёт себя как тег <video> */
    function makeFrame() {
        var node = el('div', 'ltok__video');
        var turn = 0;           // номер открытого ролика: ответы от прошлых пропускаем
        var api = null;
        var ready = false;
        var state = -1;
        var wanted = false;
        var muted = false;
        var clock = 0;
        var denied = 0;
        var halted = 0;

        function tell(name) {
            if (node[name]) node[name]();
        }

        function applySound() {
            if (ready) api[muted ? 'mute' : 'unMute']();
        }

        function start() {
            clearTimeout(denied);
            if (!ready || !wanted) return;

            api.playVideo();
            // О запрете автозапуска старые версии плеера не сообщают, он просто молчит
            denied = setTimeout(function () {
                if (wanted && (state === -1 || state === 5)) tell('onblocked');
            }, 3500);
        }

        function property(name, get, set) {
            Object.defineProperty(node, name, { configurable: true, get: get, set: set || function () {} });
        }

        property('paused', function () {
            return state !== 1 && state !== 3;
        });
        property('ended', function () {
            return state === 0;
        });
        property('readyState', function () {
            return ready ? 4 : 0;
        });
        property('duration', function () {
            return (ready && api.getDuration()) || 0;
        });
        property('currentTime', function () {
            return (ready && api.getCurrentTime()) || 0;
        }, function (time) {
            if (ready) api.seekTo(time, true);
        });
        property('muted', function () {
            return muted;
        }, function (value) {
            muted = Boolean(value);
            applySound();
        });

        node.play = function () {
            wanted = true;
            start();
        };

        node.pause = function () {
            wanted = false;
            clearTimeout(denied);
            if (ready) api.pauseVideo();
        };

        node.open = function (id) {
            var now = ++turn;
            var place = el('div', '', node);

            withYoutube(function () {
                if (now !== turn) return;

                var options = { autoplay: 0, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0 };

                if (/^https?:/.test(location.origin || '')) options.origin = location.origin;

                api = new window.YT.Player(place, {
                    width: '100%',
                    height: '100%',
                    videoId: id,
                    playerVars: options,
                    events: {
                        onReady: function () {
                            if (now !== turn) return;

                            ready = true;
                            applySound();
                            tell('onloadedmetadata');
                            start();
                        },
                        onStateChange: function (event) {
                            if (now !== turn) return;

                            state = event.data;
                            if (state === 1) tell('onplaying');
                            if (state === 3) tell('onwaiting');
                            // При перемотке плеер на миг сообщает о паузе, настоящая длится дольше
                            clearTimeout(halted);
                            if (state === 2) halted = setTimeout(function () {
                                if (wanted && state === 2) tell('onpause');
                            }, 800);
                            if (state === 0) tell('onended');
                        },
                        onAutoplayBlocked: function () {
                            if (now !== turn || !wanted) return;

                            clearTimeout(denied);
                            tell('onblocked');
                        },
                        onError: function () {
                            if (now === turn) tell('onerror');
                        }
                    }
                });
            }, function () {
                if (now === turn) tell('onerror');
            });

            clock = setInterval(function () {
                if (state === 1) tell('ontimeupdate');
            }, 250);
        };

        node.close = function () {
            turn++;
            wanted = ready = false;
            state = -1;
            clearTimeout(denied);
            clearTimeout(halted);
            clearInterval(clock);

            if (api && api.destroy) api.destroy();

            api = null;
            node.innerHTML = '';
        };

        return node;
    }

    function unlockVideoTags() {
        getSlots().forEach(function (some) {
            if (!some.clip) some.tag.load();
        });
    }

    /**
     * Играет один ролик и заранее загружает следующий во второй тег.
     * На телевизорах второго тега нет: там часто один аппаратный декодер.
     */
    function Player(on) {
        var self = this;
        var PATIENCE = 20000;

        var single = Lampa.Platform.tv();
        var slots = getSlots();

        var clip = null;
        var box = null;
        var slot = null;        // где играет текущий ролик
        var last = null;        // где играл прошлый: его кадр ещё виден, пока экран листается
        var from = 0;
        var wanted = false;     // ролик должен играть
        var watchdog = 0;
        var waitTimer = 0;

        function wait(state) {
            clearTimeout(waitTimer);

            if (!state) return on.wait(false);

            waitTimer = setTimeout(function () {
                on.wait(true);
            }, 400);
        }

        function guard() {
            clearTimeout(watchdog);

            if (wanted) watchdog = setTimeout(broken, PATIENCE);
        }

        function seekTag(tag, time) {
            if (Math.abs(tag.currentTime - time) < 0.3) return;

            try {
                tag.currentTime = time;
            } catch (e) { /* старые движки не дают перематывать до загрузки, тогда начнём сначала */ }
        }

        function bind(some) {
            var tag = some.tag;

            tag.onloadedmetadata = function () {
                if (some === slot && from) seekTag(tag, from);
            };
            tag.onplaying = function () {
                if (some === slot) wait(false);
            };
            tag.ontimeupdate = function () {
                if (some !== slot || !tag.currentTime || !wanted) return;

                from = 0;
                tag.className = 'ltok__video ltok__video--on';
                guard();
                wait(false);
                on.time(tag.currentTime, tag.duration || 0);
            };
            tag.onwaiting = function () {
                if (some === slot && wanted) wait(true);
            };
            tag.onended = function () {
                if (some === slot) on.end();
            };
            tag.onpause = function () {
                // Не мы: звонок, наушники, система забрала звук
                if (some === slot && wanted && tag.paused && !tag.ended) {
                    self.pause();
                    on.pause();
                }
            };
            tag.onblocked = function () {
                if (some === slot && wanted) refused();
            };
            tag.onerror = function () {
                some.broken = true;
                if (some === slot) broken();
            };
        }

        function unload(some) {
            var tag = some.tag;

            tag.onloadedmetadata = tag.onplaying = tag.ontimeupdate = tag.onwaiting = null;
            tag.onended = tag.onpause = tag.onerror = tag.onblocked = null;

            if (tag.close) tag.close();
            else if (some.clip) {
                tag.pause();
                tag.removeAttribute('src');
                tag.load();              // без этого телевизор держит декодер занятым
            }

            tag.className = 'ltok__video';
            if (tag.parentNode) tag.parentNode.removeChild(tag);

            some.tag = some.video;
            some.clip = null;
            some.broken = false;
            some.owner = null;
        }

        function fill(some, nextClip, nextBox) {
            unload(some);
            some.clip = nextClip;
            some.owner = self;
            if (nextClip.youtube) some.tag = some.frame = some.frame || makeFrame();
            nextBox.appendChild(some.tag);
            bind(some);
            some.tag.muted = sound.off || sound.blocked;

            if (nextClip.youtube) return some.tag.open(nextClip.youtube);

            some.tag.src = nextClip.src;
            some.tag.load();
        }

        function slotWith(someClip) {
            return first(slots, function (some) {
                return some.owner === self && some.clip === someClip;
            });
        }

        function run() {
            var current = slot;
            var tag = slot.tag;

            tag.muted = sound.off || sound.blocked;

            var attempt = tag.play();

            if (attempt && attempt['catch']) {
                attempt['catch'](function (error) {
                    if (current !== slot || !wanted || !error || error.name !== 'NotAllowedError') return;

                    refused();
                });
            }
        }

        /** Без касания звук запрещён: играем молча, а если нельзя и так, ждём зрителя */
        function refused() {
            if (slot.tag.muted) {
                self.pause();
                on.pause();
            } else {
                sound.blocked = true;
                on.sound();
                run();
            }
        }

        function broken() {
            self.halt();
            on.fail();
        }

        /** Включает ролик в контейнере box. Если он уже загружен заранее, начинает сразу */
        this.open = function (nextClip, nextBox, time) {
            this.halt();

            var ready = slotWith(nextClip);

            clip = nextClip;
            box = nextBox;
            from = time || 0;
            wanted = true;

            if (!clip.src || (ready && ready.broken)) return broken();

            if (ready) {
                slot = ready;
                seekTag(slot.tag, from);
            } else {
                slot = single || slots[0] !== last ? slots[0] : slots[1];
                fill(slot, clip, box);
            }

            guard();
            wait(true);
            run();
        };

        /** Загружает следующий ролик заранее */
        this.prepare = function (nextClip, nextBox) {
            if (single || !slot || !nextClip.src || slotWith(nextClip)) return;

            fill(slot === slots[0] ? slots[1] : slots[0], nextClip, nextBox);
        };

        this.isReady = function (someClip) {
            var ready = slotWith(someClip);

            return Boolean(ready && !ready.broken && ready.tag.readyState > 2);
        };

        this.play = function () {
            if (!slot) return;

            wanted = true;
            guard();
            run();
        };

        this.pause = function () {
            wanted = false;
            clearTimeout(watchdog);
            wait(false);
            if (slot) slot.tag.pause();
        };

        this.seek = function (time) {
            if (!slot) return;

            time = Math.max(0, Math.min(time, (this.length() || 1e9) - 0.5));
            seekTag(slot.tag, time);
            on.time(time, this.length());
        };

        this.replay = function () {
            this.seek(0);
            this.play();
        };

        this.time = function () {
            return slot ? slot.tag.currentTime || from : from;
        };

        this.length = function () {
            return slot ? slot.tag.duration || 0 : 0;
        };

        this.applySound = function () {
            var muted = sound.off || sound.blocked;

            slots.forEach(function (some) {
                some.tag.muted = muted;
            });
        };

        /** Останавливает ролик, но оставляет на экране последний кадр */
        this.halt = function () {
            this.pause();
            last = slot || last;
            slot = null;
        };

        /** Убирает видео из контейнера, который понадобился другому ролику */
        this.clear = function (someBox) {
            slots.forEach(function (some) {
                if (some !== slot && some.tag.parentNode === someBox) unload(some);
            });
        };

        this.release = function () {
            this.halt();
            slots.forEach(function (some) {
                if (some.owner === self) unload(some);
            });
            last = null;
            clip = null;
        };
    }

    // ------------------------------------------------------------------ Экран с роликами

    /**
     * Полноэкранная лента. Три слайда ходят по кругу: прошлый ролик, текущий и следующий.
     * options: clips, more() отдаёт добавку к ленте, mode, title, close(), reload(), reorder(), changed(clip), openMode(params)
     */
    function Stage(options) {
        var self = this;
        var queue = options.clips;
        var page = 0;

        var width = 0;
        var height = 0;
        var side = true;           // по бокам от ролика есть место для подписи и кнопок
        var touch = Lampa.Utils.isTouchDevice();
        var remote = Lampa.Platform.tv();
        var still = false;         // без анимаций: так просит система или настройка Lampa

        var visible = false;
        var paused = false;
        var holds = {};            // почему ролик придержан: свёрнуто приложение, открыт поиск или QR-код
        var waiting = false;       // ролик пора включить, но он придержан
        var resumeAt = 0;
        var zone = false;          // пульт на кнопках справа
        var focused = 0;
        var note = null;           // сообщение: run() по кнопке, local, если оно только про этот ролик и листать можно
        var failures = 0;
        var way = 1;               // куда листали в последний раз
        var prepared = false;
        var watched = false;
        var lit = 0;
        var awakeAt = 0;
        var steppedAt = 0;
        var timers = {};

        var root = el('div', 'ltok' + (remote ? '' : ' ltok--pointer'));
        var lights = [el('canvas', 'ltok__light', root), el('canvas', 'ltok__light', root)];
        var track = el('div', 'ltok__track', root);
        var slides = [makeSlide(), makeSlide(), makeSlide()];
        var mark = el('div', 'ltok__mark', root);
        var bar = el('div', 'ltok__bar', root);
        var backButton = button('ltok__round', ICONS.back, t('back'), leave, bar);
        var heading = el('div', 'ltok__heading', bar);
        var soundButton = button('ltok__round ltok__sound', ICONS.sound, '', toggleSound, bar);
        var hint = null;
        var noteBox = null;

        var player = new Player({
            time: onTime,
            wait: function (state) {
                root.classList.toggle('ltok--wait', state && !paused);
            },
            end: onEnd,
            fail: onFail,
            pause: function () {
                setPaused(true);
            },
            sound: paintSound
        });

        mark.innerHTML = ICONS.play;
        heading.textContent = options.title || '';

        // ---------------------------------------------------------- Слайды

        function button(className, icon, label, run, parent) {
            var node = el('div', className, parent);

            node.setAttribute('role', 'button');
            el('div', 'ltok__icon', node).innerHTML = icon;
            if (label) el('div', 'ltok__label', node).textContent = label;

            node.addEventListener('click', function (event) {
                event.stopPropagation();
                if (!swallowClick()) run();
            });

            return node;
        }

        function makeSlide() {
            var node = el('div', 'ltok__slide', track);
            var box = el('div', 'ltok__box', node);
            var slide = { node: node, box: box, page: -1, clip: null, film: null, query: '' };

            slide.cover = el('img', 'ltok__cover', box);
            slide.line = el('div', 'ltok__line', box);
            slide.fill = el('i', '', slide.line);

            slide.cover.onload = function () {
                slide.cover.classList.add('ltok__cover--on');
                if (slide.page === page) shine(slide);
            };

            el('div', 'ltok__shade', node);

            slide.info = el('div', 'ltok__info', node);
            slide.author = el('div', 'ltok__author', slide.info);
            slide.avatar = el('img', 'ltok__avatar', slide.author);
            slide.name = el('div', 'ltok__name', slide.author);
            slide.text = el('div', 'ltok__text', slide.info);

            slide.avatar.onerror = function () {
                slide.avatar.style.display = 'none';
            };
            slide.text.addEventListener('click', function (event) {
                if (side || swallowClick()) return;

                event.stopPropagation();
                slide.text.classList.toggle('ltok__text--full');
            });

            slide.tools = el('div', 'ltok__tools', node);
            slide.card = button('ltok__film', ICONS.search, t('find'), openFilm, slide.tools);
            slide.poster = el('img', 'ltok__poster');
            slide.poster.onerror = function () {
                slide.poster.style.visibility = 'hidden';
            };
            slide.save = button('ltok__tool ltok__save', ICONS.heart, t('save'), saveClip, slide.tools);
            slide.more = button('ltok__tool', ICONS.more, t('more'), openMenu, slide.tools);

            return slide;
        }

        function slideAt(number) {
            return first(slides, function (slide) {
                return slide.page === number;
            });
        }

        function current() {
            return slideAt(page);
        }

        function fillSlide(slide, number) {
            var clip = queue[number];
            var text = caption(clip.text);

            player.clear(slide.box);
            slide.page = number;
            slide.clip = clip;

            slide.cover.className = 'ltok__cover';
            slide.cover.removeAttribute('src');
            if (clip.cover) slide.cover.src = clip.cover;

            slide.name.textContent = clip.name;
            slide.avatar.style.display = clip.avatar ? '' : 'none';
            if (clip.avatar) slide.avatar.src = clip.avatar;

            slide.text.textContent = text;
            slide.text.className = 'ltok__text';
            slide.text.style.display = text ? '' : 'none';

            setTransition(slide.fill, 'none');
            setTransform(slide.fill, 'scaleX(0)');

            paintSaved(slide);
            paintFilm(slide, null, '');
            fitSlide(slide);

            Films.find(clip, function (film, query) {
                if (slide.clip === clip) paintFilm(slide, film, query);
            });
        }

        function paintSaved(slide) {
            var saved = isSaved(slide.clip);

            slide.save.classList.toggle('ltok__save--on', saved);
            slide.save.lastChild.textContent = t(saved ? 'saved' : 'save');
        }

        /** Фильм узнали: постер и название. Не узнали: кнопка поиска */
        function paintFilm(slide, film, query) {
            var icon = slide.card.firstChild;
            var label = slide.card.lastChild;

            slide.film = film;
            slide.query = query || '';
            slide.card.classList.toggle('ltok__film--known', Boolean(film));

            icon.innerHTML = '';
            label.innerHTML = '';

            if (!film) {
                icon.innerHTML = ICONS.search;
                label.textContent = t('find');
                return;
            }

            slide.poster.style.visibility = film.poster ? '' : 'hidden';
            if (film.poster) slide.poster.src = Lampa.TMDB.image('t/p/w200/' + film.poster.replace(/^\//, ''));
            icon.appendChild(slide.poster);

            el('div', 'ltok__title', label).textContent = film.title;
            el('div', 'ltok__kind', label).textContent = [t(film.method === 'tv' ? 'series' : 'movie'), film.date.slice(0, 4)].filter(Boolean).join(', ');
        }

        /** Свет от ролика на «стенах»: крошечная копия обложки растянута на весь экран */
        function shine(slide) {
            var image = slide.cover;
            var next = lights[1 - lit];

            if (!image.naturalWidth) return;

            var stripe = Math.min(image.naturalHeight, image.naturalWidth * height / width);

            next.width = 48;
            next.height = Math.max(12, Math.round(48 * height / width));

            try {
                var context = next.getContext('2d');

                context.drawImage(image, 0, (image.naturalHeight - stripe) / 2, image.naturalWidth, stripe, 0, 0, next.width, next.height);
                // Размытие без CSS-фильтра, он на телевизоре дорогой: холст 48 точек несколько раз накладываем сам на себя со сдвигом
                context.globalAlpha = 0.5;

                for (var shift = 8; shift >= 1; shift /= 2) {
                    context.drawImage(next, shift, 0);
                    context.drawImage(next, -shift, 0);
                    context.drawImage(next, 0, shift);
                    context.drawImage(next, 0, -shift);
                }
            } catch (e) {
                return;
            }

            lights[lit].classList.remove('ltok__light--on');
            next.classList.add('ltok__light--on');
            lit = 1 - lit;
        }

        // ---------------------------------------------------------- Размеры

        function measure() {
            width = root.clientWidth;
            height = root.clientHeight;

            if (!width || !height) return;

            root.style.fontSize = '';

            var base = parseFloat(window.getComputedStyle(root).fontSize) || 16;
            var stage = Math.min(width, height * 0.75);

            var space = (width - stage) / 2;

            // Сбоку должны поместиться постер и название, иначе всё ложится поверх ролика
            side = space >= base * 20;

            var em = side ? Math.max(base, Math.min(height / 47, space / 20)) : Math.max(base, Math.min(16, width / 34));
            var gap = em * 2;
            var column = Math.min(space - gap - em * 2.5, em * 22);

            root.style.fontSize = em + 'px';
            root.classList.toggle('ltok--side', side);
            root.classList.toggle('ltok--over', !side);

            slides.forEach(function (slide) {
                slide.info.style.left = side ? space - gap - column + 'px' : '';
                slide.info.style.width = side ? column + 'px' : '';
                slide.tools.style.left = side ? (width + stage) / 2 + gap + 'px' : '';
                slide.tools.style.width = side ? column + 'px' : '';

                // На телефоне карточка фильма стоит над подписью, на телевизоре над кнопками
                if (side) slide.tools.insertBefore(slide.card, slide.save);
                else slide.info.insertBefore(slide.card, slide.author);

                // Полоса прогресса: под роликом, а на телефоне по нижнему краю экрана, чтобы не перечёркивала подпись
                (side ? slide.box : slide.node).appendChild(slide.line);

                if (slide.clip) fitSlide(slide);
            });
        }

        function fitSlide(slide) {
            var ratio = slide.clip.width / slide.clip.height;
            var boxWidth = Math.min(side ? height * 0.75 : width, height * ratio);
            var boxHeight = boxWidth / ratio;
            var top = (height - boxHeight) / 2;

            // На телефоне высокий ролик поднимаем: подпись ложится под него, а не на кадр
            if (!side) top = Math.max(0, Math.min(top, height - boxHeight - parseFloat(root.style.fontSize) * 14));

            slide.box.style.width = Math.round(boxWidth) + 'px';
            slide.box.style.height = Math.round(boxHeight) + 'px';
            slide.box.style.left = Math.round((width - boxWidth) / 2) + 'px';
            slide.box.style.top = Math.round(top) + 'px';
        }

        function placeSlides(offset, ms, curve) {
            slides.forEach(function (slide) {
                var y = slide.page < 0 ? height * 2 : (slide.page - page) * height + (offset || 0);

                setTransition(slide.node, ms ? 'all ' + ms + 'ms ' + curve : 'none');
                setTransform(slide.node, 'translate3d(0,' + Math.round(y) + 'px,0)');
            });
        }

        /**
         * Раздаёт слайдам прошлый, текущий и следующий ролик.
         * position: что сейчас видно на экране. Слайд, который ещё виден, не трогаем до конца движения.
         */
        function dealSlides(position) {
            if (page + 2 >= queue.length && options.more) queue = queue.concat(options.more());

            [page, page + 1, page - 1].forEach(function (number) {
                if (number < 0 || number >= queue.length || slideAt(number)) return;

                var free = first(slides, function (slide) {
                    return slide.page < 0 || (Math.abs(slide.page - page) > 1 && Math.abs(slide.page - position) >= 1);
                });

                if (!free) return;

                setTransition(free.node, 'none');
                fillSlide(free, number);
                setTransform(free.node, 'translate3d(0,' + (number > position ? height : -height) + 'px,0)');
            });

            // Обложки на два шага вперёд: при быстром листании экран не бывает пустым
            [page + 2, page + 3].forEach(function (number) {
                if (queue[number] && queue[number].cover) new Image().src = queue[number].cover;
            });
        }

        // ---------------------------------------------------------- Движение

        /** Заканчивает начатое листание сразу */
        function settle() {
            if (!timers.settle) return;

            clearTimeout(timers.settle);
            timers.settle = 0;
            if (!note) hideNote();
            placeSlides(0);
            dealSlides(page);
        }

        function glide(ms, curve) {
            clearTimeout(timers.settle);
            // Положение до движения должно примениться, иначе браузер покажет сразу конечное
            void root.offsetHeight;
            placeSlides(0, ms, curve);
            timers.settle = setTimeout(settle, ms + 40);
        }

        /** Кривая, которая начинается с той же скорости, с какой отпустили палец */
        function throwCurve(speed, distance, ms) {
            var slope = distance ? Math.max(0, speed * ms / distance) : 0;
            var x = 0.25;
            var y = slope * x;

            if (y > 1) {
                x = 1 / slope;
                y = 1;
            }

            return 'cubic-bezier(' + x.toFixed(3) + ',' + y.toFixed(3) + ',.3,1)';
        }

        function canStep(direction) {
            return page + direction >= 0 && page + direction < queue.length;
        }

        /** Меняет текущий ролик. Само движение запускает тот, кто вызвал */
        function turn(direction, position, delay) {
            player.halt();
            leaveZone();
            hideHint();
            note = null;           // само сообщение уедет вместе со своим роликом
            setPaused(false);

            way = direction;
            page += direction;
            prepared = false;
            watched = false;
            resumeAt = 0;
            root.classList.remove('ltok--wait');

            dealSlides(position);

            var slide = current();

            shine(slide);
            options.changed(slide.clip);
            openClip(player.isReady(slide.clip) ? 0 : delay);
        }

        /** Листание кнопкой, колесом или после конца ролика */
        function step(direction) {
            if (stuck() || !visible || !canStep(direction)) return;

            var now = Date.now();
            // Кнопку держат или жмут подряд: листаем без анимации, иначе она не успевает за пальцем
            var instant = still || now - steppedAt < 350;
            var ms = 300;

            steppedAt = now;
            settle();
            turn(direction, page, instant ? 160 : remote ? ms + 40 : 140);

            if (instant) {
                hideNote();
                placeSlides(0);
            } else glide(ms, 'cubic-bezier(.25,.6,.3,1)');
        }

        function openClip(delay) {
            clearTimeout(timers.open);

            timers.open = setTimeout(function () {
                var slide = current();

                if (!visible || note || !slide) return;

                waiting = held();
                if (!waiting) player.open(slide.clip, slide.box, resumeAt);
            }, delay);
        }

        // ---------------------------------------------------------- События ролика

        function onTime(time, length) {
            var slide = current();

            if (!slide) return;

            if (length) {
                setTransition(slide.fill, time < 0.5 ? 'none' : 'all .25s linear');
                setTransform(slide.fill, 'scaleX(' + Math.min(1, time / length).toFixed(4) + ')');
            }

            failures = 0;

            if (time > 3 && !watched) {
                watched = true;
                markSeen(slide.clip);
            }

            if (time > 0.7 && !prepared && !timers.settle) {
                prepared = true;

                var next = slideAt(page + 1);

                if (next) player.prepare(next.clip, next.box);
            }

            // Ролик идёт, а кнопок никто не жмёт: без этого Lampa включит заставку
            if (Date.now() - awakeAt > 20000) {
                awakeAt = Date.now();
                if (Lampa.Screensaver && Lampa.Screensaver.resetTimer) Lampa.Screensaver.resetTimer();
            }
        }

        function onEnd() {
            // Зритель выбирает кнопку или открыл меню: ролик не должен смениться под рукой
            var busy = zone || Lampa.Controller.enabled().name !== 'content';

            if (busy || !canStep(1) || Lampa.Storage.field(ID + '_after') === 'repeat') player.replay();
            else step(1);
        }

        function onFail() {
            // Ссылки TikTok живут двое суток, поэтому в сохранённых мёртвый ролик обычное дело: его можно открыть в TikTok
            if (options.mode === 'saved') {
                return showNote(t('dead_title'), t('dead_text'), originalLabel(current().clip), function () {
                    openOriginal(current().clip);
                }, true);
            }

            failures++;
            if (!canStep(way)) way = -way;

            if (failures < 3 && canStep(way)) step(way);
            else showNote(t('tiktok_title'), t('tiktok_text'), t('retry'), options.reload);
        }

        // ---------------------------------------------------------- Действия

        function setPaused(state) {
            paused = state;
            root.classList.toggle('ltok--paused', state);
        }

        function pause() {
            if (note || paused) return;

            setPaused(true);
            player.pause();
        }

        function play() {
            if (note || !paused) return;

            setPaused(false);
            if (!held()) player.play();
        }

        function toggle() {
            hideHint();

            if (note) return note.run();

            // Браузер заглушил ролик: первое нажатие возвращает звук, а не ставит паузу
            var silenced = sound.blocked;

            if (silenced) toggleSound();
            if (paused) play();
            else if (!silenced) pause();
        }

        function toggleSound() {
            if (sound.blocked) sound.blocked = false;
            else {
                sound.off = !sound.off;
                remember('muted', sound.off);
            }

            player.applySound();
            if (!paused && !held()) player.play();
            paintSound();
        }

        function paintSound() {
            var muted = sound.off || sound.blocked;

            soundButton.firstChild.innerHTML = muted ? ICONS.silent : ICONS.sound;
            root.classList.toggle('ltok--muted', muted);
        }

        function seekBy(seconds) {
            if (!note) player.seek(player.time() + seconds);
        }

        function saveClip() {
            var clip = current().clip;

            toggleSaved(clip);
            slides.forEach(function (slide) {
                if (slide.clip === clip) paintSaved(slide);
            });
        }

        function backToStage() {
            Lampa.Controller.toggle('content');
        }

        function openFilm() {
            var slide = current();
            var film = slide.film;

            if (film) {
                var tv = film.method === 'tv';
                var card = { id: film.id, source: 'tmdb', poster_path: film.poster };

                card[tv ? 'name' : 'title'] = film.title;
                card[tv ? 'original_name' : 'original_title'] = film.original;
                card[tv ? 'first_air_date' : 'release_date'] = film.date;

                return Lampa.Activity.push({
                    url: '',
                    title: film.title,
                    component: 'full',
                    id: film.id,
                    method: film.method,
                    card: card,
                    source: 'tmdb'
                });
            }

            clearTimeout(timers.wake);
            suspend('search');
            Lampa.Search.open({
                input: slide.query,
                onBack: function () {
                    backToStage();
                    // Если в поиске выбрали фильм, следом откроется его страница и вызовет hide()
                    timers.wake = setTimeout(function () {
                        wake('search');
                    }, 300);
                }
            });
        }

        function openMenu() {
            var clip = current().clip;
            var items = [];

            hideHint();

            if (!options.mode) items.push({ title: t('set_order'), subtitle: t('order_' + Lampa.Storage.field(ID + '_order')), run: chooseOrder });

            if (options.mode !== 'saved') items.push({ title: t('saved_list'), run: function () {
                options.openMode({ mode: 'saved', title: t('saved_list') });
            } });

            if (options.mode !== 'author') items.push({ title: t('only_author'), subtitle: safe(clip.name), run: function () {
                options.openMode({ mode: 'author', author: clip.author, title: clip.name });
            } });

            if (!options.mode) items.push({ title: t('hide_author'), subtitle: safe(clip.name), run: function () {
                hideAuthor(clip.author);
            } });

            items.push({ title: t(sound.off || sound.blocked ? 'sound_on' : 'sound_off'), run: toggleSound });
            items.push({ title: originalLabel(clip), run: function () {
                openOriginal(clip);
            } });
            items.push({
                title: t('repeat'),
                checkbox: true,
                checked: Lampa.Storage.field(ID + '_after') === 'repeat',
                onCheck: function (item) {
                    remember('after', item.checked ? 'repeat' : 'next');
                }
            });

            Lampa.Select.show({
                title: NAME,
                items: items,
                onSelect: function (item) {
                    backToStage();
                    item.run();
                },
                onBack: backToStage
            });
        }

        function chooseOrder() {
            var now = Lampa.Storage.field(ID + '_order');

            Lampa.Select.show({
                title: t('set_order'),
                items: ORDERS.map(function (order) {
                    return { title: t('order_' + order), order: order, selected: order === now };
                }),
                onSelect: function (item) {
                    backToStage();
                    if (item.order === now) return;

                    remember('order', item.order);
                    options.reorder();
                },
                onBack: backToStage
            });
        }

        function hideAuthor(author) {
            remember('hidden', recallList('hidden').concat(author));
            Lampa.Noty.show(t('author_hidden'));

            queue = queue.slice(0, page + 1).concat(queue.slice(page + 1).filter(function (clip) {
                return clip.author !== author;
            }));

            slides.forEach(function (slide) {
                if (slide.page > page) {
                    player.clear(slide.box);
                    slide.page = -1;
                }
            });
            dealSlides(page);

            if (canStep(1)) step(1);
            else showEmpty();
        }

        function originalLabel(clip) {
            return t(clip.youtube ? 'original_youtube' : 'original');
        }

        function openOriginal(clip) {
            var url = clip.youtube ? 'https://www.youtube.com/shorts/' + clip.youtube : 'https://www.tiktok.com/@' + encodeURIComponent(clip.author) + '/video/' + clip.id;

            if (!remote) {
                pause();
                if (Lampa.Platform.is('android') && Lampa.Android && Lampa.Android.openBrowser) Lampa.Android.openBrowser(url);
                else window.open(url, '_blank');
                return;
            }

            // С телевизора по ссылке не перейти, поэтому QR-код для телефона
            var body = el('div', 'ltok-code');

            suspend('code');
            Lampa.Utils.qrcode(url, el('div', 'ltok-code__image', body));
            el('div', 'ltok-code__text', body).textContent = t('scan');

            Lampa.Modal.open({
                title: originalLabel(clip),
                html: window.$(body),
                size: 'small',
                onBack: function () {
                    Lampa.Modal.close();
                    backToStage();
                    wake('code');
                }
            });
        }

        function leave() {
            options.close();
        }

        // ---------------------------------------------------------- Сообщения и подсказка

        function showNote(title, text, label, run, local) {
            hideNote();
            player.halt();
            if (!local) root.classList.add('ltok--note');

            noteBox = el('div', 'ltok__note', local ? current().node : root);
            el('div', 'ltok__note-title', noteBox).textContent = title;
            el('div', 'ltok__note-text', noteBox).textContent = text;
            button('ltok__note-button', '', label, run, noteBox);
            note = { run: run, local: local };
        }

        /** Сообщение занимает весь экран, листать нечего */
        function stuck() {
            return Boolean(note && !note.local);
        }

        function hideNote() {
            if (noteBox) noteBox.parentNode.removeChild(noteBox);

            noteBox = null;
            note = null;
            root.classList.remove('ltok--note');
        }

        function showEmpty() {
            if (options.mode === 'saved') showNote(t('empty_saved_title'), t('empty_saved_text'), t('back'), leave);
            else showNote(t('empty_title'), t('empty_text'), t('back'), leave);
        }

        function showHint() {
            var shown = parseInt(recall('hint', 0), 10) || 0;

            if (touch || hinted || shown >= 3) return;

            hinted = true;
            remember('hint', shown + 1);
            hint = el('div', 'ltok__hint', root);

            [['↑ ↓', 'hint_step'], [remote ? 'OK' : 'Enter', 'hint_pause'], ['←', 'hint_rewind'], ['→', 'hint_tools']].forEach(function (pair) {
                var row = el('div', 'ltok__hint-row', hint);

                el('span', 'ltok__key', row).textContent = pair[0];
                el('span', '', row).textContent = t(pair[1]);
            });

            timers.hint = setTimeout(hideHint, 9000);
        }

        function hideHint() {
            clearTimeout(timers.hint);
            if (hint) root.removeChild(hint);
            hint = null;
        }

        // ---------------------------------------------------------- Пульт

        function tools() {
            var slide = current();

            return slide ? [slide.card, slide.save, slide.more] : [];
        }

        function paintFocus() {
            slides.forEach(function (slide) {
                [slide.card, slide.save, slide.more].forEach(function (node) {
                    node.classList.remove('focus');
                });
            });

            root.classList.toggle('ltok--zone', zone);
            if (zone && tools()[focused]) tools()[focused].classList.add('focus');
        }

        function enterZone() {
            if (stuck() || zone) return;

            hideHint();
            zone = true;
            focused = 0;
            paintFocus();
        }

        function leaveZone() {
            if (!zone) return;

            zone = false;
            paintFocus();
        }

        function moveFocus(direction) {
            focused = Math.max(0, Math.min(tools().length - 1, focused + direction));
            paintFocus();
        }

        function vertical(direction) {
            if (zone) moveFocus(direction);
            else step(direction);
        }

        function takeRemote() {
            Lampa.Controller.add('content', {
                link: self,
                update: function () {},
                toggle: function () {
                    Lampa.Controller.clear();
                    reveal();
                    paintFocus();
                },
                gone: function (name) {
                    // Меню и настройки Lampa лежат под нашим экраном
                    if (name === 'settings' || name === 'menu' || name === 'head') conceal();
                },
                up: function () { vertical(-1); },
                down: function () { vertical(1); },
                toup: function () { step(-1); },
                todown: function () { step(1); },
                right: enterZone,
                left: function () {
                    if (zone) leaveZone();
                    else seekBy(-5);
                },
                enter: function () {
                    if (!zone) return toggle();

                    [openFilm, saveClip, openMenu][focused]();
                },
                long: function () {
                    if (!stuck()) openMenu();
                },
                back: function () {
                    if (zone) leaveZone();
                    else leave();
                },
                playpause: toggle,
                play: play,
                pause: pause,
                stop: pause,
                rewindBack: function () { seekBy(-10); },
                rewindForward: function () { seekBy(10); }
            });
        }

        // ---------------------------------------------------------- Палец, мышь, колесо

        var finger = null;
        var swallowUntil = 0;

        /** После свайпа и долгого нажатия браузер присылает лишний click */
        function swallowClick() {
            return Date.now() < swallowUntil;
        }

        function rubber(distance) {
            return distance / (1 + Math.abs(distance) / (height * 0.35)) * 0.6;
        }

        function touchStart(event) {
            if (finger || stuck() || event.touches.length > 1) return;

            var point = event.changedTouches[0];
            var offset = 0;

            // Поймали ленту на лету: останавливаем её ровно там, где она сейчас на экране
            if (timers.settle) {
                offset = current().node.getBoundingClientRect().top - root.getBoundingClientRect().top;
                clearTimeout(timers.settle);
                timers.settle = 0;
                placeSlides(offset);
            }

            finger = {
                id: point.identifier,
                x: point.clientX,
                y: point.clientY,
                base: offset,
                offset: offset,
                caught: Boolean(offset),
                axis: '',
                trail: [{ time: Date.now(), y: point.clientY }]
            };

            clearTimeout(timers.press);
            timers.press = setTimeout(function () {
                if (!finger || finger.axis || finger.caught) return;

                finger = null;
                swallowUntil = Date.now() + 700;
                openMenu();
            }, 600);
        }

        function findFinger(event) {
            return finger && first(Array.prototype.slice.call(event.changedTouches), function (point) {
                return point.identifier === finger.id;
            });
        }

        function touchMove(event) {
            var point = findFinger(event);

            if (!point) return;

            if (!finger.axis) {
                var dx = Math.abs(point.clientX - finger.x);
                var dy = Math.abs(point.clientY - finger.y);

                if (Math.max(dx, dy) < 8) return;

                clearTimeout(timers.press);
                finger.axis = dy > dx ? 'y' : 'x';
                finger.y = point.clientY;      // отсчёт с этого места, чтобы лента не прыгнула на 8 пикселей
            }

            if (event.cancelable) event.preventDefault();
            if (finger.axis !== 'y') return;

            var offset = finger.base + point.clientY - finger.y;

            finger.offset = (offset > 0 && !canStep(-1)) || (offset < 0 && !canStep(1)) ? rubber(offset) : offset;
            finger.trail.push({ time: Date.now(), y: point.clientY });
            if (finger.trail.length > 12) finger.trail.shift();

            placeSlides(finger.offset);
        }

        function touchEnd(event) {
            if (!findFinger(event)) return;

            var swipe = finger;
            var now = Date.now();

            finger = null;
            clearTimeout(timers.press);

            if (!swipe.axis && !swipe.caught) return;      // обычное касание, его обработает click

            swallowUntil = now + 400;

            var recent = swipe.trail.filter(function (mark) {
                return now - mark.time < 100;
            });
            var start = recent[0];
            var end = recent[recent.length - 1];
            var speed = recent.length > 1 && end.time > start.time ? (end.y - start.y) / (end.time - start.time) : 0;
            var direction = 0;

            // Быстрый взмах или протянули почти половину экрана
            if (swipe.axis === 'y') {
                if (speed < -0.35 || (swipe.offset < -height * 0.4 && speed < 0.1)) direction = 1;
                else if (speed > 0.35 || (swipe.offset > height * 0.4 && speed > -0.1)) direction = -1;
            }

            if (!canStep(direction)) direction = 0;

            var target = -direction * height;
            var distance = Math.abs(target - swipe.offset);
            var towards = (target - swipe.offset) * speed > 0 ? Math.abs(speed) : 0;
            var ms = still ? 120 : Math.round(Math.max(200, Math.min(direction ? 420 : 280, 1.8 * distance / Math.max(towards, height / 400))));

            if (direction) {
                var position = page - swipe.offset / height;

                turn(direction, position, 140);
                // Слайды стоят там же, где были под пальцем, только отсчёт теперь от нового ролика
                placeSlides(swipe.offset + direction * height);
            }

            glide(ms, throwCurve(towards, distance, ms));
        }

        var wheelAt = 0;
        var wheelLock = 0;

        function wheel(event) {
            var now = Date.now();
            var quiet = now - wheelAt > 140;

            event.preventDefault();
            wheelAt = now;

            // У тачпада после жеста ещё секунду идёт инерция, она не должна листать дальше
            if (Math.abs(event.deltaY) < 4 || (now < wheelLock && !quiet)) return;

            wheelLock = now + 900;
            step(event.deltaY > 0 ? 1 : -1);
        }

        function click() {
            if (!swallowClick() && !note) toggle();
        }

        function contextMenu(event) {
            event.preventDefault();
            if (!stuck() && !touch) openMenu();
        }

        // ---------------------------------------------------------- Показ и скрытие

        function held() {
            return Object.keys(holds).length > 0;
        }

        function suspend(reason) {
            holds[reason] = true;
            if (!paused) player.pause();
        }

        function wake(reason) {
            if (!holds[reason]) return;

            delete holds[reason];
            if (!visible || note || paused || held()) return;

            if (waiting) openClip(0);
            else player.play();
        }

        function visibility() {
            if (document.hidden) suspend('hidden');
            else wake('hidden');
        }

        function fit() {
            settle();
            measure();
            placeSlides(0);
        }

        function resize() {
            if (!visible) return;

            fit();
            // Lampa меняет размер своего шрифта чуть позже, чем меняется окно
            clearTimeout(timers.resize);
            timers.resize = setTimeout(fit, 300);
        }

        function reveal() {
            if (visible) return;
            if (onAir) onAir.hide();

            onAir = self;
            visible = true;
            document.body.classList.add('ltok-open');
            root.style.display = 'block';
            still = document.body.classList.contains('no--animation') || Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            root.classList.toggle('ltok--still', still);
            measure();
            paintSound();

            if (stuck()) return;
            if (!queue.length) return showEmpty();

            dealSlides(page);
            placeSlides(0);
            shine(current());
            options.changed(current().clip);
            showHint();

            if (!paused) openClip(0);
        }

        function conceal() {
            if (!visible) return;

            settle();
            hideHint();
            if (!stuck()) hideNote();
            Object.keys(timers).forEach(function (name) {
                clearTimeout(timers[name]);
                timers[name] = 0;
            });

            resumeAt = player.time();
            player.release();
            prepared = false;
            holds = {};
            waiting = false;
            finger = null;
            setPaused(false);
            zone = false;
            paintFocus();

            onAir = null;
            visible = false;
            root.style.display = 'none';
            document.body.classList.remove('ltok-open');
        }

        this.show = function () {
            if (!root.parentNode) document.body.appendChild(root);

            takeRemote();
            Lampa.Controller.toggle('content');
        };

        this.hide = conceal;

        this.fail = function (title, text, label, run) {
            showNote(title, text, label, run);
        };

        this.destroy = function () {
            conceal();
            document.removeEventListener('visibilitychange', visibility);
            window.removeEventListener('resize', resize);
            if (root.parentNode) root.parentNode.removeChild(root);
        };

        root.style.display = 'none';
        root.addEventListener('touchstart', touchStart, { passive: true });
        root.addEventListener('touchmove', touchMove, { passive: false });
        root.addEventListener('touchend', touchEnd);
        root.addEventListener('touchcancel', touchEnd);
        root.addEventListener('wheel', wheel, { passive: false });
        root.addEventListener('click', click);
        root.addEventListener('contextmenu', contextMenu);
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('resize', resize);
    }

    // ------------------------------------------------------------------ Раздел Lampa

    /** object.mode: пусто, saved или author. object.clip: с какого ролика продолжить */
    function Feed(object) {
        var self = this;
        var holder = el('div', 'ltok-holder');
        var stage = null;
        var destroyed = false;

        function choose(feed) {
            var clips = feed ? feed.clips : [];
            var hidden = recallList('hidden');
            var source = Lampa.Storage.field(ID + '_source');

            if (object.mode === 'saved') {
                // Ссылки в сохранённых стареют: если ролик есть в свежей ленте, берём его оттуда
                return recallList('saved').map(function (saved) {
                    return first(clips, function (clip) {
                        return clip.id === saved.id;
                    }) || saved;
                });
            }

            if (object.mode === 'author') {
                return clips.filter(function (clip) {
                    return clip.author === object.author;
                });
            }

            return mix(clips.filter(function (clip) {
                return hidden.indexOf(clip.author) < 0 && (source === 'all' || (source === 'youtube') === Boolean(clip.youtube));
            }));
        }

        function build(feed) {
            var clips = choose(feed);
            var start = object.clip && first(clips, function (clip) {
                return clip.id === object.clip;
            });

            if (start && !object.mode) {
                clips = [start].concat(clips.filter(function (clip) {
                    return clip !== start;
                }));
            }

            stage = new Stage({
                clips: clips,
                mode: object.mode || '',
                title: object.mode ? object.title : '',
                more: object.mode || !clips.length ? null : function () {
                    return choose(feed);
                },
                changed: function (clip) {
                    object.clip = clip.id;
                },
                reload: reload,
                reorder: function () {
                    object.clip = '';
                    restart();
                },
                openMode: function (params) {
                    params.component = ID;
                    params.url = '';
                    params.page = 1;
                    Lampa.Activity.push(params);
                },
                close: function () {
                    stage.hide();

                    if (Lampa.Activity.all && Lampa.Activity.all().length < 2) {
                        // Lampa открылась сразу на этом разделе, возвращаться некуда
                        Lampa.Activity.replace({ component: 'main', url: '', title: Lampa.Lang.translate('title_main'), source: Lampa.Storage.field('source'), mode: '', clip: '', page: 1 });
                    } else Lampa.Activity.backward();
                }
            });
        }

        /** Без настройки «Все ролики» оставляем те, у которых есть карточка фильма. Сохранённое не трогаем */
        function sift(feed, done) {
            if (object.mode === 'saved' || Lampa.Storage.field(ID + '_show') === 'all') return done(feed);

            Films.onlyKnown(feed.clips, function (clips) {
                done({ clips: clips });
            });
        }

        function reload() {
            Catalog.forget();
            restart();
        }

        function restart() {
            stage.destroy();
            stage = null;
            request();
        }

        function request() {
            self.activity.loader(true);

            Catalog.load(function (feed) {
                if (destroyed) return;

                sift(feed, function (rest) {
                    if (destroyed) return;

                    build(rest);
                    self.activity.loader(false);
                    self.activity.toggle();
                });
            }, function () {
                if (destroyed) return;

                build(null);
                self.activity.loader(false);

                if (object.mode !== 'saved') stage.fail(t('feed_title'), t('feed_text'), t('retry'), reload);

                self.activity.toggle();
            });
        }

        /** Из настроек, открытых кнопкой пульта, Lampa уводит фокус в шапку, а страница под ней пустая */
        function afterSettings(event) {
            if (event.name === 'head') setTimeout(self.start, 0);
        }

        this.create = function () {
            if (Lampa.Controller.listener) Lampa.Controller.listener.follow('toggle', afterSettings);
            request();

            return this.render();
        };

        this.render = function (js) {
            return js ? holder : window.$(holder);
        };

        this.start = function () {
            var active = Lampa.Activity.active();

            if (stage && active && active.activity === self.activity) stage.show();
        };

        this.pause = function () {
            if (stage) stage.hide();
        };

        this.stop = this.pause;

        this.destroy = function () {
            destroyed = true;
            if (Lampa.Controller.listener) Lampa.Controller.listener.remove('toggle', afterSettings);
            if (stage) stage.destroy();
            stage = null;
        };
    }

    // ------------------------------------------------------------------ Настройки

    function chooseAuthors() {
        function back() {
            Lampa.Controller.toggle('settings_component');
        }

        Lampa.Loading.start(function () {
            Lampa.Loading.stop();
            back();
        });

        Catalog.load(function (feed) {
            var hidden = recallList('hidden');
            var known = Object.create(null);
            var items = [];

            Lampa.Loading.stop();

            feed.clips.forEach(function (clip) {
                if (known[clip.author]) return;

                known[clip.author] = true;
                items.push({ title: safe(clip.name), subtitle: '@' + safe(clip.author), author: clip.author, checkbox: true, checked: hidden.indexOf(clip.author) < 0 });
            });

            items.sort(function (a, b) {
                return a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1;
            });

            Lampa.Select.show({
                title: t('set_authors'),
                items: items,
                onCheck: function (item) {
                    var rest = recallList('hidden').filter(function (author) {
                        return author !== item.author;
                    });

                    remember('hidden', item.checked ? rest : rest.concat(item.author));
                },
                onBack: back
            });
        }, function () {
            Lampa.Loading.stop();
            Lampa.Noty.show(t('feed_title'));
            back();
        });
    }

    function addSettings() {
        var orders = {};

        ORDERS.forEach(function (order) {
            orders[order] = t('order_' + order);
        });

        Lampa.SettingsApi.addComponent({ component: ID, name: NAME, icon: ICONS.app });

        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_order', type: 'select', values: orders, 'default': ORDERS[0] },
            field: { name: t('set_order'), description: t('set_order_about') }
        });

        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_after', type: 'select', values: { next: t('after_next'), repeat: t('after_repeat') }, 'default': 'next' },
            field: { name: t('set_after') }
        });
        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_source', type: 'select', values: { all: t('source_all'), tiktok: 'TikTok', youtube: 'YouTube Shorts' }, 'default': 'all' },
            field: { name: t('set_source') }
        });
        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_show', type: 'select', values: { known: t('show_known'), all: t('show_all') }, 'default': 'known' },
            field: { name: t('set_show'), description: t('set_show_about') }
        });
        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_authors', type: 'button' },
            field: { name: t('set_authors'), description: t('set_authors_about') },
            onChange: chooseAuthors
        });
        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_forget', type: 'button' },
            field: { name: t('set_reset'), description: t('set_reset_about') },
            onChange: function () {
                remember('seen', []);
                Lampa.Noty.show(t('reset_done'));
            }
        });
        Lampa.SettingsApi.addParam({
            component: ID,
            param: { name: ID + '_feed_url', type: 'input', values: '', 'default': '', placeholder: 'https://…/feed.json' },
            field: { name: t('set_feed'), description: t('set_feed_about') },
            onChange: function () {
                Catalog.forget();
            }
        });
    }

    // ------------------------------------------------------------------ Тексты

    function addTexts() {
        var texts = {
            save: ['Сохранить', 'Зберегти', 'Save'],
            saved: ['Сохранено', 'Збережено', 'Saved'],
            more: ['Ещё', 'Ще', 'More'],
            find: ['Найти фильм', 'Знайти фільм', 'Find the film'],
            movie: ['Фильм', 'Фільм', 'Film'],
            series: ['Сериал', 'Серіал', 'Series'],
            back: ['Назад', 'Назад', 'Back'],
            retry: ['Повторить', 'Повторити', 'Try again'],
            saved_list: ['Сохранённые ролики', 'Збережені ролики', 'Saved clips'],
            only_author: ['Только этот автор', 'Лише цей автор', 'Only this author'],
            hide_author: ['Скрыть автора', 'Приховати автора', 'Hide this author'],
            author_hidden: ['Автор скрыт. Вернуть его можно в настройках Lampa Tok', 'Автора приховано. Повернути його можна в налаштуваннях Lampa Tok', 'Author hidden. You can bring them back in Lampa Tok settings'],
            sound_on: ['Включить звук', 'Увімкнути звук', 'Turn sound on'],
            sound_off: ['Выключить звук', 'Вимкнути звук', 'Turn sound off'],
            original: ['Открыть в TikTok', 'Відкрити в TikTok', 'Open in TikTok'],
            original_youtube: ['Открыть в YouTube', 'Відкрити в YouTube', 'Open in YouTube'],
            scan: ['Наведите камеру телефона, ролик откроется на нём', 'Наведіть камеру телефона, ролик відкриється на ньому', 'Point your phone camera at the code to open the clip there'],
            repeat: ['Повторять ролик', 'Повторювати ролик', 'Repeat the clip'],
            hint_step: ['листать', 'гортати', 'next and previous'],
            hint_pause: ['пауза', 'пауза', 'pause'],
            hint_rewind: ['на 5 секунд назад', 'на 5 секунд назад', 'back 5 seconds'],
            hint_tools: ['фильм и кнопки', 'фільм і кнопки', 'film and buttons'],
            feed_title: ['Лента не загрузилась', 'Стрічка не завантажилась', 'The feed did not load'],
            feed_text: ['Проверьте интернет и адрес ленты в настройках Lampa Tok.', 'Перевірте інтернет і адресу стрічки в налаштуваннях Lampa Tok.', 'Check your connection and the feed address in Lampa Tok settings.'],
            tiktok_title: ['Ролики не открываются', 'Ролики не відкриваються', 'The clips will not play'],
            tiktok_text: ['Проверьте, работают ли TikTok и YouTube в вашей сети. Если работают, значит, лента давно не обновлялась.', 'Перевірте, чи працюють TikTok і YouTube у вашій мережі. Якщо працюють, отже, стрічка давно не оновлювалась.', 'Check that TikTok and YouTube work on your network. If they do, the feed has not been updated for a while.'],
            dead_title: ['Ролик не открылся', 'Ролик не відкрився', 'This clip did not open'],
            dead_text: ['Ссылка на него устарела. На самом сайте он ещё может быть.', 'Посилання на нього застаріло. На самому сайті він ще може бути.', 'Its link has expired. It may still be on the original site.'],
            empty_title: ['Все авторы скрыты', 'Усіх авторів приховано', 'All authors are hidden'],
            empty_text: ['Включите хотя бы одного в настройках Lampa Tok.', 'Увімкніть хоча б одного в налаштуваннях Lampa Tok.', 'Turn at least one back on in Lampa Tok settings.'],
            empty_saved_title: ['Здесь пока пусто', 'Тут поки порожньо', 'Nothing here yet'],
            empty_saved_text: ['Нажмите «Сохранить» рядом с роликом, и он появится здесь.', 'Натисніть «Зберегти» поруч із роликом, і він з’явиться тут.', 'Press Save next to a clip and it will appear here.'],
            after_next: ['Включать следующий', 'Вмикати наступний', 'Play the next one'],
            after_repeat: ['Повторять этот же', 'Повторювати цей самий', 'Repeat the same one'],
            set_after: ['Когда ролик закончился', 'Коли ролик закінчився', 'When a clip ends'],
            set_order: ['Порядок роликов', 'Порядок роликів', 'Clip order'],
            set_order_about: ['Уже просмотренные ролики всегда идут в конце', 'Уже переглянуті ролики завжди йдуть у кінці', 'Clips you have already seen always come last'],
            order_popular: ['Сначала популярные', 'Спочатку популярні', 'Most popular first'],
            order_new: ['Сначала новые', 'Спочатку нові', 'Newest first'],
            order_mixed: ['Вперемешку', 'Упереміш', 'Shuffled'],
            set_source: ['Откуда ролики', 'Звідки ролики', 'Where clips come from'],
            source_all: ['TikTok и YouTube Shorts', 'TikTok і YouTube Shorts', 'TikTok and YouTube Shorts'],
            set_show: ['Какие ролики показывать', 'Які ролики показувати', 'Clips to show'],
            set_show_about: ['Если автор не написал название фильма, карточки у ролика не будет', 'Якщо автор не написав назву фільму, картки біля ролика не буде', 'A clip has no film card when its author did not name the film'],
            show_known: ['Только с карточкой фильма', 'Лише з карткою фільму', 'Only with a film card'],
            show_all: ['Все', 'Усі', 'All'],
            set_authors: ['Авторы', 'Автори', 'Authors'],
            set_authors_about: ['Чьи ролики показывать в ленте', 'Чиї ролики показувати у стрічці', 'Whose clips to show in the feed'],
            set_reset: ['Забыть просмотренное', 'Забути переглянуте', 'Forget watched clips'],
            set_reset_about: ['Уже виденные ролики снова пойдут первыми', 'Уже бачені ролики знову підуть першими', 'Clips you have already seen will come first again'],
            reset_done: ['Готово, лента начнётся заново', 'Готово, стрічка почнеться заново', 'Done, the feed will start over'],
            set_feed: ['Адрес ленты', 'Адреса стрічки', 'Feed address'],
            set_feed_about: ['Оставьте пустым, чтобы брать ленту оттуда же, откуда установлен плагин', 'Залиште порожнім, щоб брати стрічку звідти ж, звідки встановлено плагін', 'Leave empty to use the feed next to the plugin']
        };
        var words = {};

        Object.keys(texts).forEach(function (key) {
            words[ID + '_' + key] = { ru: texts[key][0], uk: texts[key][1], en: texts[key][2] };
        });

        Lampa.Lang.add(words);
    }

    // ------------------------------------------------------------------ Оформление

    function addStyles() {
        var flex = 'display:-webkit-box;display:-webkit-flex;display:flex;-webkit-box-align:center;-webkit-align-items:center;align-items:center;';
        var fullSize = 'position:absolute;left:0;top:0;width:100%;height:100%;';

        el('style', '', document.head).textContent = [
            'body.ltok-open>.app,body.ltok-open .wrap,body.ltok-open .head{visibility:hidden}',
            // Поиск у Lampa прозрачный, под ним она прячет свои экраны. Наш тоже
            'body.ambience--enable .ltok{visibility:hidden}',

            '.ltok{position:fixed;left:0;top:0;width:100%;height:100%;z-index:40;overflow:hidden;background:#000;color:#fff;line-height:1.35;touch-action:none;-webkit-tap-highlight-color:transparent}',
            '.ltok__track{' + fullSize + '}',
            '.ltok__light{' + fullSize + 'opacity:0;-webkit-transition:opacity .6s;transition:opacity .6s}',
            '.ltok__light--on{opacity:.38}',
            '.ltok__slide{' + fullSize + 'will-change:transform}',

            '.ltok__box{position:absolute;background:#0c0c0c;overflow:hidden}',
            '.ltok__cover,.ltok__video{' + fullSize + 'border:0;opacity:0}',
            '.ltok__cover{object-fit:cover}',
            '.ltok__video{object-fit:contain;pointer-events:none}',
            '.ltok__video iframe{display:block;width:100%;height:100%;border:0;pointer-events:none}',
            '.ltok__video::-webkit-media-controls-start-playback-button{display:none!important}',
            '.ltok__cover--on,.ltok__video--on{opacity:1}',
            '.ltok__line{position:absolute;left:0;bottom:0;z-index:2;width:100%;height:.24em;overflow:hidden;background:rgba(255,255,255,.25)}',
            '.ltok__line i{display:block;width:100%;height:100%;background:#fff;-webkit-transform-origin:0 50%;transform-origin:0 50%}',
            '.ltok--wait .ltok__line:after{content:"";position:absolute;left:0;top:0;width:30%;height:100%;background:#fff;-webkit-animation:ltok-wait 1.2s infinite ease-in-out;animation:ltok-wait 1.2s infinite ease-in-out}',
            '@-webkit-keyframes ltok-wait{from{-webkit-transform:translateX(-100%)}to{-webkit-transform:translateX(334%)}}',
            '@keyframes ltok-wait{from{transform:translateX(-100%)}to{transform:translateX(334%)}}',

            '.ltok__shade{position:absolute;left:0;bottom:0;width:100%;height:50%;pointer-events:none;background:-webkit-linear-gradient(top,rgba(0,0,0,0),rgba(0,0,0,.78));background:linear-gradient(to bottom,rgba(0,0,0,0),rgba(0,0,0,.78))}',
            '.ltok--side .ltok__shade{display:none}',

            '.ltok__author{' + flex + '}',
            '.ltok__avatar{width:2.4em;height:2.4em;margin-right:.7em;border-radius:50%;object-fit:cover;-webkit-flex-shrink:0;flex-shrink:0;background:#333}',
            '.ltok__name{font-size:1.2em;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
            '.ltok__text{margin-top:.5em;font-size:1.15em;white-space:pre-line;word-wrap:break-word;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6}',

            '.ltok__icon svg{display:block;width:1.7em;height:1.7em}',
            '.ltok__tool,.ltok__film{cursor:pointer}',
            '.ltok__save--on svg{color:#ff4d5e}',
            '.ltok__save--on path{fill:currentColor}',
            '.ltok__poster{display:block;object-fit:cover;background:#333}',
            '.ltok__title{font-weight:600;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}',
            '.ltok__kind{opacity:.7}',

            // Телевизор и компьютер: подпись слева от ролика, кнопки справа
            '.ltok--side .ltok__info,.ltok--side .ltok__tools{position:absolute;bottom:2.6em}',
            '.ltok--side .ltok__tool,.ltok--side .ltok__film{' + flex + 'border-radius:1em}',
            '.ltok--side .ltok__tool{margin-top:.3em;padding:.75em 1em}',
            '.ltok--side .ltok__tool .ltok__icon,.ltok--side .ltok__film .ltok__icon{-webkit-flex-shrink:0;flex-shrink:0;margin-right:.8em}',
            '.ltok--side .ltok__tool .ltok__label{font-size:1.2em}',
            '.ltok--side .ltok__film{margin-bottom:.8em;padding:.75em 1em;background:rgba(255,255,255,.1)}',
            '.ltok--side .ltok__film .ltok__label{font-size:1.2em;min-width:0}',
            '.ltok--side .ltok__film--known{padding:.7em}',
            '.ltok--side .ltok__film--known .ltok__icon{margin-right:1em}',
            '.ltok--side .ltok__poster{width:5.4em;height:8.1em;border-radius:.5em}',
            '.ltok--side .ltok__kind{margin-top:.25em;font-size:.85em}',
            '.ltok--side .focus{background:#fff;color:#000}',

            // Телефон: всё поверх ролика, кнопки под большим пальцем
            '.ltok--over .ltok__info{position:absolute;left:1.2em;right:6em;bottom:1.8em;bottom:calc(1.8em + env(safe-area-inset-bottom));text-shadow:0 1px 2px rgba(0,0,0,.6)}',
            '.ltok--over .ltok__text{-webkit-line-clamp:2}',
            '.ltok--over .ltok__text--full{-webkit-line-clamp:14}',
            '.ltok--over .ltok__tools{position:absolute;right:.4em;bottom:1.2em;bottom:calc(1.2em + env(safe-area-inset-bottom));width:5.4em}',
            '.ltok--over .ltok__tool{padding:.7em 0;text-align:center;text-shadow:0 1px 2px rgba(0,0,0,.6)}',
            '.ltok--over .ltok__tool .ltok__icon svg{width:2.5em;height:2.5em;margin:0 auto .2em}',
            '.ltok--over .ltok__tool .ltok__label{font-size:.95em}',
            '.ltok--over .ltok__film{' + flex + 'display:-webkit-inline-flex;display:inline-flex;max-width:100%;margin-bottom:1em;padding:.7em 1.1em .7em .8em;border-radius:1em;background:rgba(40,40,40,.75);text-shadow:none}',
            '.ltok--over .ltok__film .ltok__icon{-webkit-flex-shrink:0;flex-shrink:0;margin-right:.7em}',
            '.ltok--over .ltok__film .ltok__label{min-width:0;font-size:1.15em}',
            '.ltok--over .ltok__film--known{padding:.4em 1.2em .4em .4em}',
            '.ltok--over .ltok__poster{width:2.7em;height:4em;border-radius:.6em}',
            '.ltok--over .ltok__title{-webkit-line-clamp:2}',
            '.ltok--over .ltok__kind{font-size:.85em}',

            '.ltok__bar{' + flex + 'position:absolute;left:0;top:0;width:100%;padding:.6em;padding-top:calc(.6em + env(safe-area-inset-top));-webkit-box-sizing:border-box;box-sizing:border-box;pointer-events:none}',
            '.ltok__round{pointer-events:auto;cursor:pointer;padding:1.15em;border-radius:50%;-webkit-flex-shrink:0;flex-shrink:0}',
            '.ltok__round .ltok__icon svg{width:2em;height:2em;-webkit-filter:drop-shadow(0 1px 2px rgba(0,0,0,.6));filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))}',
            '.ltok__round .ltok__label{display:none}',
            '.ltok__heading{-webkit-box-flex:1;-webkit-flex:1;flex:1;min-width:0;font-size:1.3em;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-shadow:0 1px 2px rgba(0,0,0,.6)}',
            '.ltok:not(.ltok--pointer) .ltok__bar{padding:2.2em 2.5em}',
            '.ltok:not(.ltok--pointer) .ltok__round{display:none}',
            '.ltok--muted:not(.ltok--pointer) .ltok__sound{display:block;padding:0}',

            '.ltok__mark{position:absolute;left:50%;top:50%;width:5em;height:5em;margin:-2.5em 0 0 -2.5em;border-radius:50%;background:rgba(0,0,0,.5);pointer-events:none;opacity:0;-webkit-transform:scale(.88);transform:scale(.88);-webkit-transition:opacity .15s,-webkit-transform .15s;transition:opacity .15s,transform .15s}',
            '.ltok__mark svg{display:block;width:2.8em;height:2.8em;margin:1.1em}',
            '.ltok--paused .ltok__mark{opacity:1;-webkit-transform:none;transform:none}',

            '.ltok__hint{position:absolute;left:2.5em;top:2.4em;pointer-events:none}',
            '.ltok__hint-row{margin-bottom:.7em;font-size:1.1em}',
            '.ltok__key{display:inline-block;min-width:3.4em;margin-right:.8em;padding:.2em .5em;-webkit-box-sizing:border-box;box-sizing:border-box;border-radius:.4em;background:rgba(255,255,255,.16);text-align:center;font-weight:600}',
            '.ltok--pointer .ltok__hint{top:6em}',
            '.ltok--over .ltok__hint{left:1.6em;padding:1em 1.2em .3em;border-radius:1em;background:rgba(0,0,0,.6)}',

            '.ltok--note .ltok__track,.ltok--note .ltok__light,.ltok--note .ltok__mark{display:none}',
            '.ltok__note{position:absolute;left:50%;top:50%;width:30em;max-width:86%;text-align:center;-webkit-transform:translate(-50%,-50%);transform:translate(-50%,-50%)}',
            '.ltok__slide .ltok__note{width:23em;padding:1.8em 1.5em;-webkit-box-sizing:border-box;box-sizing:border-box;border-radius:1.4em;background:rgba(0,0,0,.75)}',
            '.ltok__note-title{font-size:1.9em;font-weight:600}',
            '.ltok__note-text{margin:.7em 0 1.4em;font-size:1.25em;opacity:.8}',
            '.ltok__note-button{display:inline-block;padding:.75em 1.6em;border-radius:1em;font-size:1.25em;cursor:pointer;background:#fff;color:#000}',
            '.ltok--zone .ltok__note-button{background:rgba(255,255,255,.2);color:#fff}',

            '.ltok-code__image{width:14em;height:14em;margin:0 auto 1.2em;background:#fff;border-radius:.6em;overflow:hidden}',
            '.ltok-code__image svg{display:block;width:100%;height:100%}',
            '.ltok-code__text{text-align:center;font-size:1.2em;line-height:1.4}',

            '@media (hover:hover) and (pointer:fine){.ltok--side .ltok__tool:hover,.ltok--side .ltok__film:hover{background:rgba(255,255,255,.2)}.ltok--side .focus:hover{background:#fff}.ltok__round:hover{background:rgba(255,255,255,.16)}}',
            '.ltok--still *,.ltok--still *:after{-webkit-transition:none!important;transition:none!important}'
        ].join('\n');
    }

    // ------------------------------------------------------------------ Запуск

    function openFeed() {
        // Пока идёт обработка нажатия: потом iPhone уже не даст включить звук
        unlockVideoTags();

        Lampa.Activity.push({ url: '', title: NAME, component: ID, page: 1 });
    }

    function init() {
        addTexts();
        addStyles();
        addSettings();

        sound.off = recall('muted', false) === true;
        Lampa.Component.add(ID, Feed);

        // Ролики из TikTok никто не проверяет по возрасту
        if (childProfile()) return;

        if (Lampa.Menu && Lampa.Menu.addButton) Lampa.Menu.addButton(ICONS.app, NAME, openFeed);
        else {
            var item = window.$('<li class="menu__item selector"><div class="menu__ico">' + ICONS.app + '</div><div class="menu__text">' + NAME + '</div></li>');

            item.on('hover:enter', openFeed);
            window.$('.menu .menu__list').eq(0).append(item);
        }
    }

    if (window.appready) init();
    else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') init();
        });
    }
})();
