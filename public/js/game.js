// ─────────────────────────────────────────────────────────────
//  Mode jeu « À qui est ce son ? » — l'écran
//  lobby (chacun apporte ses sons) → rounds (extrait + vote) → révélation → fin (podium)
//  Utilise ce que room.js fournit : socket, state, meId, clock, avatarHTML, toast, esc…
// ─────────────────────────────────────────────────────────────
(function () {
  const $g = (s) => document.querySelector(s);
  let gme = { sources: [], owner: false, myVote: null };
  let picks = new Set(), lastRoundKey = null, built = '', audio = null, nextAudio = null, audioKey = null, soundBlocked = false, tick = null;

  socket.on('game:me', (m) => { gme = m || gme; draw(); });
  socket.on('connect', () => setTimeout(() => socket.emit('game:me?'), 500));

  const G = () => state && state.game;
  const fmtPts = (n) => (n > 0 ? `+${n}` : String(n));
  const playerById = (id) => (G()?.players || []).find((p) => p.id === id) || (state.members || []).find((m) => m.id === id) || { name: '?' };

  // ── Son : l'extrait part pile au top départ, pour tout le monde ──
  function syncAudio() {
    const g = G();
    const c = g && g.current;
    const want = g && g.phase === 'round' && c ? c.preview : null;
    if (!want) { if (audio) { audio.pause(); } audioKey = null; preloadNext(); return; }
    if (audioKey !== want) {
      if (audio) audio.pause();
      audio = nextAudio && nextAudio.src === want ? nextAudio : new Audio(want);
      nextAudio = null;
      audio.preload = 'auto';
      audioKey = want;
      const delay = c.startAt - clock.now();
      clearTimeout(audio._t);
      const go = () => {
        if (audioKey !== want) return;
        const late = Math.max(0, (clock.now() - c.startAt) / 1000);
        try { audio.currentTime = Math.min(late, 25); } catch {}
        audio.play().then(() => { soundBlocked = false; draw(); }).catch(() => { soundBlocked = true; draw(); });
      };
      if (delay > 0) audio._t = setTimeout(go, delay); else go();
    }
    // Fin de l'extrait
    if (audio && clock.now() > c.endsAt) audio.pause();
  }
  function preloadNext() {
    const g = G();
    if (g && g.nextPreview && (!nextAudio || nextAudio.src !== g.nextPreview)) { nextAudio = new Audio(g.nextPreview); nextAudio.preload = 'auto'; }
  }

  // ── Écrans ──
  function lobbyHTML(g) {
    const ready = g.players.filter((p) => p.count > 0 && p.online).length;
    const meP = g.players.find((p) => p.id === meId);
    return `
      <header class="g-head"><small>Jeu</small><h1>À qui est ce son ?</h1>
        <p>Chacun apporte ses sons. À chaque round, un extrait : devine à qui il est.</p></header>
      <section class="g-card">
        <h2>Tes sons <span class="g-count">${meP ? meP.count : 0}</span></h2>
        <form class="g-import" id="g-import" autocomplete="off">
          <input class="field" id="g-url" placeholder="Lien de playlist : Spotify, Deezer, Apple Music, YouTube">
          <button class="btn" type="submit" id="g-import-btn">Importer</button>
        </form>
        <div class="g-search">
          <input class="field" id="g-q" placeholder="… ou ajoute des sons un par un" autocomplete="off">
          <div class="g-results" id="g-results"></div>
        </div>
        <div class="g-sources">${gme.sources.map((s) => `
          <div class="g-source"><span class="g-plat">${esc(s.platform)}</span><b>${esc(s.label)}</b><small>${s.count} son${s.count > 1 ? 's' : ''}</small>
            <button type="button" class="g-x" data-src="${esc(s.id)}" aria-label="Retirer">×</button></div>`).join('')}</div>
        <p class="g-note">Les autres ne voient que ton nombre de sons, jamais lesquels.</p>
      </section>
      <section class="g-card">
        <h2>Joueurs</h2>
        <div class="g-players">${g.players.filter((p) => p.online).map((p) => `
          <div class="g-player${p.count ? ' ready' : ''}">${avatarHTML(p)}<b>${esc(p.name)}</b><small>${p.count ? `${p.count} sons` : 'pas encore de sons'}</small></div>`).join('')}</div>
      </section>
      <div class="g-actions">
        ${isChef()
          ? `<button class="btn" id="g-start" ${ready < 2 ? 'disabled' : ''}>Lancer la partie</button>
             <span class="g-settings">${g.rounds} rounds · extraits de ${g.clip} s · <button class="link-btn" id="g-tune">changer</button></span>
             ${ready < 2 ? '<p class="g-note">Il faut au moins 2 joueurs avec des sons.</p>' : ''}`
          : `<p class="g-wait">${ready < 2 ? 'Il faut au moins 2 joueurs avec des sons' : 'Le chef va lancer la partie'}</p>`}
      </div>`;
  }

  function roundHTML(g) {
    const c = g.current;
    const before = clock.now() < c.startAt;
    const voted = !!gme.myVote;
    const others = g.players.filter((p) => p.online && p.id !== meId);
    return `
      <div class="g-top"><span>Round ${g.round}/${g.rounds}</span><span class="g-voted">${g.players.filter((p) => p.voted).length} vote${g.players.filter((p) => p.voted).length > 1 ? 's' : ''}</span></div>
      <div class="g-disc">
        ${c.artwork ? `<img class="g-art blur" src="${esc(c.artwork)}" alt="">` : '<div class="g-art blur"></div>'}
        <div class="g-count-down" id="g-cd">${before ? Math.ceil((c.startAt - clock.now()) / 1000) : ''}</div>
      </div>
      <div class="g-bar"><i id="g-fill"></i></div>
      ${soundBlocked ? '<button class="btn small g-sound" id="g-sound">Touche pour activer le son</button>' : ''}
      ${gme.owner
        ? `<div class="g-owner"><b>C'est ton son 🤫</b><small>Fais genre. Si personne ne te trouve : +75</small></div>`
        : `<p class="g-ask">${voted ? 'Vote envoyé' : 'À qui est ce son ? (un ou plusieurs)'}</p>
           <div class="g-choices">${others.map((p) => `
             <button type="button" class="g-choice${(voted ? gme.myVote.includes(p.id) : picks.has(p.id)) ? ' on' : ''}" data-pick="${esc(p.id)}" ${voted ? 'disabled' : ''}>${avatarHTML(p)}<span>${esc(p.name)}</span></button>`).join('')}</div>
           ${voted ? '' : `<button class="btn" id="g-vote" ${picks.size ? '' : 'disabled'}>Valider</button>`}`}
      ${isChef() ? '<button class="link-btn g-skip" id="g-skip">Révéler maintenant</button>' : ''}`;
  }

  function revealHTML(g) {
    const c = g.current;
    const owners = c.owners.map(playerById);
    const res = new Map((c.results || []).map((r) => [r.id, r]));
    return `
      <div class="g-top"><span>Round ${g.round}/${g.rounds}</span></div>
      <div class="g-reveal">
        ${c.artwork ? `<img class="g-art" src="${esc(c.artwork)}" alt="">` : '<div class="g-art"></div>'}
        <div class="g-song"><b>${esc(c.title)}</b><span>${esc(c.artist)}</span></div>
      </div>
      <p class="g-was">C'était ${owners.length > 1 ? 'à' : 'le son de'}</p>
      <div class="g-owners">${owners.map((o) => `<div class="g-owner-chip">${avatarHTML(o)}<b>${esc(o.name)}</b>${(c.traps || []).includes(o.id) ? '<small>Son piège +75</small>' : ''}</div>`).join('')}</div>
      <div class="g-score">${g.players.map((p, i) => {
        const r = res.get(p.id);
        return `<div class="g-row"><span class="g-rank">${i + 1}</span>${avatarHTML(p)}<b>${esc(p.name)}</b>
          ${r ? `<span class="g-picks">${r.picks.map((id) => `<i class="${c.owners.includes(id) ? 'ok' : 'ko'}">${esc(playerById(id).name)}</i>`).join('')}</span><span class="g-gain ${r.gained >= 0 ? 'up' : 'down'}">${fmtPts(r.gained)}</span>` : '<span class="g-picks"></span><span class="g-gain"></span>'}
          <span class="g-pts">${p.score}</span></div>`;
      }).join('')}</div>
      <div class="g-next"><span id="g-next-in"></span>${isChef() ? '<button class="btn small" id="g-next">Suivant</button>' : ''}</div>`;
  }

  function endHTML(g) {
    const e = g.end || {};
    const pod = e.podium || [];
    const place = (p, n) => (p ? `<div class="pod pod-${n}"><span class="pod-art g-pod-av">${avatarHTML(p)}</span><b>${esc(p.name)}</b><small>${p.score} pts</small><div class="pod-step"><span>${n}</span></div></div>` : '');
    const stat = (s, label, fmt) => (s ? `<div class="g-stat"><small>${label}</small><b>${esc(s.name)}</b><span>${fmt(s.value)}</span></div>` : '');
    return `
      <header class="g-head"><small>Fin de la partie</small><h1>${pod[0] ? `${esc(pod[0].name)} gagne` : 'Fin'}</h1></header>
      <div class="podium">${place(pod[1], 2)}${place(pod[0], 1)}${place(pod[2], 3)}</div>
      <div class="g-stats">
        ${stat(e.sharp, 'Connaît le mieux les autres', (v) => `${v} sans faute`)}
        ${stat(e.hidden, 'Sons les mieux cachés', (v) => `${v} piège${v > 1 ? 's' : ''}`)}
        ${stat(e.open, 'Le plus prévisible', (v) => `trouvé ${Math.round(v * 100)} % du temps`)}
      </div>
      <section class="g-card"><h2>Les sons</h2><ol class="g-history">${(e.history || []).map((h) => `
        <li>${h.artwork ? `<img src="${esc(h.artwork)}" alt="">` : '<span></span>'}<div><b>${esc(h.title)}</b><small>${esc(h.artist)}</small></div>
          <span class="g-hist-owners">${h.owners.map((id) => esc(playerById(id).name)).join(', ')}</span></li>`).join('')}</ol></section>
      <div class="g-actions">${isChef() ? '<button class="btn" id="g-again">Rejouer</button>' : '<p class="g-wait">Le chef peut relancer une partie</p>'}
        <button class="link-btn" id="g-leave">Quitter</button></div>`;
  }

  // Dessine l'écran (sans tout refaire si rien n'a changé, pour ne pas casser la saisie)
  function draw() {
    const g = G();
    const on = !!g && joined && isGame();
    $g('#game').classList.toggle('hidden', !on);
    if (!on) { if (audio) audio.pause(); return; }
    const roundKey = `${g.phase}|${g.round}`;
    if (roundKey !== lastRoundKey) { picks = new Set(); lastRoundKey = roundKey; }
    // En lobby, on ne réécrit pas les champs en cours de saisie
    const html = g.phase === 'lobby' ? lobbyHTML(g) : g.phase === 'round' ? roundHTML(g) : g.phase === 'reveal' ? revealHTML(g) : endHTML(g);
    if (g.phase === 'lobby' && built.startsWith('lobby')) {
      const keep = { url: $g('#g-url')?.value, q: $g('#g-q')?.value, res: $g('#g-results')?.innerHTML, focus: document.activeElement?.id };
      if (built !== 'lobby' + html) {
        $g('#game-inner').innerHTML = html;
        if (keep.url) $g('#g-url').value = keep.url;
        if (keep.q) { $g('#g-q').value = keep.q; $g('#g-results').innerHTML = keep.res || ''; }
        if (keep.focus && $g('#' + keep.focus)) $g('#' + keep.focus).focus();
      }
    } else if (built !== g.phase + html) {
      $g('#game-inner').innerHTML = html;
    }
    built = g.phase + html;
    syncAudio();
    if (g.preparing && g.phase === 'lobby') $g('#game-inner').insertAdjacentHTML('beforeend', '<p class="g-wait">Préparation du premier son…</p>');
  }
  window.renderGame = draw;

  // Petite animation : décompte, barre de l'extrait, temps avant le round suivant
  function frame() {
    const g = G();
    if (g && isGame()) {
      if (g.phase === 'round' && g.current) {
        const c = g.current, now = clock.now();
        const cd = $g('#g-cd');
        if (cd) cd.textContent = now < c.startAt ? Math.ceil((c.startAt - now) / 1000) : '';
        const f = $g('#g-fill');
        if (f) f.style.width = `${Math.max(0, Math.min(100, ((now - c.startAt) / (c.endsAt - c.startAt)) * 100))}%`;
        if (audio && now > c.endsAt) audio.pause();
      }
      if (g.phase === 'reveal' && g.current && g.current.nextAt) {
        const n = $g('#g-next-in');
        if (n) n.textContent = `${g.round >= g.rounds ? 'Résultats' : 'Round suivant'} dans ${Math.max(0, Math.ceil((g.current.nextAt - clock.now()) / 1000))} s`;
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ── Actions ──
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'g-import') return;
    e.preventDefault();
    const url = $g('#g-url').value.trim();
    if (!url) return;
    const b = $g('#g-import-btn');
    b.disabled = true; b.textContent = '…';
    socket.emit('game:import', { url }, (r) => {
      const bb = $g('#g-import-btn');
      if (bb) { bb.disabled = false; bb.textContent = 'Importer'; }
      if (!r || r.error) return toast((r && r.error) || 'Impossible');
      toast(`${r.label} : ${r.added} sons`);
      const u = $g('#g-url'); if (u) u.value = '';
    });
  });
  let qt = null, results = [];
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'g-q') return;
    clearTimeout(qt);
    const q = e.target.value.trim();
    if (q.length < 2) { $g('#g-results').innerHTML = ''; return; }
    qt = setTimeout(async () => {
      try { const r = await fetch(`/api/find?type=track&q=${encodeURIComponent(q)}`); results = r.ok ? await r.json() : []; } catch { results = []; }
      const box = $g('#g-results');
      if (!box) return;
      box.innerHTML = results.length ? results.slice(0, 6).map((x, i) => `
        <button type="button" class="find-row" data-gi="${i}"><span class="q-art">${x.artwork ? `<img src="${esc(x.artwork)}" alt="">` : ''}</span>
          <span class="q-text"><span class="q-title">${esc(x.title)}</span><span class="q-author">${esc(x.artist)}</span></span><span class="find-add">+</span></button>`).join('')
        : '<p class="finder-hint">Rien trouvé</p>';
    }, 260);
  });
  document.addEventListener('click', (e) => {
    const t = e.target;
    const row = t.closest('[data-gi]');
    if (row) {
      const x = results[+row.dataset.gi];
      socket.emit('game:addSong', { title: x.title, artist: x.artist }, (r) => {
        if (r && r.error) return toast(r.error);
        row.querySelector('.find-add').textContent = '✓'; row.classList.add('done');
      });
      return;
    }
    const src = t.closest('[data-src]');
    if (src) return socket.emit('game:removeSource', { id: src.dataset.src });
    const pk = t.closest('[data-pick]');
    if (pk && !gme.myVote) {
      const id = pk.dataset.pick;
      picks.has(id) ? picks.delete(id) : picks.add(id);
      pk.classList.toggle('on', picks.has(id));
      const v = $g('#g-vote'); if (v) v.disabled = !picks.size;
      return;
    }
    if (t.closest('#g-vote') && picks.size) { socket.emit('game:vote', { picks: [...picks] }); gme.myVote = [...picks]; draw(); return; }
    if (t.closest('#g-start')) return socket.emit('game:start', {}, (r) => r && r.error && toast(r.error));
    if (t.closest('#g-tune')) return openSettings();
    if (t.closest('#g-next') || t.closest('#g-skip')) return socket.emit('game:next');
    if (t.closest('#g-again')) return socket.emit('game:lobby');
    if (t.closest('#g-leave')) { location.href = '/'; return; }
    if (t.closest('#g-sound') && audio) { audio.play().then(() => { soundBlocked = false; draw(); }).catch(() => {}); }
  });
})();
