// Envoi d'une capture vers le Second Cerveau : un coffre de notes Markdown, écrit par son connecteur MCP
// (outil cerveau_ecrire, jeton de service). Le serveur applique ses propres règles de rangement :
// un refus de sa part est affiché tel quel, jamais contourné.

(function (racine) {
  'use strict';

  const OUTIL = 'cerveau_ecrire';
  const DELAI_MS = 30000;
  const MAX_TEXTE = 60000;          // texte principal recopié dans la note
  const MAX_TRANSCRIPTION = 120000;
  const ID_REGLE_ORIGINE = 4201;

  const UNIVERS = {
    elliacare: { libelle: 'Elliacare', icone: '🩺', dossier: '10_Elliacare' },
    ocd: { libelle: 'OCD', icone: '🛡️', dossier: '20_OCD' },
    perso: { libelle: 'Perso', icone: '🏠', dossier: '30_Personnel' },
    inbox: { libelle: 'À trier', icone: '📥', dossier: '00_Inbox' }
  };

  // sousDossier : dans le dossier de l'univers. universImpose : le genre n'existe que dans cet univers.
  const GENRES = {
    veille: { libelle: 'Source, veille', icone: '📚', type: 'veille', sousDossier: 'Veille' },
    idee: { libelle: 'Idée', icone: '💡', type: 'idee', sousDossier: 'Idees' },
    post_je: { libelle: 'Post LinkedIn (moi)', icone: '✍️', type: 'idee', sousDossier: 'Idees-Posts-LinkedIn/Franck-Perso', universImpose: 'elliacare' },
    post_nous: { libelle: 'Post LinkedIn (Elliacare)', icone: '📣', type: 'idee', sousDossier: 'Idees-Posts-LinkedIn/Elliacare', universImpose: 'elliacare' }
  };

  class ErreurCerveau extends Error {
    constructor(message, code) {
      super(message);
      this.name = 'ErreurCerveau';
      this.code = code || 'inconnue';
    }
  }

  function texte(valeur) {
    return typeof valeur === 'string' ? valeur : (valeur == null ? '' : String(valeur));
  }

  /** Univers réellement utilisé : certains genres n'existent que dans un univers. */
  function universEffectif(univers, genre) {
    const g = GENRES[genre] || GENRES.veille;
    if (univers === 'inbox') return 'inbox';
    return g.universImpose || (UNIVERS[univers] ? univers : 'inbox');
  }

  /** Nom de fichier sans accent ni caractère spécial : "sujet-court". */
  function sujetCourt(titre) {
    const propre = texte(titre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (propre.slice(0, 60).replace(/-+$/g, '') || 'capture');
  }

  function dateDuJour(maintenant) {
    const d = maintenant instanceof Date ? maintenant : new Date();
    const deux = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate());
  }

  /** Chemin de la note dans le coffre. essai > 1 ajoute un suffixe si le nom est déjà pris. */
  function cheminNote({ univers, genre, titre, maintenant, essai }) {
    const u = universEffectif(univers, genre);
    const g = GENRES[genre] || GENRES.veille;
    const dossier = u === 'inbox' ? UNIVERS.inbox.dossier : UNIVERS[u].dossier + '/' + g.sousDossier;
    const suffixe = essai && essai > 1 ? '-' + essai : '';
    return dossier + '/' + dateDuJour(maintenant) + '_' + sujetCourt(titre) + suffixe + '.md';
  }

  function yaml(valeur) {
    return '"' + texte(valeur).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ').trim() + '"';
  }

  function sansTiretLong(chaine) {
    return texte(chaine).split('\u2014').join('-');
  }

  function horodatage(secondes) {
    const s = Math.max(0, Math.floor(Number(secondes) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const deux = (n) => String(n).padStart(2, '0');
    return (h ? h + ':' + deux(m) : String(m)) + ':' + deux(s % 60);
  }

  /**
   * Note Markdown complète (en-tête YAML + corps).
   * parametres : { donnees, ia: { resume, pointsCles }, surlignages, transcription, univers, genre, note, contenu, maintenant }
   */
  function noteMarkdown(parametres) {
    const d = parametres.donnees || {};
    const ia = parametres.ia || {};
    const contenu = parametres.contenu || {};
    const genre = GENRES[parametres.genre] ? parametres.genre : 'veille';
    const univers = universEffectif(parametres.univers, genre);
    const g = GENRES[genre];
    const jour = dateDuJour(parametres.maintenant);
    const titre = texte(d.titre).trim() || 'Capture';

    const entete = ['---', 'type: ' + g.type];
    if (univers === 'inbox') entete.push('univers: auto', 'intention: auto', 'statut: inbox');
    else entete.push('univers: ' + univers, 'statut: a-traiter');
    entete.push('cree: ' + jour, 'source: manuel', 'origine: capture-web');
    if (d.url) entete.push('url: ' + yaml(d.url));
    if (d.auteur) entete.push('auteur: ' + yaml(d.auteur));
    if (d.site) entete.push('site: ' + yaml(d.site));
    if (d.date) entete.push('publie: ' + yaml(texte(d.date).slice(0, 10)));
    if (genre === 'post_je' || genre === 'post_nous') entete.push('voix: ' + (genre === 'post_je' ? 'je' : 'nous'));
    entete.push('---');

    const corps = ['# ' + titre, ''];
    const origine = [d.auteur, d.auteurTitre, d.site && d.site !== d.auteur ? d.site : ''].filter(Boolean).join(' · ');
    if (d.url) corps.push('Source : [' + (origine || d.url) + '](' + d.url + ')', '');
    else if (origine) corps.push('Source : ' + origine, '');

    const note = texte(parametres.note).trim();
    if (note) corps.push('## Ma note', note, '');

    if (contenu.resume !== false) {
      if (texte(ia.resume).trim()) corps.push('## Résumé', ia.resume.trim(), '');
      const points = (ia.pointsCles || []).filter(Boolean);
      if (points.length) corps.push('## Points clés', ...points.map((p) => '- ' + p), '');
    }

    const extraits = contenu.surlignages === false ? [] : (parametres.surlignages || []).filter(Boolean);
    if (extraits.length) {
      corps.push('## Extraits');
      for (const extrait of extraits) corps.push(extrait.trim().split('\n').map((l) => '> ' + l).join('\n'), '');
    }

    const principal = texte(d.texte).trim();
    if (contenu.corps !== false && principal) {
      corps.push(d.type === 'youtube' ? '## Description' : (d.type === 'linkedin' ? '## Texte du post' : '## Contenu'));
      corps.push(principal.slice(0, MAX_TEXTE) + (principal.length > MAX_TEXTE ? '\n\n(texte coupé, voir la source)' : ''), '');
    }

    const segments = parametres.transcription && Array.isArray(parametres.transcription.segments) ? parametres.transcription.segments : [];
    if (contenu.transcription !== false && segments.length) {
      let transcription = '';
      let paragraphe = '';
      let debut = 0;
      for (const segment of segments) {
        if (!paragraphe) debut = segment.t;
        paragraphe += (paragraphe ? ' ' : '') + texte(segment.texte).trim();
        if (paragraphe.length > 700) {
          transcription += '**' + horodatage(debut) + '** ' + paragraphe + '\n\n';
          paragraphe = '';
        }
        if (transcription.length > MAX_TRANSCRIPTION) break;
      }
      if (paragraphe) transcription += '**' + horodatage(debut) + '** ' + paragraphe + '\n';
      corps.push('## Transcription', transcription.trim(), '');
    }

    return sansTiretLong(entete.join('\n') + '\n' + corps.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n');
  }

  // ---------------------------------------------------------------------------
  // Appel du connecteur (MCP, HTTP sans état)
  // ---------------------------------------------------------------------------

  /**
   * Certains serveurs MCP refusent les requêtes portant une origine de navigateur.
   * On retire donc l'en-tête Origin des appels de l'extension vers le coffre (et uniquement ceux-là).
   */
  async function sansOrigine(url, idRegle) {
    const id = idRegle || ID_REGLE_ORIGINE;
    try {
      const dnr = racine.chrome && racine.chrome.declarativeNetRequest;
      if (!dnr || !dnr.updateSessionRules) return;
      const hote = new URL(url).hostname;
      await dnr.updateSessionRules({
        removeRuleIds: [id],
        addRules: [{
          id,
          priority: 1,
          action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
          condition: { requestDomains: [hote], initiatorDomains: [racine.chrome.runtime.id], resourceTypes: ['xmlhttprequest'] }
        }]
      });
    } catch (e) {
      // Sans cette règle, l'appel part quand même : le serveur décidera.
    }
  }

  /** Lit une réponse JSON, ou un flux d'événements qui contient une réponse JSON. */
  function lireCorps(brut) {
    const t = texte(brut).trim();
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch (e) {
      // Flux d'événements : on garde la dernière ligne "data:" lisible.
    }
    let dernier = null;
    for (const ligne of t.split(/\r?\n/)) {
      if (!ligne.startsWith('data:')) continue;
      try {
        dernier = JSON.parse(ligne.slice(5).trim());
      } catch (e) {
        // ligne ignorée
      }
    }
    return dernier;
  }

  async function appeler(config, methode, parametres) {
    const url = texte(config && config.url).trim();
    const jeton = texte(config && config.jeton).trim();
    if (!/^https?:\/\//i.test(url)) throw new ErreurCerveau('Adresse du Second Cerveau absente. Renseignez-la dans les options.', 'config');
    if (!jeton) throw new ErreurCerveau('Jeton du Second Cerveau absent. Renseignez-le dans les options.', 'config');
    await sansOrigine(url);
    const controleur = new AbortController();
    const minuterie = setTimeout(() => controleur.abort(), DELAI_MS);
    let reponse;
    let brut = '';
    try {
      reponse = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer ' + jeton
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: methode, params: parametres || {} }),
        signal: controleur.signal, credentials: 'omit', cache: 'no-store'
      });
      brut = await reponse.text();
    } catch (e) {
      if (e && e.name === 'AbortError') throw new ErreurCerveau('Le Second Cerveau met trop de temps à répondre.', 'delai');
      throw new ErreurCerveau('Connexion au Second Cerveau impossible. Vérifiez l\'adresse et votre connexion.', 'reseau');
    } finally {
      clearTimeout(minuterie);
    }
    if (reponse.status === 401 || reponse.status === 403) {
      throw new ErreurCerveau(reponse.status === 401
        ? 'Jeton du Second Cerveau refusé. Vérifiez-le dans les options.'
        : 'Le Second Cerveau refuse cette requête (403). Vérifiez le jeton et l\'adresse.', 'acces');
    }
    const donnees = lireCorps(brut);
    if (!reponse.ok || !donnees) throw new ErreurCerveau('Erreur du Second Cerveau (' + reponse.status + ').', 'http_' + reponse.status);
    if (donnees.error) throw new ErreurCerveau('Second Cerveau : ' + texte(donnees.error.message || 'erreur'), 'rpc');
    return donnees.result || {};
  }

  function texteResultat(resultat) {
    return (Array.isArray(resultat.content) ? resultat.content : [])
      .filter((b) => b && b.type === 'text').map((b) => texte(b.text)).join('\n').trim();
  }

  /** Vérifie l'adresse et le jeton : le connecteur doit proposer l'outil d'écriture. */
  async function tester(config) {
    const resultat = await appeler(config, 'tools/list', {});
    const outils = (Array.isArray(resultat.tools) ? resultat.tools : []).map((o) => o && o.name);
    if (!outils.includes(OUTIL)) throw new ErreurCerveau('Connecté, mais ce serveur ne propose pas l\'outil ' + OUTIL + '.', 'outil');
    return true;
  }

  function refus(resultat, message) {
    if (resultat.isError) return true;
    try {
      const objet = JSON.parse(message);
      return !!(objet && (objet.erreur || objet.refus || objet.error || objet.ok === false));
    } catch (e) {
      return false;
    }
  }

  /**
   * Crée la note. Si le nom est déjà pris, réessaie avec un suffixe (-2, -3).
   * Renvoie { chemin, message }. Un refus du serveur lève une ErreurCerveau avec son message.
   */
  async function envoyer(config, parametres) {
    const contenu = noteMarkdown(parametres);
    const titre = (parametres.donnees && parametres.donnees.titre) || '';
    let dernier = '';
    for (let essai = 1; essai <= 3; essai++) {
      const chemin = cheminNote({ univers: parametres.univers, genre: parametres.genre, titre, maintenant: parametres.maintenant, essai });
      const resultat = await appeler(config, 'tools/call', { name: OUTIL, arguments: { chemin, contenu, mode: 'creer' } });
      const message = texteResultat(resultat);
      if (!refus(resultat, message)) return { chemin, message };
      dernier = message;
      if (!/existe|exists/i.test(message)) break;
    }
    throw new ErreurCerveau('Le Second Cerveau a refusé la note : ' + (dernier.slice(0, 500) || 'raison non précisée'), 'refus');
  }

  racine.CaptureCerveau = {
    sansOrigine,
    OUTIL, UNIVERS, GENRES, ErreurCerveau,
    universEffectif, sujetCourt, dateDuJour, cheminNote, noteMarkdown, lireCorps, tester, envoyer
  };
})(typeof self !== 'undefined' ? self : globalThis);
