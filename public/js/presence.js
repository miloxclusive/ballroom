// ─────────────────────────────────────────────────────────────
//  Présence + invitations (sur toutes les pages, si connecté)
//  - tes amis te voient "en ligne"
//  - un ami t'invite → une carte "Rejoindre"
//  - quelqu'un te demande en ami → petit message
// ─────────────────────────────────────────────────────────────
(function () {
  if (typeof io === 'undefined') return;
  const pres = (window.ballroomPresence = { requests: 0 });
  let sock = null, helloFor = null;

  async function hello() {
    const p = window.ballroomAccount && window.ballroomAccount.profile;
    if (!p || p.offline || !window.ballroomAuth || !window.ballroomAuth.user) return;
    if (helloFor === p.uid && sock && sock.connected) return;
    helloFor = p.uid;
    if (!sock) {
      sock = io({ forceNew: true });
      sock.on('connect', () => { helloFor = null; hello(); });
      sock.on('invite', showInvite);
      sock.on('friend:request', ({ uid, name } = {}) => {
        pres.requests++;
        window.dispatchEvent(new Event('ballroom:friends'));
        card(`${name || 'Quelqu’un'} veut t’ajouter`, 'Voir', `/u/${encodeURIComponent(p.uid)}#amis`);
      });
      sock.on('friend:accepted', ({ name } = {}) => {
        window.dispatchEvent(new Event('ballroom:friends'));
        toast(`${name || 'Ton ami'} a accepté`);
      });
    }
    try {
      const idToken = await window.ballroomAuth.getIdToken();
      sock.emit('presence:hello', { idToken }, (r) => {
        if (r && typeof r.requests === 'number') { pres.requests = r.requests; window.dispatchEvent(new Event('ballroom:friends')); }
      });
    } catch {}
  }
  window.addEventListener('ballroom:account', hello);

  // Petite carte en bas de l'écran
  function card(text, action, href, sub) {
    const old = document.querySelector('.invite-card');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'invite-card';
    el.innerHTML = `<div class="invite-text"><b>${esc(text)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
      <button class="btn ghost small" type="button" data-x>Plus tard</button><a class="btn small" href="${esc(href)}">${esc(action)}</a>`;
    el.querySelector('[data-x]').addEventListener('click', () => el.remove());
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 60000);
  }
  function showInvite(inv = {}) {
    // Déjà dans cette salle : rien à faire
    if (location.pathname.toUpperCase() === `/R/${String(inv.code).toUpperCase()}`) return;
    const what = inv.album ? `${inv.album.title}${inv.album.artist ? ' · ' + inv.album.artist : ''}` : inv.room;
    card(`${(inv.from && inv.from.name) || 'Un ami'} t’invite`, 'Rejoindre', `/r/${encodeURIComponent(inv.code)}?i=${encodeURIComponent(inv.key)}`, what);
  }
})();
