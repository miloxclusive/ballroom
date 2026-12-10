// ─────────────────────────────────────────────────────────────
//  Mode jeu : « À qui est ce son ? »
//  1. Chacun apporte ses sons : un lien de playlist (Deezer, Spotify, Apple Music, YouTube)
//     et/ou des sons ajoutés un par un. On ne garde que la LISTE (titre + artiste), sans audio.
//  2. À chaque round : on tire un joueur au hasard, puis un son au hasard dans ses sons,
//     et seulement là on cherche l'extrait (30 s Deezer, gratuit, sans quota).
//  3. Chacun coche le ou les propriétaires (un son peut être dans plusieurs playlists).
//     +100 par bon nom, −50 par mauvais, jusqu'à +50 de bonus vitesse si tout est juste.
//     Un proprio que personne n'a trouvé gagne +75 (son « piège »).
// ─────────────────────────────────────────────────────────────
const songs = require('./songs');

const MAX_PER_SOURCE = 3000;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
async function get(url, asText) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr;q=0.9' } });
    if (!r.ok) return null;
    return asText ? { text: await r.text(), url: r.url } : await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}
const keyFor = (artist, title) => songs.keyOf(songs.cleanArtist(artist), songs.cleanTitle(title));
const item = (title, artist) => {
  title = String(title || '').trim(); artist = String(artist || '').split(/,|&| feat\.? | x /i)[0].trim();
  if (!title) return null;
  return { title: title.slice(0, 140), artist: artist.slice(0, 80), key: keyFor(artist, title) };
};
// Cherche récursivement des objets dans un gros JSON
function walk(o, fn, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 40) return;
  if (fn(o) === true) return;
  for (const k in o) walk(o[k], fn, depth + 1);
}

// ── Lire une playlist publique (juste les titres) ──
async function importPlaylist(raw) {
  let url = String(raw || '').trim();
  if (!/^https?:\/\//i.test(url)) return { error: 'Colle un lien de playlist' };
  // Liens courts (link.deezer.com, spotify.link…) : on suit la redirection
  if (/link\.deezer\.com|spotify\.link|deezer\.page\.link/i.test(url)) {
    const r = await get(url, true);
    if (r && r.url) url = r.url;
    const m = r && r.text && r.text.match(/https:\/\/(www\.)?(deezer\.com|open\.spotify\.com)\/[^"'\s<]+/);
    if (m && !/deezer\.com\/[a-z]{2}\/playlist|open\.spotify\.com\/.*playlist/.test(url)) url = m[0];
  }
  let m;
  // Deezer : API publique
  if ((m = url.match(/deezer\.com\/(?:[a-z]{2}\/)?playlist\/(\d+)/i))) {
    const info = await get(`https://api.deezer.com/playlist/${m[1]}`);
    if (!info || info.error) return { error: 'Playlist Deezer introuvable (est-elle publique ?)' };
    // Deezer renvoie les sons par pages : on suit les pages jusqu'au bout.
    // Grosse playlist (> 3000 sons) : on prend des pages au hasard, pour ne pas garder que le début.
    const total = Number(info.nb_tracks) || 0;
    const PAGE = 100;
    const pages = Math.ceil(total / PAGE) || 1;
    let order = [...Array(pages).keys()];
    if (total > MAX_PER_SOURCE) order = order.sort(() => Math.random() - 0.5).slice(0, Math.ceil(MAX_PER_SOURCE / PAGE));
    const items = [];
    for (let i = 0; i < order.length; i += 5) {
      const chunk = await Promise.all(order.slice(i, i + 5).map((p) => get(`https://api.deezer.com/playlist/${m[1]}/tracks?limit=${PAGE}&index=${p * PAGE}`)));
      for (const page of chunk) {
        (page && Array.isArray(page.data) ? page.data : []).forEach((t) => { const it = item(t.title_short || t.title, t.artist && t.artist.name); if (it) items.push(it); });
      }
    }
    return { label: info.title || 'Playlist Deezer', platform: 'Deezer', items };
  }
  // Spotify : la page publique d'intégration contient la liste des titres
  if ((m = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(?:embed\/)?playlist\/([A-Za-z0-9]+)/i))) {
    const r = await get(`https://open.spotify.com/embed/playlist/${m[1]}`, true);
    const nd = r && r.text && r.text.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
    if (!nd) return { error: 'Playlist Spotify illisible (est-elle publique ?)' };
    let data; try { data = JSON.parse(nd[1]); } catch { return { error: 'Playlist Spotify illisible' }; }
    let entity = null;
    walk(data, (o) => { if (Array.isArray(o.trackList)) { entity = o; return true; } });
    if (!entity) return { error: 'Playlist Spotify illisible' };
    const items = entity.trackList.slice(0, MAX_PER_SOURCE).map((t) => item(t.title, t.subtitle)).filter(Boolean);
    return { label: entity.name || entity.title || 'Playlist Spotify', platform: 'Spotify', items };
  }
  // Apple Music : la page publique contient les titres
  if (/music\.apple\.com\/.*playlist/i.test(url)) {
    const r = await get(url, true);
    if (!r || !r.text) return { error: 'Playlist Apple Music introuvable' };
    const items = [], seen = new Set();
    let raw = 0; // nombre de sons vus dans la page (doublons compris)
    let label = (r.text.match(/<meta property="og:title" content="([^"]+)"/) || [])[1] || 'Playlist Apple Music';
    const scripts = [...r.text.matchAll(/<script[^>]*type="application\/(?:ld\+)?json"[^>]*>(.*?)<\/script>/gs)].map((x) => x[1]);
    for (const s of scripts) {
      let j; try { j = JSON.parse(s); } catch { continue; }
      walk(j, (o) => {
        let it = null;
        if (typeof o.title === 'string' && typeof o.artistName === 'string') it = item(o.title, o.artistName);
        else if (o['@type'] === 'MusicRecording' && o.name) it = item(o.name, o.byArtist && (o.byArtist.name || (o.byArtist[0] && o.byArtist[0].name)));
        if (it && o['@type'] !== 'MusicRecording') raw++;
        if (it && !seen.has(it.key)) { seen.add(it.key); items.push(it); }
      });
    }
    label = label.replace(/\s*(sur|on) Apple Music$/i, '').replace(/&amp;/g, '&');
    if (!items.length) return { error: 'Playlist Apple Music illisible (est-elle publique ?)' };
    // La page publique d'Apple ne montre que les 300 premiers sons d'une playlist
    // (299 sons si la playlist a un doublon dans ses 300 premiers : on regarde ce que la page contenait)
    return { label, platform: 'Apple Music', items: items.slice(0, MAX_PER_SOURCE), partial: raw >= 300 || items.length >= 295 };
  }
  // YouTube : la page de la playlist (100 premiers titres)
  if ((m = url.match(/[?&]list=([\w-]{10,64})/))) {
    const r = await get(`https://www.youtube.com/playlist?list=${m[1]}&hl=fr`, true);
    const yd = r && r.text && (r.text.match(/var ytInitialData = (\{.*?\});<\/script>/s) || r.text.match(/ytInitialData"\]\s*=\s*(\{.*?\});/s));
    if (!yd) return { error: 'Playlist YouTube introuvable (est-elle publique ?)' };
    let data; try { data = JSON.parse(yd[1]); } catch { return { error: 'Playlist YouTube illisible' }; }
    const txt = (t) => (t ? t.simpleText || (t.runs || []).map((x) => x.text).join('') : '');
    const items = [];
    let label = 'Playlist YouTube';
    walk(data, (o) => {
      if (o.playlistVideoRenderer) {
        const v = o.playlistVideoRenderer;
        const p = songs.parse({ title: txt(v.title), author: txt(v.shortBylineText) });
        const it = item(p.title, p.artist);
        if (it) items.push(it);
        return true;
      }
      if (o.playlistMetadataRenderer && o.playlistMetadataRenderer.title) label = o.playlistMetadataRenderer.title;
    });
    if (!items.length) return { error: 'Playlist YouTube vide ou privée' };
    return { label, platform: 'YouTube', items };
  }
  return { error: 'Lien pas reconnu : Deezer, Spotify, Apple Music ou YouTube' };
}

// ── Liste collée (Raccourci iPhone « Ballroom », export, copier-coller…) ──
// Formats acceptés, une ligne par son : « Titre — Artiste », « Titre - Artiste » ou « Titre<TAB>Artiste ».
// La première ligne peut être « BALLROOM » (ajoutée par le raccourci) ou « BALLROOM | Nom de la playlist ».
function parseList(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  let label = null;
  if (lines[0] && /^BALLROOM\b/i.test(lines[0])) { label = lines.shift().replace(/^BALLROOM\s*\|?\s*/i, '').trim() || null; }
  const items = [], seen = new Set();
  for (const l of lines.slice(0, MAX_PER_SOURCE * 2)) {
    let t, a;
    if (l.includes('\t')) [t, a] = l.split('\t');
    else if (/\s[—–]\s/.test(l)) { const i = l.search(/\s[—–]\s/); t = l.slice(0, i); a = l.slice(i + 3); }
    else if (/\s-\s/.test(l)) { const i = l.lastIndexOf(' - '); t = l.slice(0, i); a = l.slice(i + 3); }
    else continue;
    const it = item(t, a);
    if (it && !seen.has(it.key)) { seen.add(it.key); items.push(it); }
    if (items.length >= MAX_PER_SOURCE) break;
  }
  return { label, items };
}

// ── Trouver l'extrait d'un son (Deezer, 30 s) ──
async function findPreview(it) {
  for (const q of [`artist:"${it.artist}" track:"${it.title}"`, `${it.artist} ${it.title}`]) {
    const j = await get(`https://api.deezer.com/search/track?limit=10&q=${encodeURIComponent(q)}`);
    const hits = (j && Array.isArray(j.data) ? j.data : []).filter((h) => h.preview);
    const nt = songs.norm(songs.cleanTitle(it.title)), na = songs.norm(it.artist);
    const good = hits.find((h) => {
      const t = songs.norm(songs.cleanTitle(h.title_short || h.title)), a = songs.norm(h.artist && h.artist.name);
      return (t === nt || t.includes(nt) || nt.includes(t)) && (!na || a.includes(na.split(' ')[0]) || na.includes(a));
    });
    if (good) {
      return {
        preview: good.preview,
        title: songs.cleanTitle(good.title_short || good.title),
        artist: good.artist.name,
        artwork: good.album && (good.album.cover_big || good.album.cover_medium) || null,
      };
    }
  }
  return null;
}

// ══════════ Déroulé d'une partie ══════════
function createGame(io, broadcast) {
  const newGame = () => ({ phase: 'lobby', round: 0, pools: new Map(), scores: new Map(), used: new Set(), current: null, history: [], timer: null, next: null, stats: new Map() });
  const people = (room) => room.people;
  const online = (room) => new Set(room.online.values());
  const idOf = (room, token) => room.people.get(token)?.id;
  const tokenOfId = (room, id) => [...room.people.entries()].find(([, p]) => p.id === id)?.[0];
  const poolSize = (pool) => (pool ? pool.sources.reduce((n, s) => n + s.items.length, 0) : 0);
  function ensure(room) { if (!room.game) room.game = newGame(); return room.game; }
  function clearTimer(g) { if (g.timer) clearTimeout(g.timer); g.timer = null; }

  // Tous les sons d'un joueur (sans doublons)
  function songsOf(pool) {
    const map = new Map();
    for (const s of pool.sources) for (const it of s.items) if (!map.has(it.key)) map.set(it.key, it);
    return [...map.values()];
  }
  // Tirage : d'abord un joueur au hasard (même chance pour tout le monde), puis un de ses sons
  function draw(room) {
    const g = room.game;
    const players = [...g.pools.entries()].filter(([t, p]) => online(room).has(t) && poolSize(p));
    for (let tries = 0; tries < 40 && players.length; tries++) {
      const [, pool] = players[Math.floor(Math.random() * players.length)];
      const list = songsOf(pool).filter((it) => !g.used.has(it.key));
      if (!list.length) continue;
      const it = list[Math.floor(Math.random() * list.length)];
      g.used.add(it.key);
      // Tous les joueurs qui ont ce son = les bonnes réponses
      const owners = players.filter(([, p]) => p.sources.some((s) => s.items.some((x) => x.key === it.key))).map(([t]) => t);
      return { ...it, owners };
    }
    return null;
  }
  // Prépare le prochain round : tirage + extrait (on retente si le son n'a pas d'extrait)
  async function prepare(room) {
    for (let i = 0; i < 6; i++) {
      const d = draw(room);
      if (!d) return null;
      const pv = await findPreview(d);
      if (pv) return { ...d, ...pv };
    }
    return null;
  }

  function publicView(room, viewerToken) {
    const g = room.game;
    if (!g) return null;
    const on = online(room);
    const players = [...people(room).entries()].filter(([t]) => on.has(t) || g.scores.has(t)).map(([t, p]) => ({
      id: p.id, name: p.name, avatar: p.avatar || null, color: p.color || null,
      count: poolSize(g.pools.get(t)), score: g.scores.get(t) || 0, online: on.has(t),
      voted: !!(g.current && g.current.votes.has(t)),
    })).sort((a, b) => b.score - a.score);
    const c = g.current;
    const out = { phase: g.phase, round: g.round, rounds: room.settings.rounds, clip: room.settings.clip, players, preparing: !!g.preparing };
    if (c && (g.phase === 'round' || g.phase === 'reveal')) {
      out.current = { startAt: c.startAt, endsAt: c.endsAt, preview: c.preview, artwork: c.artwork };
      if (g.phase === 'reveal') {
        Object.assign(out.current, {
          title: c.title, artist: c.artist,
          owners: c.owners.map((t) => idOf(room, t)).filter(Boolean),
          results: c.results, traps: c.traps, nextAt: g.nextAt,
        });
      }
    }
    if (g.next && g.phase === 'reveal') out.nextPreview = g.next.preview; // pour précharger le son suivant
    if (g.phase === 'end') out.end = g.endStats;
    return out;
  }
  // Infos privées : ses propres sources, et "c'est ton son" pendant un round
  function privateView(room, token) {
    const g = room.game;
    if (!g) return {};
    const pool = g.pools.get(token);
    return {
      sources: pool ? pool.sources.map((s) => ({ id: s.id, label: s.label, platform: s.platform, count: s.items.length, partial: !!s.partial })) : [],
      owner: !!(g.current && g.phase === 'round' && g.current.owners.includes(token)),
      myVote: g.current && g.current.votes.get(token) ? g.current.votes.get(token).picks : null,
    };
  }
  function sendPrivate(room) {
    for (const [sid, token] of room.online) io.to(sid).emit('game:me', privateView(room, token));
  }
  function update(room) { broadcast(room); sendPrivate(room); }

  async function startRound(room) {
    const g = room.game;
    clearTimer(g);
    g.preparing = true;
    update(room);
    const pick = g.next || (await prepare(room));
    g.next = null;
    g.preparing = false;
    if (!pick || g.round >= room.settings.rounds) return finish(room);
    g.round++;
    const startAt = Date.now() + 3500; // 3 s de décompte, le temps que tout le monde charge l'extrait
    g.current = { ...pick, startAt, endsAt: startAt + room.settings.clip * 1000, votes: new Map() };
    g.phase = 'round';
    g.timer = setTimeout(() => reveal(room), g.current.endsAt - Date.now() + 400);
    update(room);
  }
  function eligible(room) {
    const c = room.game.current;
    return [...online(room)].filter((t) => !c.owners.includes(t));
  }
  function reveal(room) {
    const g = room.game, c = g.current;
    if (!c || g.phase !== 'round') return;
    clearTimer(g);
    const ownerIds = new Set(c.owners.map((t) => idOf(room, t)));
    const found = new Set();
    c.results = [];
    for (const [t, v] of c.votes) {
      let gained = 0, good = 0, bad = 0;
      for (const id of v.picks) { if (ownerIds.has(id)) { good++; found.add(id); } else bad++; }
      gained = good * 100 - bad * 50;
      const perfect = good === ownerIds.size && !bad;
      if (perfect) gained += Math.round(50 * Math.max(0, (c.endsAt - v.at) / (c.endsAt - c.startAt)));
      gained = Math.max(-100, gained);
      g.scores.set(t, (g.scores.get(t) || 0) + gained);
      c.results.push({ id: idOf(room, t), picks: v.picks, gained, perfect });
      const st = g.stats.get(t) || { right: 0, votes: 0, trap: 0, found: 0, owned: 0 };
      st.votes++; if (perfect) st.right++;
      g.stats.set(t, st);
    }
    // Personne n'a trouvé ce proprio : son piège réussi
    c.traps = [];
    for (const t of c.owners) {
      const id = idOf(room, t);
      const st = g.stats.get(t) || { right: 0, votes: 0, trap: 0, found: 0, owned: 0 };
      st.owned++;
      if (!found.has(id) && c.votes.size) { g.scores.set(t, (g.scores.get(t) || 0) + 75); c.traps.push(id); st.trap++; }
      if (found.has(id)) st.found++;
      g.stats.set(t, st);
      if (!g.scores.has(t)) g.scores.set(t, 0);
    }
    for (const t of online(room)) if (!g.scores.has(t)) g.scores.set(t, 0);
    g.history.push({ title: c.title, artist: c.artist, artwork: c.artwork, owners: c.owners.map((t) => idOf(room, t)) });
    g.phase = 'reveal';
    const last = g.round >= room.settings.rounds;
    g.nextAt = Date.now() + 9000;
    g.timer = setTimeout(() => (last ? finish(room) : startRound(room)), 9000);
    update(room);
    // Pendant la révélation : on prépare déjà le son suivant (zéro attente entre 2 rounds)
    if (!last) prepare(room).then((p) => { if (room.game === g && g.phase === 'reveal') { g.next = p; update(room); } });
  }
  function finish(room) {
    const g = room.game;
    clearTimer(g);
    g.phase = 'end';
    g.current = null;
    const name = (t) => room.people.get(t)?.name || '?';
    const entries = [...g.stats.entries()];
    const best = (fn, min = 1) => { const e = entries.filter(([, s]) => fn(s) >= min).sort((a, b) => fn(b[1]) - fn(a[1]))[0]; return e ? { id: idOf(room, e[0]), name: name(e[0]), value: fn(e[1]) } : null; };
    g.endStats = {
      podium: [...g.scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, s]) => ({ id: idOf(room, t), name: name(t), avatar: room.people.get(t)?.avatar || null, score: s })),
      sharp: best((s) => s.right),                 // connaît le mieux les autres
      hidden: best((s) => s.trap),                  // sons les mieux cachés
      open: best((s) => (s.owned >= 2 ? s.found / s.owned : 0), 0.5), // le plus prévisible
      history: g.history,
    };
    update(room);
  }

  // ── Événements ──
  function attach(socket, getRoom, personOf) {
    const room = () => { const r = getRoom(); return r && r.settings.mode === 'game' ? r : null; };
    const token = () => getRoom()?.online.get(socket.id);
    const isChef = () => personOf()?.role === 'chef';

    socket.on('game:import', async ({ url } = {}, ack) => {
      const done = (x) => typeof ack === 'function' && ack(x);
      const r = room(), t = token();
      if (!r || !t) return done({ error: 'Pas en mode jeu' });
      const g = ensure(r);
      if (g.phase !== 'lobby') return done({ error: 'Partie en cours' });
      const res = await importPlaylist(url);
      if (res.error) return done(res);
      if (!res.items.length) return done({ error: 'Playlist vide' });
      const pool = g.pools.get(t) || { sources: [] };
      if (pool.sources.length >= 5) return done({ error: '5 playlists max' });
      pool.sources.push({ id: Math.random().toString(36).slice(2, 9), label: String(res.label).slice(0, 80), platform: res.platform, items: res.items, partial: !!res.partial });
      g.pools.set(t, pool);
      update(r);
      done({ ok: true, added: res.items.length, label: res.label, partial: !!res.partial, platform: res.platform });
    });
    // Liste collée : la playlist Apple Music en entier (via le raccourci) remplace les 300 premiers sons
    socket.on('game:paste', ({ text } = {}, ack) => {
      const done = (x) => typeof ack === 'function' && ack(x);
      const r = room(), t = token();
      if (!r || !t) return done({ error: 'Pas en mode jeu' });
      const g = ensure(r);
      if (g.phase !== 'lobby') return done({ error: 'Partie en cours' });
      if (String(text || '').length > 400000) return done({ error: 'Liste trop longue' });
      const res = parseList(text);
      if (res.items.length < 2) return done({ error: 'Liste illisible' });
      const pool = g.pools.get(t) || { sources: [] };
      const partial = pool.sources.find((s) => s.partial);
      const label = res.label || (partial && partial.label) || 'Ma playlist';
      pool.sources = pool.sources.filter((s) => s !== partial);
      if (pool.sources.length >= 5) return done({ error: '5 playlists max' });
      pool.sources.push({ id: Math.random().toString(36).slice(2, 9), label: label.slice(0, 80), platform: 'Apple Music', items: res.items });
      g.pools.set(t, pool);
      update(r);
      done({ ok: true, added: res.items.length, label, replaced: !!partial });
    });
    socket.on('game:addSong', ({ title, artist } = {}, ack) => {
      const done = (x) => typeof ack === 'function' && ack(x);
      const r = room(), t = token();
      if (!r || !t) return done({ error: 'Pas en mode jeu' });
      const g = ensure(r);
      if (g.phase !== 'lobby') return done({ error: 'Partie en cours' });
      const it = item(title, artist);
      if (!it) return done({ error: 'Son invalide' });
      const pool = g.pools.get(t) || { sources: [] };
      let hand = pool.sources.find((s) => s.id === 'hand');
      if (!hand) { hand = { id: 'hand', label: 'Ajoutés à la main', platform: 'Ballroom', items: [] }; pool.sources.unshift(hand); }
      if (hand.items.some((x) => x.key === it.key)) return done({ error: 'Déjà ajouté' });
      if (hand.items.length >= 100) return done({ error: '100 sons max à la main' });
      hand.items.push(it);
      g.pools.set(t, pool);
      update(r);
      done({ ok: true });
    });
    socket.on('game:removeSource', ({ id } = {}) => {
      const r = room(), t = token();
      if (!r || !t || !r.game || r.game.phase !== 'lobby') return;
      const pool = r.game.pools.get(t);
      if (!pool) return;
      pool.sources = pool.sources.filter((s) => s.id !== id);
      update(r);
    });
    socket.on('game:start', (_, ack) => {
      const done = (x) => typeof ack === 'function' && ack(x);
      const r = room();
      if (!r || !isChef()) return done({ error: 'Seul le chef lance la partie' });
      const g = ensure(r);
      if (g.phase === 'round' || g.phase === 'reveal') return done({ error: 'Déjà lancée' });
      const ready = [...g.pools.entries()].filter(([t, p]) => online(r).has(t) && poolSize(p)).length;
      if (ready < 2) return done({ error: 'Il faut au moins 2 joueurs avec des sons' });
      Object.assign(g, { phase: 'lobby', round: 0, scores: new Map(), stats: new Map(), used: new Set(), history: [], next: null, current: null });
      done({ ok: true });
      startRound(r);
    });
    socket.on('game:vote', ({ picks } = {}) => {
      const r = room(), t = token();
      const g = r && r.game;
      if (!g || g.phase !== 'round' || !t) return;
      const c = g.current;
      if (c.owners.includes(t) || Date.now() > c.endsAt + 500 || Date.now() < c.startAt) return;
      const myId = idOf(r, t);
      const valid = new Set([...r.people.values()].map((p) => p.id));
      const list = [...new Set((Array.isArray(picks) ? picks : []).map(String))].filter((id) => valid.has(id) && id !== myId).slice(0, 10);
      if (!list.length) return;
      c.votes.set(t, { picks: list, at: Date.now() });
      // Tout le monde a voté : on révèle tout de suite
      if (eligible(r).every((x) => c.votes.has(x))) return reveal(r);
      update(r);
    });
    socket.on('game:next', () => {
      const r = room();
      if (!r || !isChef() || !r.game) return;
      const g = r.game;
      if (g.phase === 'reveal') { clearTimer(g); g.round >= r.settings.rounds ? finish(r) : startRound(r); }
      else if (g.phase === 'round') reveal(r);
    });
    socket.on('game:lobby', () => {
      const r = room();
      if (!r || !isChef() || !r.game) return;
      clearTimer(r.game);
      Object.assign(r.game, { phase: 'lobby', current: null, round: 0, next: null });
      update(r);
    });
    socket.on('game:me?', () => { const r = room(), t = token(); if (r && t) { ensure(r); socket.emit('game:me', privateView(r, t)); } });
  }

  return { ensure, publicView, attach, update, importPlaylist, findPreview };
}

module.exports = { createGame, importPlaylist, findPreview, parseList };
