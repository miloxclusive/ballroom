// ─────────────────────────────────────────────────────────────
//  Réglages d'une salle — à la création (accueil), dans la salle (chef)
//  et pour relancer. Même formulaire partout.
//
//  D.A v4 :
//  - le mode se choisit EN LE VOYANT : trois vignettes avec une mini-scène
//    (pochette + étoiles / pochettes en éventail / pochette floutée + avatars)
//  - à la création, pas de champ nom : la salle prend le nom de l'album
//    (ou « Salle de … »). On la renomme ensuite depuis la salle.
//  - les réglages sont repliés derrière une phrase qui les résume ; un tap
//    les ouvre. Dans la salle (chef), tout est ouvert et le nom est modifiable.
//  Les valeurs envoyées au serveur ne changent pas (mêmes clés, mêmes choix).
// ─────────────────────────────────────────────────────────────
const ROOM_DEFAULTS = { name: '', album: null, mode: 'party', continuous: false, countdown: 10, control: 'modos', maxPeople: 0, private: false, showVotes: true, rounds: 10, clip: 20, voteAt: 'during', bonus: true, premiereAt: null };

// Recherche d'album en ligne (utilisée aussi par le profil)
function albumSearch(input, results, onPick) {
  let t, last = [];
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (q.length < 2) { results.innerHTML = ''; return; }
    t = setTimeout(async () => {
      try { last = await (await fetch(`/api/albums?q=${encodeURIComponent(q)}`)).json(); } catch { last = []; }
      if (input.value.trim() !== q) return;
      results.innerHTML = Array.isArray(last) && last.length
        ? last.slice(0, 6).map((a, i) => `<button type="button" class="alb-row" data-i="${i}">
            <span class="alb-cover">${a.artwork ? `<img src="${esc(a.artwork)}" alt="">` : ''}</span>
            <span class="alb-text"><b>${esc(a.title)}</b><small>${esc(a.artist)}</small></span></button>`).join('')
        : '<p class="alb-none">Rien trouvé</p>';
    }, 250);
  });
  results.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    onPick(last[+b.dataset.i]);
    input.value = '';
    results.innerHTML = '';
  });
}

// Mini-scènes : ce qui se passe dans la salle, dessiné simplement
// (noms préfixés RS_/rs : ce fichier est chargé avec room.js et profile.js, qui ont déjà un STAR)
const RS_STAR = (x, y, s = 1) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -3.2l.95 2 2.2.3-1.6 1.5.4 2.2L0 1.75-1.95 2.8l.4-2.2L-3.15-.9l2.2-.3z"/>`;
const RS_ART = {
  party: `<rect x="26" y="5" width="28" height="28" rx="3" class="a-cover"/>
          <g class="a-star">${[22, 31, 40, 49, 58].map((x, i) => RS_STAR(x, 42, 1.15)).join('')}</g>`,
  jukebox: `<rect x="17" y="10" width="24" height="24" rx="3" class="a-cover a-3" transform="rotate(-12 29 22)"/>
            <rect x="39" y="10" width="24" height="24" rx="3" class="a-cover a-2" transform="rotate(12 51 22)"/>
            <rect x="28" y="7" width="24" height="24" rx="3" class="a-cover"/>
            <rect x="24" y="40" width="32" height="3" rx="1.5" class="a-line"/>`,
  game: `<rect x="26" y="4" width="28" height="28" rx="3" class="a-cover a-blur"/>
         <text x="40" y="24.5" text-anchor="middle" class="a-q">?</text>
         <circle cx="28" cy="42" r="4" class="a-face"/><circle cx="40" cy="42" r="4" class="a-face a-pick"/><circle cx="52" cy="42" r="4" class="a-face"/>`,
};
const RS_MODES = [
  ['party', 'Listening party', 'Un album, tout le monde note'],
  ['jukebox', 'Jukebox', 'Chacun ajoute ses sons'],
  ['game', 'Guess Who?', 'Devine à qui est le son'],
];
const rsSvg = (inner, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

function settingsForm(container, initial, { onChange = () => {}, namePlaceholder = 'Nom de la salle', compact = false } = {}) {
  let v = { ...ROOM_DEFAULTS, ...initial };

  // Choix courts, affichés comme des tailles (un clic, tout est visible)
  const opts = (key, label, options) => `
    <span class="rs-opts" role="radiogroup" aria-label="${esc(label)}" data-key="${key}">
      ${options.map(([val, txt]) => `<button type="button" role="radio" data-val="${val}">${txt}</button>`).join('')}
    </span>`;
  const sw = (key, label) => `<span class="switch"><input type="checkbox" data-key="${key}" aria-label="${esc(label)}"><i></i></span>`;

  const sections = `
      <section class="rs-sec rs-party">
        <h4 class="rs-head">Écoute</h4>
        <label class="rs-row"><span>Pause pour noter</span>${sw('pause', 'Pause pour noter')}</label>
        <div class="rs-row rs-break"><span>Reprise</span>${opts('countdown', 'Reprise après les notes', [[5, '5 s'], [10, '10 s'], [20, '20 s'], [0, 'Manuel']])}</div>
        <label class="rs-row"><span>Note de chacun visible</span>${sw('showVotes', 'Note de chacun visible')}</label>
      </section>
      <section class="rs-sec rs-game">
        <h4 class="rs-head">Partie</h4>
        <div class="rs-row"><span>Sons</span>${opts('rounds', 'Sons à deviner', [[5, '5'], [10, '10'], [15, '15'], [20, '20']])}</div>
        <div class="rs-row"><span>Écoute</span>${opts('clip', "Durée d'écoute", [[10, '10 s'], [15, '15 s'], [20, '20 s'], [30, '30 s'], [0, 'Entier']])}</div>
        <div class="rs-row"><span>Vote</span>${opts('voteAt', 'Moment du vote', [['during', 'Pendant'], ['end', 'À la fin']])}</div>
        <label class="rs-row"><span>Bonus</span>${sw('bonus', 'Bonus vitesse et piège')}</label>
      </section>
      <section class="rs-sec">
        <h4 class="rs-head">Accès</h4>
        <div class="rs-row rs-notgame"><span>Commandes</span>${opts('control', 'Qui gère la lecture', [['chef', 'Moi'], ['modos', 'Modos'], ['all', 'Tous']])}</div>
        <div class="rs-row"><span>Places</span>${opts('maxPeople', 'Places', [[4, '4'], [8, '8'], [15, '15'], [0, '∞']])}</div>
        <label class="rs-row"><span>Entrée sur demande</span>${sw('private', 'Entrée sur demande')}</label>
      </section>`;

  container.innerHTML = `
    <div class="rs${compact ? ' rs-compact' : ''}">
      <div class="rs-modes" role="radiogroup" aria-label="Type de salle">
        ${RS_MODES.map(([m, title, sub]) => `
          <button type="button" class="rs-mode" role="radio" data-mode="${m}">
            <svg class="rs-art" viewBox="0 0 80 50" aria-hidden="true">${RS_ART[m]}</svg>
            <b>${title}</b><small>${sub}</small>
          </button>`).join('')}
      </div>

      <div class="rs-fields">
        ${compact ? '' : `<label class="rs-field"><span>Nom</span><input class="rs-input" data-key="name" maxlength="40" placeholder="${esc(namePlaceholder)}" aria-label="Nom de la salle"></label>`}
        <div class="rs-album rs-party">
          <div class="alb-picked hidden"></div>
          <div class="alb-search">
            <span class="rs-search">
              ${rsSvg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>')}
              <input class="rs-input" placeholder="Quel album ?" autocomplete="off" aria-label="Album">
            </span>
            <div class="alb-results"></div>
          </div>
        </div>
        <div class="rs-when rs-party">
          <div class="rs-row"><span>Quand</span>${opts('when', 'Quand', [['now', 'Maintenant'], ['later', 'Programmer']])}</div>
          <label class="rs-row rs-date hidden"><span>Première le</span><input class="rs-dt" type="datetime-local" data-key="premiereAt" aria-label="Date et heure de la première"></label>
        </div>
      </div>

      ${compact ? `
      <details class="rs-more">
        <summary><span class="rs-sum"></span><span class="rs-edit">Réglages${rsSvg('<path d="M9 6l6 6-6 6"/>')}</span></summary>
        <div class="rs-more-body">${sections}</div>
      </details>` : sections}
    </div>`;

  const $c = (sel) => container.querySelector(sel);
  const $$c = (sel) => container.querySelectorAll(sel);

  // Date de la première : la valeur du champ est en heure locale (AAAA-MM-JJTHH:MM)
  const pad = (n) => String(n).padStart(2, '0');
  const toInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const nextMidnight = () => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); }; // les albums sortent à minuit
  const fmtWhen = (ms) => new Date(ms).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).replace(':', 'h').replace(' à ', ' à ');

  // La phrase qui résume les réglages (fermée = on voit tout d'un coup d'œil)
  function summary() {
    const door = v.private ? 'Entrée sur demande.' : 'Entrée libre.';
    const seats = v.maxPeople ? ` ${v.maxPeople} places.` : '';
    const who = { chef: 'Toi seul gères la lecture.', modos: 'Toi et tes modos gérez la lecture.', all: 'Tout le monde gère la lecture.' }[v.control];
    if (v.mode === 'game') {
      // Durée estimée : écoute (un son entier ≈ 3 min 30) + 3-2-1 et vote si « à la fin » + révélation
      const listen = v.clip || 210, vote = v.voteAt === 'end' ? 15 : 0;
      const min = Math.max(1, Math.round(v.rounds * (listen + vote + 12) / 60));
      const what = v.clip ? `${v.rounds} sons, extraits de ${v.clip} s` : `${v.rounds} sons en entier`;
      const how = v.voteAt === 'end' ? 'tout le monde vote à la fin du son' : 'on vote pendant l\'écoute';
      return `${what}, ${how}, environ ${min} min. ${v.bonus === false ? 'Sans bonus. ' : ''}${door}${seats}`;
    }
    const premiere = v.mode === 'party' && v.premiereAt ? `Première ${fmtWhen(v.premiereAt)}, lancée par toi. ` : '';
    const listen = v.mode === 'party'
      ? premiere + (v.continuous ? 'Les titres s\'enchaînent, on note en écoutant. ' : (v.countdown ? `Pause pour noter, reprise après ${v.countdown} s. ` : 'Pause pour noter, tu relances à la main. '))
      : '';
    return `${listen}${who} ${door}${seats}`;
  }

  function paint() {
    const name = $c('[data-key="name"]');
    if (name && document.activeElement !== name) name.value = v.name;
    $$c('.rs-mode').forEach((b) => {
      const on = b.dataset.mode === v.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    });
    $c('[data-key="pause"]').checked = !v.continuous;
    $c('[data-key="private"]').checked = v.private;
    $c('[data-key="showVotes"]').checked = v.showVotes !== false;
    $c('[data-key="bonus"]').checked = v.bonus !== false;
    const when = v.premiereAt ? 'later' : 'now';
    $$c('.rs-opts').forEach((g) => g.querySelectorAll('button').forEach((b) => {
      const on = (g.dataset.key === 'when' ? when : String(v[g.dataset.key])) === b.dataset.val;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    }));
    $$c('.rs-party').forEach((el) => el.classList.toggle('hidden', v.mode !== 'party'));
    $$c('.rs-game').forEach((el) => el.classList.toggle('hidden', v.mode !== 'game'));
    $$c('.rs-notgame').forEach((el) => el.classList.toggle('hidden', v.mode === 'game'));
    $c('.rs-break').classList.toggle('hidden', v.continuous);
    $c('.rs-date').classList.toggle('hidden', !v.premiereAt);
    const dt = $c('[data-key="premiereAt"]');
    if (v.premiereAt && document.activeElement !== dt) dt.value = toInput(v.premiereAt);
    dt.min = toInput(Date.now());
    $$c('.rs-sum').forEach((el) => { el.textContent = summary(); });

    // Album choisi : sa pochette remplace le champ de recherche
    const a = v.album;
    $c('.alb-picked').classList.toggle('hidden', !a);
    $c('.alb-search').classList.toggle('hidden', !!a);
    $c('.alb-picked').innerHTML = a ? `
      <span class="alb-cover">${a.artwork ? `<img src="${esc(a.artwork)}" alt="">` : ''}</span>
      <span class="alb-text"><b>${esc(a.title)}</b><small>${esc(a.artist)}</small></span>
      <button type="button" class="alb-x" aria-label="Changer d'album">${rsSvg('<path d="M7 7l10 10M17 7L7 17"/>')}</button>` : '';
  }
  function set(key, val) {
    v = { ...v, [key]: val };
    paint();
    onChange({ [key]: val }, v);
  }

  $$c('.rs-mode').forEach((b) => b.addEventListener('click', () => set('mode', b.dataset.mode)));
  $$c('.rs-opts').forEach((g) => g.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (g.dataset.key === 'when') return set('premiereAt', b.dataset.val === 'later' ? (v.premiereAt || nextMidnight()) : null);
    set(g.dataset.key, /^\d+$/.test(b.dataset.val) ? Number(b.dataset.val) : b.dataset.val);
  }));
  $c('[data-key="premiereAt"]').addEventListener('change', (e) => {
    const t = new Date(e.target.value).getTime();
    if (Number.isFinite(t)) set('premiereAt', t);
  });
  $c('[data-key="pause"]').addEventListener('change', (e) => set('continuous', !e.target.checked));
  $c('[data-key="private"]').addEventListener('change', (e) => set('private', e.target.checked));
  $c('[data-key="showVotes"]').addEventListener('change', (e) => set('showVotes', e.target.checked));
  $c('[data-key="bonus"]').addEventListener('change', (e) => set('bonus', e.target.checked));
  albumSearch($c('.alb-search input'), $c('.alb-results'), (a) => set('album', a));
  $c('.alb-picked').addEventListener('click', (e) => { if (e.target.closest('.alb-x')) set('album', null); });
  // Le nom est envoyé quand on a fini de taper (pas à chaque lettre)
  const nameInput = $c('[data-key="name"]');
  let t;
  if (nameInput) nameInput.addEventListener('input', (e) => {
    v.name = e.target.value;
    clearTimeout(t);
    t = setTimeout(() => onChange({ name: v.name.trim() }, v), 600);
  });

  paint();
  return {
    // Sans nom tapé, la salle prend le nom de l'album
    get: () => ({ ...v, name: v.name.trim() || (v.mode === 'party' && v.album ? v.album.title : '') }),
    set: (nv) => { v = { ...v, ...nv, ...(nameInput && document.activeElement === nameInput ? { name: v.name } : {}) }; paint(); },
  };
}
