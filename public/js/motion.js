// ─────────────────────────────────────────────────────────────
//  Petites animations « premium » de la salle (v5)
//  On n'anime que ce qui CHANGE vraiment : le titre, l'artiste et la
//  pochette quand un nouveau son commence. Rien en boucle, rien au hasard.
//  Si l'appareil demande moins d'animations, on ne fait rien.
// ─────────────────────────────────────────────────────────────
(function () {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  // Rejoue l'animation CSS « .swap » quand le texte (ou l'attribut) change pour de vrai
  function watch(el, attr) {
    if (!el) return;
    const read = () => (attr ? el.getAttribute(attr) : el.textContent);
    let prev = read();
    new MutationObserver(() => {
      const now = read();
      if (now === prev) return;
      prev = now;
      if (reduce.matches || !now) return;
      el.classList.remove('swap');
      void el.offsetWidth; // relance l'animation
      el.classList.add('swap');
    }).observe(el, attr ? { attributes: true, attributeFilter: [attr] } : { childList: true, characterData: true, subtree: true });
  }
  watch(document.getElementById('title'));
  watch(document.getElementById('author'));
  watch(document.getElementById('cover'), 'src');
})();
