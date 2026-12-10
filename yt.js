// ─────────────────────────────────────────────────────────────
//  Recherche sans coller de lien
//  1. On cherche le son / l'album sur Deezer (rapide, gratuit, bonnes infos)
//  2. Au clic, on trouve la bonne vidéo YouTube (clip ou audio) ou la playlist de l'album
//  YouTube : on lit d'abord la page de recherche de YouTube (gratuit, sans limite) ; la clé API
//  (variable YOUTUBE_KEY, ~100 recherches/jour) ne sert qu'en secours si la page ne répond pas.
//  Chaque résultat est gardé en mémoire (et dans la base) pour ne pas refaire la recherche.
//  - GET  /api/find?q=&type=track|album  → résultats Deezer
//  - POST /api/resolve { type, artist, title, clip, deezerId } → { videoId } ou { list } ou { videos }
// ─────────────────────────────────────────────────────────────
const express = require('express');
const crypto = require('crypto');
const songs = require('./songs');

const KEY = process.env.YOUTUBE_KEY || '';
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

async function getJSON(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!r.ok) return null;
    return opts.text ? await r.text() : await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

// ── YouTube : chercher des vidéos / playlists ──
async function apiSearch(q, type) {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=10&type=${type}&q=${encodeURIComponent(q)}&key=${KEY}`
    + (type === 'video' ? '&videoCategoryId=10' : '');
  const j = await getJSON(url);
  if (!j || !Array.isArray(j.items)) return null; // quota dépassé, clé invalide… → on passe au plan B
  return j.items.map((it) => ({
    id: it.id.videoId || it.id.playlistId,
    title: it.snippet.title.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
    channel: it.snippet.channelTitle || '',
  })).filter((x) => x.id);
}
// Plan B : lire la page de résultats de YouTube
async function pageSearch(q, type) {
  const sp = type === 'playlist' ? '&sp=EgIQAw%253D%253D' : '&sp=EgIQAQ%253D%253D';
  const html = await getJSON(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}${sp}&hl=fr`, {
    text: true, headers: { 'Accept-Language': 'fr-FR,fr;q=0.9', 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' },
  });
  if (!html) return [];
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s) || html.match(/ytInitialData"\]\s*=\s*(\{.*?\});/s);
  if (!m) return [];
  let data;
  try { data = JSON.parse(m[1]); } catch { return []; }
  const out = [];
  const text = (t) => (t ? t.simpleText || (t.runs || []).map((r) => r.text).join('') : '');
  (function walk(o) {
    if (!o || typeof o !== 'object' || out.length >= 12) return;
    if (type === 'video' && o.videoRenderer && o.videoRenderer.videoId) {
      const v = o.videoRenderer;
      const badges = (v.ownerBadges || []).map((b) => (b.metadataBadgeRenderer && b.metadataBadgeRenderer.style) || '').join(' ');
      // Badge « artiste vérifié » (la petite note de musique à côté du nom de la chaîne)
      out.push({ id: v.videoId, title: text(v.title), channel: text(v.ownerText || v.longBylineText), artistBadge: /VERIFIED_ARTIST/.test(badges) });
      return;
    }
    if (type === 'playlist' && o.playlistRenderer && o.playlistRenderer.playlistId) {
      const v = o.playlistRenderer;
      out.push({ id: v.playlistId, title: text(v.title), channel: text(v.shortBylineText || v.longBylineText) });
      return;
    }
    if (type === 'playlist' && o.lockupViewModel && /^(PL|OLAK|RD)/.test(String(o.lockupViewModel.contentId))) {
      const v = o.lockupViewModel;
      const title = v.metadata?.lockupMetadataViewModel?.title?.content || '';
      out.push({ id: v.contentId, title, channel: '' });
      return;
    }
    for (const k in o) walk(o[k]);
  })(data);
  return out;
}
// D'abord la recherche gratuite (page YouTube, sans limite) ; la clé API seulement si ça rate,
// pour garder le quota (≈ 100 recherches/jour) pour les cas où on en a vraiment besoin
async function ytSearch(q, type) {
  const free = await pageSearch(q, type);
  if (free.length) return free;
  if (KEY) {
    const r = await apiSearch(q, type);
    if (r && r.length) return r;
  }
  return [];
}

// ── Choisir la bonne vidéo ──
const BAD = /\b(live|concert|cover|remix|sped ?up|slowed|reverb|8d|instrumental|karaok[eé]|nightcore|bass ?boost|reaction|r[eé]action|tutorial|lyrics?|paroles|1 ?hour|10 ?hours?|type beat|\d{3} ?hz|fan ?made|edit|mashup|extended|loop)\b/i;
function pickVideo(list, artist, title, clip) {
  const nt = songs.norm(songs.cleanTitle(title)), na = songs.norm(artist).split(' ')[0];
  const scored = list.map((v, i) => {
    const t = songs.norm(v.title), ch = songs.norm(v.channel);
    let s = 10 - i * 0.6; // l'ordre de YouTube compte un peu
    if (!t.includes(nt)) return { v, s: -1 };
    if (na && (t.includes(na) || ch.includes(na))) s += 6; else s -= 6;
    const topic = /\s-\stopic$/i.test(v.channel);
    const isClip = /(official (music )?video|clip officiel|clip|music video|\bmv\b|vid[eé]o officielle)/i.test(v.title);
    const isAudio = topic || /(audio|visuali[sz]er)/i.test(v.title);
    if (clip) { if (isClip) s += 8; if (topic) s -= 4; } else { if (topic) s += 9; else if (isAudio) s += 5; if (isClip) s -= 2; }
    if (BAD.test(v.title) && !BAD.test(title)) s -= 10;
    return { v, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  return scored[0] ? scored[0].v.id : null;
}
// ── Version OFFICIELLE seulement ──
// Avant, on prenait la vidéo qui ressemblait le plus au son, peu importe la chaîne :
// résultat, des uploads de fans, des visualizers maison, des versions 432 Hz…
// Maintenant une vidéo n'est gardée que si elle vient de l'artiste :
//   - sa chaîne (même nom, ou « NomVEVO », « Nom Official »…),
//   - sa chaîne « Nom - Topic » (l'audio officiel envoyé par le label sur YouTube Music),
//   - ou une chaîne avec le badge « artiste vérifié » de YouTube dont le nom correspond.
// Préférence : le clip officiel s'il existe (preferClip), sinon l'audio officiel. Rien d'officiel → rien.
const compact = (s) => songs.norm(s).replace(/\s+/g, '');
function isOfficial(v, artist) {
  const a = compact(songs.cleanArtist(artist).split(/,|&| x | et | feat/i)[0]);
  const raw = String(v.channel || '');
  const c = compact(raw.replace(/\s-\sTopic$/i, ''));
  if (!a || !c) return false;
  if (c === a) return true;                                         // « che », « che - Topic »
  if ([a + 'vevo', a + 'official', 'official' + a, a + 'music', a + 'officiel'].includes(c)) return true;
  if (v.artistBadge && a.length >= 3 && (c.startsWith(a) || c.endsWith(a))) return true;
  return false;
}
function pickOfficial(list, artist, title, preferClip) {
  const nt = songs.norm(songs.cleanTitle(title));
  const scored = list.map((v, i) => {
    if (!isOfficial(v, artist)) return { v, s: -1 };
    const t = songs.norm(v.title);
    if (!t.includes(nt)) return { v, s: -1 };
    if (BAD.test(v.title) && !BAD.test(title)) return { v, s: -1 };    // 432 Hz, sped up, live… sauf si c'est le titre du son
    const topic = /\s-\sTopic$/i.test(v.channel || '');
    const isClip = !topic && /(official (music )?video|clip officiel|clip|music video|\bmv\b|vid[eé]o officielle)/i.test(v.title);
    let s = 20 - i * 0.5;
    if (preferClip) { if (isClip) s += 10; else if (topic) s += 5; }
    else { if (topic) s += 10; else if (!isClip) s += 4; }
    return { v, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  return scored[0] ? scored[0].v : null;
}
// Cherche la version officielle d'un son : d'abord une recherche simple (trouve le clip s'il existe),
// puis la chaîne « Topic » de l'artiste (l'audio officiel) si besoin
async function findOfficial(artist, title, preferClip) {
  const seen = new Set();
  const all = [];
  const add = (list) => { for (const v of list || []) if (!seen.has(v.id)) { seen.add(v.id); all.push(v); } };
  add(await ytSearch(`${artist} ${title}`, 'video'));
  let best = pickOfficial(all, artist, title, preferClip);
  const isClip = (v) => v && !/\s-\sTopic$/i.test(v.channel || '') && /(official|clip|video|vid[eé]o|\bmv\b)/i.test(v.title);
  const good = best && (preferClip ? isClip(best) : /\s-\sTopic$/i.test(best.channel || ''));
  if (!good) {
    add(await ytSearch(`${artist} - Topic ${title}`, 'video'));
    best = pickOfficial(all, artist, title, preferClip) || best;
  }
  return best ? best.id : null;
}

function pickPlaylist(list, artist, album) {
  const na = songs.norm(album), nar = songs.norm(artist).split(' ')[0];
  const scored = list.map((p, i) => {
    const t = songs.norm(p.title);
    if (!t.includes(na)) return { p, s: -1 };
    let s = 10 - i;
    if (/^OLAK5uy_/.test(p.id)) s += 10;                 // playlist officielle d'album (YouTube Music)
    if (/^album\b/i.test(p.title)) s += 4;              // "Album - SPLIT"
    if (nar && (t.includes(nar) || songs.norm(p.channel).includes(nar))) s += 3;
    if (/\b(full album|album complet|playlist|mix)\b/i.test(p.title)) s -= 1;
    return { p, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  return scored[0] ? scored[0].p.id : null;
}

function ytRoutes(db) {
  const router = express.Router();
  router.use(express.json({ limit: '20kb' }));
  const mem = new Map();
  async function cached(key, fn) {
    if (mem.has(key)) return mem.get(key);
    if (db) {
      try { const s = await db.collection('ytcache').doc(sha(key)).get(); if (s.exists) { mem.set(key, s.data().v); return s.data().v; } } catch {}
    }
    const v = await fn();
    if (v) {
      mem.set(key, v);
      if (mem.size > 3000) mem.delete(mem.keys().next().value);
      if (db) db.collection('ytcache').doc(sha(key)).set({ k: key, v, at: Date.now() }).catch(() => {});
    }
    return v;
  }

  // Résultats Deezer : sons ou albums
  const findCache = new Map();
  router.get('/api/find', async (req, res) => {
    const q = clean(req.query.q, 80), type = req.query.type === 'album' ? 'album' : 'track';
    if (q.length < 2) return res.json([]);
    const ck = `${type}|${q.toLowerCase()}`;
    if (findCache.has(ck)) return res.json(findCache.get(ck));
    const j = await getJSON(`https://api.deezer.com/search/${type}?limit=20&q=${encodeURIComponent(q)}`);
    if (!j || !Array.isArray(j.data)) return res.status(502).json({ error: 'Recherche indisponible' });
    const seen = new Set();
    const out = j.data.map((x) => type === 'album'
      ? { id: x.id, title: x.title, artist: x.artist && x.artist.name, artwork: x.cover_medium || x.cover_big, type: x.record_type, tracks: x.nb_tracks }
      : { id: x.id, title: x.title_short || x.title, artist: x.artist && x.artist.name, artwork: x.album && (x.album.cover_medium || x.album.cover_big), album: x.album && x.album.title, duration: x.duration })
      .filter((x) => {
        const k = songs.norm(`${x.artist}|${x.title}`);
        if (seen.has(k)) return false; // versions explicit / clean en double
        seen.add(k);
        return true;
      }).slice(0, 10);
    findCache.set(ck, out);
    if (findCache.size > 500) findCache.delete(findCache.keys().next().value);
    res.json(out);
  });

  // Trouver la vidéo / la playlist YouTube correspondante
  router.post('/api/resolve', async (req, res) => {
    const type = req.body.type === 'album' ? 'album' : 'track';
    const artist = clean(req.body.artist, 80), title = clean(req.body.title, 140);
    if (!artist || !title) return res.status(400).json({ error: 'Il manque le titre' });
    try {
      if (type === 'track') {
        const clip = !!req.body.clip;
        // (clés « v2| » : les anciens choix, parfois des uploads de fans, ne sont plus réutilisés)
        const id = await cached(`v2|${clip ? 'clip' : 'audio'}|${songs.norm(artist)}|${songs.norm(title)}`, () => findOfficial(artist, title, clip));
        return id ? res.json({ videoId: id }) : res.status(404).json({ error: 'Pas de version officielle sur YouTube' });
      }
      // Album : on part TOUJOURS de la vraie tracklist (Deezer), puis on trouve chaque titre sur YouTube,
      // dans l'ordre. Avant, on prenait une playlist YouTube dont le titre contenait le nom de l'album :
      // pour « Ateyaba » de Joke (= son vrai nom), ça tombait sur des best-of. Plus jamais.
      const deezerId = Number(req.body.deezerId) || 0;
      let tracks = [];
      if (deezerId) {
        const dz = await getJSON(`https://api.deezer.com/album/${deezerId}/tracks?limit=40`);
        tracks = (dz && Array.isArray(dz.data) ? dz.data : []).slice(0, 30);
      }
      if (!tracks.length) {
        // Pas de tracklist : seulement une playlist d'album OFFICIELLE (YouTube Music, id OLAK…)
        const list = await cached(`p2|${songs.norm(artist)}|${songs.norm(title)}`, async () => {
          const id = pickPlaylist(await ytSearch(`${artist} ${title} album`, 'playlist'), artist, title);
          return id && /^OLAK5uy_/.test(id) ? id : null;
        });
        if (list) return res.json({ list });
        return res.status(404).json({ error: 'Album pas trouvé' });
      }
      const ids = [];
      for (let i = 0; i < tracks.length; i += 4) {
        const part = await Promise.all(tracks.slice(i, i + 4).map((t) => {
          const ta = (t.artist && t.artist.name) || artist, tt = t.title_short || t.title;
          // Album : le clip officiel si le son en a un, sinon l'audio officiel de l'artiste
          return cached(`v2|clip|${songs.norm(ta)}|${songs.norm(tt)}`, () => findOfficial(ta, tt, true));
        }));
        ids.push(...part);
      }
      const videos = ids.filter(Boolean);
      if (!videos.length) return res.status(404).json({ error: 'Album pas trouvé sur YouTube' });
      res.json({ videos, missing: tracks.length - videos.length });
    } catch (e) {
      console.warn('Recherche YouTube impossible :', e.message);
      res.status(502).json({ error: 'Recherche indisponible' });
    }
  });
  return router;
}

module.exports = { ytRoutes, pickVideo, pickPlaylist, pageSearch, findOfficial };
