// ─────────────────────────────────────────────────────────────
//  Première programmée — l'écran d'attente et le lancement
//  Avant : compte à rebours jusqu'à l'heure prévue. On peut déjà entrer et réagir ;
//          la lecture est bloquée (le serveur refuse play / seek / suivant).
//  À l'heure : le chef lance → 3-2-1 pour tout le monde → le 1er titre part partout en même temps.
//  Utilise ce que room.js fournit : state, joined, isChef, clock, esc, toast, socket, CODE, launchAlbum.
// ─────────────────────────────────────────────────────────────
(function () {
  const $p = (s) => document.querySelector(s);
  const player = $p('.player');
  if (!player) return;

  const box = document.createElement('section');
  box.className = 'premiere hidden';
  box.id = 'premiere';
  box.setAttribute('aria-live', 'polite');
  player.prepend(box);

  const go = document.createElement('div');
  go.className = 'premiere-go hidden';
  go.id = 'premiere-go';
  document.body.appendChild(go);

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let built = '', albumTried = false, lastGo = '';

  const P = () => state && state.premiere;
  const waiting = () => !!(P() && !P().launched);

  function when(ms) {
    const d = new Date(ms);
    const day = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
    return { day: day.charAt(0).toUpperCase() + day.slice(1), time };
  }
  // « 2 j 09 h 21 min » loin de l'heure, « 09 : 21 : 08 » le jour J
  function left(ms) {
    let s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const p = (n) => String(n).padStart(2, '0');
    return d ? `${d} j ${p(h)} h ${p(m)} min` : `${p(h)}:${p(m)}:${p(s)}`;
  }

  function html() {
    const pr = P();
    const album = state.settings.album;
    const w = when(pr.at);
    const due = clock.now() >= pr.at;
    const chef = isChef();
    const n = state.queue.length;
    return `
      <div class="pr-art">${album && album.artwork ? `<img src="${esc(album.artwork)}" alt="">` : '<span></span>'}</div>
      <p class="pr-label">Première</p>
      ${album ? `<h2 class="pr-album">${esc(album.title)}</h2><p class="pr-artist">${esc(album.artist || '')}</p>` : ''}
      <div class="pr-count" id="pr-count">${due ? 'C’est l’heure' : left(pr.at - clock.now())}</div>
      <p class="pr-when">${esc(w.day)} à ${esc(w.time)}</p>
      <div class="pr-cta">
        ${chef
          ? `<button class="btn${due ? '' : ' ghost'}" id="pr-go" ${n ? '' : 'disabled'}>${due ? 'Lancer la première' : 'Lancer maintenant'}</button>
             <p class="pr-state">${n ? `Album prêt, ${n} titre${n > 1 ? 's' : ''}` : 'L’album se charge dans la file…'}</p>`
          : `<p class="pr-state">${due ? 'Le chef va lancer' : 'Le chef lancera à l’heure. Réagis en attendant.'}</p>`}
        <button class="g-ghost" id="pr-share" type="button">Copier le lien de la salle</button>
      </div>`;
  }

  function render() {
    const on = !!(joined && waiting());
    document.body.classList.toggle('premiere-wait', on);
    box.classList.toggle('hidden', !on);
    if (on) {
      // Les réactions restent dispo pendant l'attente (room.js les cache quand rien ne joue)
      const re = $p('#reactions'); if (re) re.classList.remove('hidden');
      const h = html();
      if (h !== built) { box.innerHTML = h; built = h; }
      // Le chef arrive dans une première dont la file est vide : l'album s'y charge tout seul
      if (isChef() && !state.queue.length && state.settings.album && !albumTried && window.launchAlbum) {
        albumTried = true;
        launchAlbum(state.settings.album);
      }
    } else built = '';
  }
  window.renderPremiere = render;

  // Chaque seconde : le compte à rebours ; à l'heure pile, l'écran change (« C'est l'heure »)
  setInterval(() => {
    if (!waiting() || !joined) return;
    const c = $p('#pr-count');
    const due = clock.now() >= P().at;
    if (due !== (c && c.textContent === 'C’est l’heure')) { built = ''; render(); return; }
    if (c && !due) c.textContent = left(P().at - clock.now());
  }, 250);

  // Lancement : grand 3-2-1 commun, calé sur l'heure du serveur
  function frame() {
    const pr = P();
    const t = pr && pr.launched && pr.goAt ? pr.goAt - clock.now() : -1;
    const n = t > 0 ? String(Math.ceil(t / 1000)) : '';
    const show = t > 0 && t < 4000;
    go.classList.toggle('hidden', !show);
    if (show && n !== lastGo) {
      lastGo = n;
      go.textContent = n;
      if (go.animate && !reduce.matches) go.animate(
        [{ opacity: 0, transform: 'scale(1.4)' }, { opacity: 1, transform: 'scale(1)', offset: .25 }, { opacity: 1, transform: 'scale(.97)', offset: .8 }, { opacity: 0, transform: 'scale(.9)' }],
        { duration: 1000, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    if (!show) lastGo = '';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  document.addEventListener('click', (e) => {
    if (e.target.closest('#pr-go')) {
      const b = e.target.closest('#pr-go');
      b.disabled = true;
      socket.emit('premiere:launch', {}, (r) => { if (r && r.error) { toast(r.error); b.disabled = false; } });
      return;
    }
    if (e.target.closest('#pr-share')) {
      const url = `${location.origin}/r/${CODE}`;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
        .then(() => toast('Lien copié')).catch(() => toast(url));
    }
  });
})();
