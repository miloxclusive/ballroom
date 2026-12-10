// ─────────────────────────────────────────────────────────────
//  Mode jeu « À qui est ce son ? » — l'écran
//  lobby (chacun apporte ses sons) → rounds (extrait + vote) → révélation → fin (podium)
//  Son entier : lu par un lecteur YouTube caché (current.videoId) au lieu de l'extrait Deezer.
//  Vote à la fin : on écoute sans voter, 3-2-1, puis tout le monde vote en même temps.
//  Utilise ce que room.js fournit : socket, state, meId, clock, avatarHTML, toast, esc…
// ─────────────────────────────────────────────────────────────
(function () {
  const $g = (s) => document.querySelector(s);
  let gme = { sources: [], owner: false, myVote: null };
  const keep300 = new Set(); // playlists Apple où le joueur a choisi de garder les 300 premiers sons
  let shortcutUrl = '';
  fetch('/api/config').then((r) => r.json()).then((c) => { shortcutUrl = c.shortcut || ''; }).catch(() => {});
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const spHelp = new Set();                                  // aide « Tout importer » Spotify ouverte
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  let lastStage = null;
  let picks = new Set(), lastRoundKey = null, built = '', audio = null, nextAudio = null, audioKey = null, soundBlocked = false, tick = null;

  socket.on('game:me', (m) => { gme = m || gme; draw(); });
  socket.on('connect', () => setTimeout(() => socket.emit('game:me?'), 500));

  const G = () => state && state.game;
  const fmtPts = (n) => (n > 0 ? `+${n}` : String(n));
  const playerById = (id) => (G()?.players || []).find((p) => p.id === id) || (state.members || []).find((m) => m.id === id) || { name: '?' };

  // ── Son entier : lecteur YouTube caché, lancé pile au top départ ──
  let yt = null, ytReady = false, ytKey = null, ytTimer = null;
  function ytEnsure(cb) {
    if (yt && ytReady) return cb();
    if (!window.YT || !YT.Player) return setTimeout(() => ytEnsure(cb), 300);
    if (!yt) {
      const host = document.createElement('div');
      host.id = 'g-yt';
      host.className = 'g-yt';
      document.body.appendChild(host);
      yt = new YT.Player('g-yt', {
        width: 1, height: 1,
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, rel: 0 },
        events: { onReady: () => { ytReady = true; cb(); } },
      });
    }
  }
  function ytStop() { clearTimeout(ytTimer); if (yt && ytReady) try { yt.pauseVideo(); } catch {} ytKey = null; }
  function syncVideo(c) {
    if (ytKey === c.videoId + c.startAt) {
      if (clock.now() > c.endsAt && yt && ytReady) try { yt.pauseVideo(); } catch {}
      return;
    }
    ytKey = c.videoId + c.startAt;
    ytEnsure(() => {
      if (ytKey !== c.videoId + c.startAt) return;
      try { yt.cueVideoById({ videoId: c.videoId, startSeconds: 0 }); } catch {}
      const go = () => {
        if (ytKey !== c.videoId + c.startAt || clock.now() > c.endsAt) return;
        try { yt.seekTo(Math.max(0, (clock.now() - c.startAt) / 1000), true); yt.playVideo(); } catch {}
        // Le navigateur a bloqué le son ? (pas de geste récent) → bouton « Activer le son »
        setTimeout(() => {
          const st = yt && yt.getPlayerState ? yt.getPlayerState() : -1;
          const was = soundBlocked;
          soundBlocked = st !== 1 && st !== 3 && clock.now() < c.endsAt;
          if (was !== soundBlocked) { built = ''; draw(); }
        }, 1800);
      };
      clearTimeout(ytTimer);
      const delay = c.startAt - clock.now();
      if (delay > 0) ytTimer = setTimeout(go, delay); else go();
    });
  }

  // ── Son : l'extrait part pile au top départ, pour tout le monde ──
  function syncAudio() {
    const g = G();
    const c = g && g.current;
    if (g && g.phase === 'round' && c && c.videoId) { if (audio) audio.pause(); audioKey = null; return syncVideo(c); }
    ytStop();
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

  // ── Importer toute une playlist Apple Music : 3 étapes, une à la fois ──
  // Le « ? » de chaque étape déplie l'explication, pour garder l'écran épuré.
  let apStep = 0, apHelp = false;
  const AP = [
    { title: 'Ajoute le raccourci', sub: 'Une seule fois.',
      help: 'Un raccourci, c’est une petite automatisation d’Apple. Celui-ci lit les titres et les artistes de la playlist que tu choisis, puis les copie. Rien d’autre. Apple te montre ce qu’il fait avant que tu l’ajoutes.',
      action: () => (shortcutUrl ? `<a class="btn ap-cta" id="ap-add" href="${esc(shortcutUrl)}" target="_blank" rel="noopener">Ajouter « Ballroom »</a>`
        : '<button class="btn ap-cta" disabled>Bientôt disponible</button>'),
      skip: 'Déjà ajouté' },
    { title: 'Choisis ta playlist', sub: 'Le raccourci la copie.',
      help: 'Touche « Lancer » : l’app Raccourcis s’ouvre et te demande quelle playlist prendre. Quand c’est copié, une notification s’affiche. Reviens ensuite ici (en haut à gauche de l’écran : ‹ Safari).',
      action: () => '<a class="btn ap-cta" id="ap-run" href="shortcuts://run-shortcut?name=Ballroom">Lancer</a>',
      skip: 'C’est copié' },
    { title: 'Colle-la ici', sub: 'Et c’est tout.',
      help: 'Touche « Coller ». Ton téléphone demande l’autorisation : touche le petit « Coller » qui apparaît. Si rien ne se passe, maintiens ton doigt dans la zone qui s’affiche puis choisis « Coller ».',
      action: () => '<button class="btn ap-cta" id="ap-paste" type="button">Coller</button><textarea class="field hidden" id="apple-text" rows="2" placeholder="Maintiens ici puis Coller"></textarea>' },
  ];
  function drawAp() {
    const box = $g('#ap');
    if (!box) return;
    const st = AP[apStep];
    box.classList.toggle('help', apHelp);
    box.innerHTML = `
      <div class="ap-top">
        <div class="ap-dots">${AP.map((_, i) => `<button type="button" class="ap-dot${i === apStep ? ' on' : i < apStep ? ' done' : ''}" data-ap-go="${i}" aria-label="Étape ${i + 1}"></button>`).join('')}</div>
        <button type="button" class="ap-q" data-ap-help aria-label="Aide">?</button>
      </div>
      <div class="ap-step" key="${apStep}">
        <span class="ap-n">${apStep + 1}</span>
        <h3 class="ap-title">${st.title}</h3>
        <p class="ap-sub">${st.sub}</p>
        <div class="ap-help"><p>${st.help}</p></div>
        <div class="ap-act">${st.action()}</div>
        ${st.skip ? `<button type="button" class="ap-skip" data-ap-go="${apStep + 1}">${st.skip} →</button>` : ''}
      </div>`;
  }

  // ── Écrans ── (peu de mots : chaque écran dit une seule chose)

  function tuneLabel(g) {
    const bits = [`${g.rounds} sons`, g.clip ? `extraits de ${g.clip} s` : 'en entier'];
    if (g.voteAt === 'end') bits.push('vote à la fin');
    if (!g.bonus) bits.push('sans bonus');
    return bits.join(', ');
  }
  // Où en est le round : écoute, 3-2-1 avant le vote, vote
  function stage(c, now = clock.now()) {
    if (now < c.startAt) return 'start';
    if (now < c.voteAt) return now < c.endsAt ? 'listen' : 'count';
    return 'vote';
  }

  function lobbyHTML(g) {
    const ready = g.players.filter((p) => p.count > 0 && p.online).length;
    const mine = (g.players.find((p) => p.id === meId) || {}).count || 0;
    return `
      <h1 class="g-title">Guess Who?</h1>
      <button class="g-rules-btn" id="g-rules" type="button">Règles</button>
      <div class="g-mine">${mine}</div>
      <p class="g-mine-label">${mine ? `son${mine > 1 ? 's' : ''} · secret${mine > 1 ? 's' : ''}` : 'Ajoute tes sons'}</p>
      <form class="g-add" id="g-add" autocomplete="off">
        <div class="g-field">
          <input class="field" id="g-q" placeholder="Colle une playlist ou cherche un son">
          <button class="g-go-link" id="g-go-link" type="submit" hidden>Importer</button>
        </div>
        <div class="g-results" id="g-results"></div>
      </form>
      ${gme.sources.length ? `<div class="g-chips">${gme.sources.map((s) => `
        <span class="g-chip" title="${esc(s.platform)}${s.partial ? ` ne montre que les ${s.count} premiers sons` : ''}"><span>${esc(s.id === 'hand' ? 'Ajoutés à la main' : s.label)}</span><b>${s.count}${s.partial ? '+' : ''}</b><button type="button" data-src="${esc(s.id)}" aria-label="Retirer">×</button></span>`).join('')}</div>` : ''}
      ${gme.sources.filter((s) => s.partial && !keep300.has(s.id)).map((s) => `
        <div class="g-limit">
          <p><b>${esc(s.label)}</b> : ${esc(s.platform)} ne donne que les ${s.count} premiers sons.</p>
          <div><button class="g-ghost" type="button" data-keep="${esc(s.id)}">Garder ${s.count}</button><button class="btn small" type="button" ${s.platform === 'Spotify' ? `data-sp-all="${esc(s.id)}"` : 'id="g-apple-all"'}>Tout importer</button></div>
          ${s.platform === 'Spotify' && spHelp.has(s.id) ? `
          <ol class="g-sp-help">
            <li><span>Sur ton ordi, ouvre la playlist dans l’app Spotify</span></li>
            <li><span>Clique sur un son, puis <b>${mac ? 'Cmd' : 'Ctrl'} + A</b> et <b>${mac ? 'Cmd' : 'Ctrl'} + C</b></span></li>
            <li><span>Reviens ici et colle dans le champ (<b>${mac ? 'Cmd' : 'Ctrl'} + V</b>)</span></li>
          </ol>` : ''}
        </div>`).join('')}
      <div class="g-crowd">${g.players.filter((p) => p.online).map((p) => `
        <div class="g-face${p.count ? ' ready' : ''}" title="${esc(p.name)}${p.count ? '' : ' · pas encore de sons'}">${avatarHTML(p)}<small>${esc(p.name)}</small></div>`).join('')}</div>
      <div class="g-cta">
        ${isChef()
          ? `<button class="btn" id="g-start" ${ready < 2 ? 'disabled' : ''}>${ready < 2 ? 'En attente des joueurs' : 'Lancer'}</button>
             <button class="g-tune" id="g-tune" type="button">${tuneLabel(g)}</button>`
          : `<p class="g-wait">${ready < 2 ? 'En attente des joueurs' : 'Le chef va lancer'}</p>`}
      </div>`;
  }

  function roundHTML(g) {
    const c = g.current;
    const st = stage(c);
    const before = st === 'start';
    const canVote = st === 'vote';
    const sent = !!gme.myVote;
    const chosen = sent ? new Set(gme.myVote) : picks;
    const others = g.players.filter((p) => p.online && p.id !== meId);
    return `
      <div class="g-round">${g.round} / ${g.rounds}</div>
      <div class="g-disc">
        ${c.artwork ? `<img class="g-art blur" src="${esc(c.artwork)}" alt="">` : '<div class="g-art blur"></div>'}
        <div class="g-cd" id="g-cd">${before ? Math.ceil((c.startAt - clock.now()) / 1000) : st === 'count' ? Math.ceil((c.voteAt - clock.now()) / 1000) : ''}</div>
      </div>
      <div class="g-clipbar${canVote && g.voteAt === 'end' ? ' vote' : ''}"><i id="g-ring"></i></div>
      ${soundBlocked ? '<button class="btn small g-sound" id="g-sound">Activer le son</button>' : ''}
      ${gme.owner
        ? `<div class="g-secret"><b>C’est le tien.</b><small>Chut.</small></div>`
        : !canVote && g.voteAt === 'end'
          ? `<div class="g-listen"><span class="g-eq"><i></i><i></i><i></i><i></i></span><p>${st === 'count' ? 'Prépare-toi à voter' : 'Écoute bien, le vote ouvre à la fin du son'}</p></div>`
        : `<div class="g-pick${sent ? ' sent' : ''}${g.voteAt === 'end' ? ' all-at-once' : ''}">${others.map((p) => `
             <button type="button" class="g-who${chosen.has(p.id) ? ' on' : ''}" data-pick="${esc(p.id)}" ${sent ? 'disabled' : ''}>${avatarHTML(p)}<span>${esc(p.name)}</span></button>`).join('')}</div>
           <p class="g-hint">${sent ? 'Envoyé' : picks.size ? '' : 'Un ou plusieurs'}</p>
           ${sent ? '' : `<button class="btn g-go" id="g-vote" ${picks.size ? '' : 'hidden'}>Valider</button>`}`}
      ${isChef() ? `<button class="g-ghost" id="g-skip" type="button">${g.voteAt === 'end' && !canVote && st !== 'count' ? 'Passer au vote' : 'Révéler'}</button>` : ''}`;
  }

  function revealHTML(g) {
    const c = g.current;
    const owners = c.owners.map(playerById);
    const res = new Map((c.results || []).map((r) => [r.id, r]));
    return `
      <div class="g-round">${g.round} / ${g.rounds}</div>
      <div class="g-reveal-art">${c.artwork ? `<img class="g-art" src="${esc(c.artwork)}" alt="">` : '<div class="g-art"></div>'}</div>
      <div class="g-song"><b>${esc(c.title)}</b><span>${esc(c.artist)}</span></div>
      <div class="g-owners">${owners.map((o) => `<span class="g-owner">${avatarHTML(o)}${esc(o.name)}${g.bonus && (c.traps || []).includes(o.id) ? '<em>piège +75</em>' : ''}</span>`).join('')}</div>
      <div class="g-board">${g.players.map((p, i) => {
        const r = res.get(p.id);
        const d = r ? r.gained : g.bonus && (c.traps || []).includes(p.id) ? 75 : null;
        return `<div class="g-line${p.id === meId ? ' me' : ''}" style="--i:${i}">${avatarHTML(p)}<b>${esc(p.name)}</b>
          <span class="g-delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d == null ? '' : fmtPts(d)}</span><span class="g-total">${p.score}</span></div>`;
      }).join('')}</div>
      <div class="g-timer"><i id="g-timer"></i></div>
      ${isChef() ? '<button class="g-ghost g-next" id="g-next" type="button">Suivant</button>' : ''}`;
  }

  function endHTML(g) {
    const e = g.end || {};
    const pod = e.podium || [];
    const place = (p, n) => (p ? `<div class="pod pod-${n}"><span class="pod-art g-pod-av">${avatarHTML(p)}</span><b>${esc(p.name)}</b><small>${p.score}</small><div class="pod-step"><span>${n}</span></div></div>` : '');
    const fact = (s, label, fmt) => (s ? `<div class="g-fact"><span>${label}</span><b>${esc(s.name)} · ${fmt(s.value)}</b></div>` : '');
    return `
      <div class="g-win"><small>Gagnant</small><h1 class="g-title">${pod[0] ? esc(pod[0].name) : '—'}</h1></div>
      <div class="podium">${place(pod[1], 2)}${place(pod[0], 1)}${place(pod[2], 3)}</div>
      <div class="g-facts">
        ${fact(e.sharp, 'Connaît le mieux les autres', (v) => `${v} sans faute`)}
        ${fact(e.hidden, 'Le mieux caché', (v) => `${v} piège${v > 1 ? 's' : ''}`)}
        ${fact(e.open, 'Le plus prévisible', (v) => `${Math.round(v * 100)} %`)}
      </div>
      <button class="g-ghost g-more" id="g-more" type="button">Voir les sons</button>
      <ol class="g-history hidden" id="g-history">${(e.history || []).map((h) => `
        <li>${h.artwork ? `<img src="${esc(h.artwork)}" alt="">` : '<i></i>'}<div><b>${esc(h.title)}</b><small>${esc(h.artist)}</small></div>
          <em>${h.owners.map((id) => esc(playerById(id).name)).join(', ')}</em></li>`).join('')}</ol>
      <div class="g-end-cta">${isChef() ? '<button class="btn" id="g-again">Rejouer</button>' : '<p class="g-wait">Le chef peut relancer</p>'}
        <button class="g-ghost" id="g-leave" type="button" style="padding-top:0">Quitter</button></div>`;
  }

  // Dessine l'écran (sans tout refaire si rien n'a changé, pour ne pas casser la saisie)
  function draw() {
    const g = G();
    const on = !!g && joined && isGame();
    $g('#game').classList.toggle('hidden', !on);
    if (!on) { if (audio) audio.pause(); ytStop(); return; }
    document.body.classList.toggle('gw-nobonus', g.bonus === false);
    const roundKey = `${g.phase}|${g.round}`;
    if (roundKey !== lastRoundKey) { picks = new Set(); lastRoundKey = roundKey; }
    // En lobby, on ne réécrit pas les champs en cours de saisie
    const html = g.phase === 'lobby' ? lobbyHTML(g) : g.phase === 'round' ? roundHTML(g) : g.phase === 'reveal' ? revealHTML(g) : endHTML(g);
    if (g.phase === 'lobby' && built.startsWith('lobby')) {
      const keep = { q: $g('#g-q')?.value, res: $g('#g-results')?.innerHTML, focus: document.activeElement?.id };
      if (built !== 'lobby' + html) {
        $g('#game-inner').innerHTML = html;
        if (keep.q) { $g('#g-q').value = keep.q; $g('#g-results').innerHTML = keep.res || ''; }
        if (keep.focus && $g('#' + keep.focus)) $g('#' + keep.focus).focus();
      }
    } else if (built !== g.phase + html) {
      $g('#game-inner').innerHTML = html;
    }
    built = g.phase + html;
    syncAudio();
    if (g.preparing && g.phase === 'lobby' && !$g('#g-prep')) $g('#game-inner').insertAdjacentHTML('beforeend', '<p class="g-wait" id="g-prep">…</p>');
  }
  window.renderGame = draw;

  // Petite animation : décompte, barre de l'extrait, temps avant le round suivant
  function frame() {
    const g = G();
    if (g && isGame()) {
      if (g.phase === 'round' && g.current) {
        const c = g.current, now = clock.now();
        const st = stage(c, now);
        // Changement d'étape (écoute → 3-2-1 → vote) : on redessine
        if (st !== lastStage) { lastStage = st; built = ''; draw(); }
        const cd = $g('#g-cd');
        const n = st === 'start' ? Math.ceil((c.startAt - now) / 1000) : st === 'count' ? Math.ceil((c.voteAt - now) / 1000) : '';
        if (cd && cd.textContent !== String(n)) {
          cd.textContent = n;
          // Chaque chiffre arrive puis s'efface (sauf si l'utilisateur a réduit les animations)
          if (n !== '' && cd.animate && !reduceMotion.matches) cd.animate(
            [{ opacity: 0, transform: 'scale(1.35)' }, { opacity: 1, transform: 'scale(1)', offset: .25 }, { opacity: .9, transform: 'scale(.96)', offset: .8 }, { opacity: 0, transform: 'scale(.9)' }],
            { duration: 1000, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
        const ring = $g('#g-ring');
        const [a, b] = st === 'vote' && g.voteAt === 'end' ? [c.voteAt, c.voteEnds] : [c.startAt, c.endsAt];
        if (ring) ring.style.width = `${Math.max(0, Math.min(100, ((now - a) / (b - a)) * 100))}%`;
        if (audio && now > c.endsAt) audio.pause();
        if (yt && ytReady && now > c.endsAt + 200 && ytKey) { try { yt.pauseVideo(); } catch {} }
      } else lastStage = null;
      if (g.phase === 'reveal' && g.current && g.current.nextAt) {
        const t = $g('#g-timer');
        if (t) t.style.width = `${Math.max(0, Math.min(100, 100 - ((g.current.nextAt - clock.now()) / 9000) * 100))}%`;
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ── Actions ──
  const isUrl = (v) => /^https?:\/\//i.test(v) || /(spotify|deezer|youtu|music\.apple)\./i.test(v);
  function importLink(url) {
    const box = $g('#g-results');
    if (box) box.innerHTML = '<p class="finder-hint">Lecture de la playlist…</p>';
    const gl = $g('#g-go-link'); if (gl) { gl.disabled = true; gl.textContent = '…'; }
    socket.emit('game:import', { url: /^https?:/i.test(url) ? url : 'https://' + url }, (r) => {
      const b = $g('#g-results'); if (b) b.innerHTML = '';
      const g2 = $g('#g-go-link'); if (g2) { g2.disabled = false; g2.textContent = 'Importer'; g2.hidden = !!(r && !r.error); }
      if (!r || r.error) return toast((r && r.error) || 'Impossible');
      toast(`${r.label} · ${r.added} sons`);
      const q = $g('#g-q'); if (q) q.value = '';
    });
  }
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'g-add') return;
    e.preventDefault();
    const v = $g('#g-q').value.trim();
    if (!v) return;
    if (isUrl(v)) return importLink(v);
    const first = $g('#g-results [data-gi]');
    if (first) first.click();
  });
  function pasteList(text) {
    // Sons copiés depuis Spotify : le site lit chaque son, ça prend quelques secondes
    const n = spLinks(text);
    const box = $g('#g-results');
    if (box && n >= 2) box.innerHTML = `<p class="finder-hint">Lecture de ${n} sons Spotify…</p>`;
    socket.emit('game:paste', { text }, (r) => {
      const b = $g('#g-results'); if (b) b.innerHTML = '';
      if (!r || r.error) return toast((r && r.error) || 'Liste illisible');
      toast(`${r.label} · ${r.added} sons`);
      closeSheets();
      const ta = $g('#apple-text'); if (ta) { ta.value = ''; ta.classList.add('hidden'); }
    });
  }
  const spLinks = (v) => (v.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/|spotify:track:/g) || []).length;
  const looksLikeList = (v) => /^BALLROOM/i.test(v) || v.split('\n').filter((l) => /\s[—–-]\s|\t/.test(l)).length >= 3 || spLinks(v) >= 2;
  document.addEventListener('paste', (e) => {
    if (e.target.id === 'apple-text') {
      const v = (e.clipboardData && e.clipboardData.getData('text') || '').trim();
      if (v) { e.preventDefault(); pasteList(v); }
      return;
    }
    if (e.target.id !== 'g-q') return;
    const v = (e.clipboardData && e.clipboardData.getData('text') || '').trim();
    if (looksLikeList(v)) { e.preventDefault(); pasteList(v); return; }
    if (isUrl(v)) { e.preventDefault(); e.target.value = v; importLink(v); }
  });
  let qt = null, results = [];
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'g-q') return;
    clearTimeout(qt);
    const q = e.target.value.trim();
    const gl = $g('#g-go-link'); if (gl) gl.hidden = !isUrl(q);
    if (q.length < 2 || isUrl(q)) { $g('#g-results').innerHTML = ''; return; }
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
      const v = $g('#g-vote'); if (v) v.hidden = !picks.size;
      const h = $g('.g-hint'); if (h) h.textContent = picks.size ? '' : 'Un ou plusieurs';
      return;
    }
    if (t.closest('#g-vote') && picks.size) { socket.emit('game:vote', { picks: [...picks] }); gme.myVote = [...picks]; draw(); return; }
    if (t.closest('#g-start')) return socket.emit('game:start', {}, (r) => r && r.error && toast(r.error));
    if (t.closest('#g-tune')) return openSettings();
    if (t.closest('#g-rules')) return openSheet('#rules-sheet');
    if (t.closest('#rules-ok')) return closeSheets();
    const keep = t.closest('[data-keep]');
    if (keep) { keep300.add(keep.dataset.keep); built = ''; draw(); return; }
    const spAll = t.closest('[data-sp-all]');
    if (spAll) { spHelp.add(spAll.dataset.spAll); built = ''; draw(); const q = $g('#g-q'); if (q) q.focus(); return; }
    if (t.closest('#g-apple-all')) {
      // Raccourci déjà ajouté une fois sur cet appareil : on commence direct à l'étape 2
      apStep = store.get('ballroom:shortcut') === '1' ? 1 : 0;
      apHelp = false;
      drawAp();
      return openSheet('#apple-sheet');
    }
    if (t.closest('[data-ap-help]')) { apHelp = !apHelp; $g('#ap').classList.toggle('help', apHelp); return; }
    const dot = t.closest('[data-ap-go]');
    if (dot) { apStep = +dot.dataset.apGo; apHelp = false; drawAp(); return; }
    if (t.closest('#ap-add')) { store.set('ballroom:shortcut', '1'); setTimeout(() => { apStep = 1; apHelp = false; drawAp(); }, 600); return; }
    if (t.closest('#ap-run')) { setTimeout(() => { apStep = 2; apHelp = false; drawAp(); }, 600); return; }
    if (t.closest('#ap-paste')) {
      // Le bouton lit le presse-papiers (le téléphone demande l'accord) ; sinon on montre une zone où coller
      const show = () => { const ta = $g('#apple-text'); if (!ta) return; ta.classList.remove('hidden'); ta.focus(); };
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then((v) => (v && v.trim() ? pasteList(v.trim()) : show())).catch(show);
      } else show();
      return;
    }
    if (t.closest('#g-next') || t.closest('#g-skip')) return socket.emit('game:next');
    if (t.closest('#g-again')) return socket.emit('game:lobby');
    if (t.closest('#g-leave')) { location.href = '/'; return; }
    if (t.closest('#g-more')) { $g('#g-history').classList.toggle('hidden'); $g('#g-more').textContent = $g('#g-history').classList.contains('hidden') ? 'Voir les sons' : 'Masquer'; return; }
    if (t.closest('#g-sound')) {
      const c = G() && G().current;
      if (c && c.videoId && yt && ytReady) { try { yt.seekTo(Math.max(0, (clock.now() - c.startAt) / 1000), true); yt.playVideo(); } catch {} soundBlocked = false; built = ''; draw(); }
      else if (audio) audio.play().then(() => { soundBlocked = false; draw(); }).catch(() => {});
    }
  });
})();
