// Lecture et écriture de la configuration et de l'historique (chrome.storage.local).
// Tout reste dans le navigateur : aucun serveur, aucune télémétrie.

(function (racine) {
  'use strict';

  const MAX_HISTORIQUE = 300;

  async function lireConfig() {
    const v = await chrome.storage.local.get(['config', 'avance']);
    const config = racine.CaptureModele.normaliserConfig(v.config);
    // Adresses de remplacement, utilisées uniquement par les tests automatisés.
    const avance = v.avance && typeof v.avance === 'object' ? v.avance : {};
    config.notionUrl = typeof avance.notionUrl === 'string' ? avance.notionUrl : '';
    config.iaUrl = typeof avance.iaUrl === 'string' ? avance.iaUrl : '';
    return config;
  }

  async function ecrireConfig(config) {
    const propre = racine.CaptureModele.normaliserConfig(config);
    await chrome.storage.local.set({ config: propre });
    return propre;
  }

  /** Adresse simplifiée, pour reconnaître une page déjà enregistrée. */
  function cleUrl(url) {
    try {
      const u = new URL(url);
      u.hash = '';
      return (u.origin + u.pathname).replace(/\/+$/, '') + u.search;
    } catch (e) {
      return String(url || '');
    }
  }

  async function lireHistorique() {
    const v = await chrome.storage.local.get('historique');
    return Array.isArray(v.historique) ? v.historique : [];
  }

  /** entree : { url, urlOnglet, titre, pages: [{ libelle, icone, url }] } */
  async function ajouterHistorique(entree) {
    const historique = await lireHistorique();
    historique.unshift(Object.assign({ date: new Date().toISOString() }, entree, {
      cles: [...new Set([entree.url, entree.urlOnglet].filter(Boolean).map(cleUrl))]
    }));
    await chrome.storage.local.set({ historique: historique.slice(0, MAX_HISTORIQUE) });
  }

  function dansHistorique(historique, url) {
    const cle = cleUrl(url);
    return (historique || []).filter((e) => Array.isArray(e.cles) && e.cles.includes(cle));
  }

  racine.CaptureStockage = { lireConfig, ecrireConfig, cleUrl, lireHistorique, ajouterHistorique, dansHistorique };
})(typeof self !== 'undefined' ? self : globalThis);
