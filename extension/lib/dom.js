// Petits outils d'interface partagés par le panneau et la page d'options.

(function (racine) {
  'use strict';

  /**
   * Crée un élément. attributs : { class, text, on: { evenement: fonction }, dataset: {...}, ...attributs HTML }.
   * Les enfants peuvent être des éléments, des chaînes, ou des valeurs vides (ignorées).
   */
  function h(balise, attributs, ...enfants) {
    const el = document.createElement(balise);
    for (const [cle, valeur] of Object.entries(attributs || {})) {
      if (valeur === null || valeur === undefined || valeur === false) continue;
      if (cle === 'class') el.className = valeur;
      else if (cle === 'text') el.textContent = valeur;
      else if (cle === 'on') {
        for (const [evenement, fonction] of Object.entries(valeur)) el.addEventListener(evenement, fonction);
      } else if (cle === 'dataset') Object.assign(el.dataset, valeur);
      else if (cle === 'value') el.value = valeur;
      else if (cle === 'checked' || cle === 'disabled' || cle === 'selected' || cle === 'hidden' || cle === 'open') el[cle] = !!valeur;
      else el.setAttribute(cle, valeur === true ? '' : valeur);
    }
    for (const enfant of enfants.flat()) {
      if (enfant === null || enfant === undefined || enfant === false) continue;
      el.appendChild(typeof enfant === 'string' ? document.createTextNode(enfant) : enfant);
    }
    return el;
  }

  function vider(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    return el;
  }

  /** Ajuste la hauteur d'une zone de texte à son contenu. */
  function ajusterHauteur(zone, max) {
    zone.style.height = 'auto';
    zone.style.height = Math.min(zone.scrollHeight + 2, max || 260) + 'px';
  }

  /**
   * Bouton "?" : au clic, affiche une bulle d'explication sous la ligne où il se trouve. Un second clic la referme.
   * En HTML : <button class="aide-bouton" type="button" data-aide="Explication">?</button>
   */
  function aide(explication) {
    return h('button', { class: 'aide-bouton', type: 'button', 'aria-label': 'Explication', 'aria-expanded': 'false', dataset: { aide: explication }, text: '?' });
  }

  function basculerAide(bouton) {
    const ouverte = bouton._bulle && bouton._bulle.isConnected;
    document.querySelectorAll('.bulle-aide').forEach((b) => b.remove());
    document.querySelectorAll('.aide-bouton[aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    if (ouverte) return;
    const bulle = h('div', { class: 'bulle-aide', role: 'note' });
    for (const paragraphe of String(bouton.dataset.aide || '').split('\n')) bulle.appendChild(h('p', { text: paragraphe }));
    // La bulle se place après le bloc qui contient le bouton (titre, libellé, ligne), jamais dedans.
    const ancre = bouton.closest('.titre-section, .libelle, .case, .ligne, summary, th, h2, h3, label') || bouton;
    const tableau = ancre.closest('table');
    if (tableau) tableau.insertAdjacentElement('beforebegin', bulle);
    else ancre.insertAdjacentElement('afterend', bulle);
    bouton._bulle = bulle;
    bouton.setAttribute('aria-expanded', 'true');
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const bouton = e.target && e.target.closest ? e.target.closest('.aide-bouton') : null;
      if (!bouton) return;
      // Le bouton peut se trouver dans un libellé ou un titre repliable : le clic ne doit rien déclencher d'autre.
      e.preventDefault();
      e.stopPropagation();
      basculerAide(bouton);
    }, true);
  }

  racine.CaptureDom = { h, vider, ajusterHauteur, aide };
})(typeof self !== 'undefined' ? self : globalThis);
