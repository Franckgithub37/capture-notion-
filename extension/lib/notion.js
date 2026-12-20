// Client de l'API officielle Notion et fabrication des pages (propriétés et blocs).
// L'appel se fait depuis les pages de l'extension : la permission d'hôte lève la restriction CORS.
// Le jeton n'apparaît jamais dans un message d'erreur.

(function (racine) {
  'use strict';

  const BASE_API = 'https://api.notion.com';
  const VERSION_API = '2026-03-11';
  const MAX_TEXTE = 2000;       // caractères par morceau de texte
  const MAX_BLOCS = 100;        // blocs par requête
  const MAX_MORCEAUX = 100;     // morceaux de texte par bloc
  const TAILLE_MAX_FICHIER = 20 * 1024 * 1024;
  const DELAI_MS = 45000;

  class ErreurNotion extends Error {
    constructor(message, code, statut) {
      super(message);
      this.name = 'ErreurNotion';
      this.code = code || 'inconnue';
      this.statut = statut || 0;
    }
  }

  function texte(valeur) {
    return typeof valeur === 'string' ? valeur : (valeur == null ? '' : String(valeur));
  }

  function urlValide(url) {
    return /^https?:\/\/[^\s]+$/i.test(texte(url)) && texte(url).length <= 2000;
  }

  // ---------------------------------------------------------------------------
  // Texte riche
  // ---------------------------------------------------------------------------

  /** Coupe un texte long en morceaux de 2000 caractères au plus, de préférence sur un espace. */
  function decouper(chaine, taille) {
    const max = taille || MAX_TEXTE;
    const morceaux = [];
    let reste = texte(chaine);
    while (reste.length > max) {
      let coupe = reste.lastIndexOf(' ', max);
      if (coupe < max * 0.6) coupe = max;
      morceaux.push(reste.slice(0, coupe));
      reste = reste.slice(coupe);
    }
    if (reste) morceaux.push(reste);
    return morceaux;
  }

  /**
   * Convertit un texte ou une liste de segments { x, b, i, c, u } en texte riche Notion.
   * b = gras, i = italique, c = code, u = lien.
   */
  function texteRiche(contenu) {
    const segments = typeof contenu === 'string' ? [{ x: contenu }] : (Array.isArray(contenu) ? contenu : []);
    const resultat = [];
    for (const segment of segments) {
      if (!segment || !texte(segment.x)) continue;
      for (const morceau of decouper(segment.x)) {
        const item = { type: 'text', text: { content: morceau } };
        if (segment.u && urlValide(segment.u)) item.text.link = { url: segment.u };
        if (segment.b || segment.i || segment.c) {
          item.annotations = {};
          if (segment.b) item.annotations.bold = true;
          if (segment.i) item.annotations.italic = true;
          if (segment.c) item.annotations.code = true;
        }
        resultat.push(item);
        if (resultat.length >= MAX_MORCEAUX) return resultat;
      }
    }
    return resultat;
  }

  // ---------------------------------------------------------------------------
  // Blocs
  // ---------------------------------------------------------------------------

  function bloc(type, contenu, supplement) {
    const riche = texteRiche(contenu);
    return { object: 'block', type, [type]: Object.assign({ rich_text: riche }, supplement || {}) };
  }

  function paragraphe(contenu) {
    return bloc('paragraph', contenu);
  }

  function blocImage(src, fichiers) {
    const envoye = fichiers && fichiers.images && fichiers.images[src];
    if (envoye) return { object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: envoye } } };
    if (/^https:\/\//i.test(texte(src)) && urlValide(src)) {
      return { object: 'block', type: 'image', image: { type: 'external', external: { url: src } } };
    }
    return null;
  }

  const TYPES_ELEMENTS = {
    p: 'paragraph', h1: 'heading_1', h2: 'heading_2', h3: 'heading_3',
    ul: 'bulleted_list_item', ol: 'numbered_list_item', quote: 'quote'
  };

  /** Convertit les éléments neutres produits par l'extraction en blocs Notion. */
  function blocsDepuisElements(elements, fichiers) {
    const blocs = [];
    for (const e of Array.isArray(elements) ? elements : []) {
      if (!e || !e.t) continue;
      if (e.t === 'hr') {
        blocs.push({ object: 'block', type: 'divider', divider: {} });
      } else if (e.t === 'img') {
        const image = blocImage(e.src, fichiers);
        if (image) blocs.push(image);
      } else if (e.t === 'code') {
        const contenu = (e.s || []).map((s) => texte(s.x)).join('');
        if (contenu.trim()) blocs.push(bloc('code', contenu, { language: 'plain text' }));
      } else if (TYPES_ELEMENTS[e.t]) {
        const riche = texteRiche(e.s);
        if (riche.length) blocs.push({ object: 'block', type: TYPES_ELEMENTS[e.t], [TYPES_ELEMENTS[e.t]]: { rich_text: riche } });
      }
    }
    return blocs;
  }

  function horodatage(secondes) {
    const s = Math.max(0, Math.floor(Number(secondes) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const p = (n) => String(n).padStart(2, '0');
    return (h ? h + ':' + p(m) : String(m)) + ':' + p(s % 60);
  }

  /** Regroupe les segments de transcription en paragraphes d'environ 700 caractères, chacun avec son minutage cliquable. */
  function blocsTranscription(segments, urlVideo) {
    const blocs = [];
    let debut = null;
    let tampon = '';
    const vider = () => {
      if (!tampon.trim()) return;
      const lien = urlVideo && urlValide(urlVideo)
        ? urlVideo + (urlVideo.includes('?') ? '&' : '?') + 't=' + Math.floor(debut) + 's'
        : '';
      blocs.push(paragraphe([{ x: horodatage(debut), u: lien, c: !lien }, { x: '  ' + tampon.trim() }]));
      tampon = '';
      debut = null;
    };
    for (const segment of Array.isArray(segments) ? segments : []) {
      const morceau = texte(segment && segment.texte).replace(/\s+/g, ' ').trim();
      if (!morceau) continue;
      if (debut === null) debut = Number(segment.t) || 0;
      tampon += (tampon ? ' ' : '') + morceau;
      if (tampon.length >= 700) vider();
    }
    vider();
    return blocs;
  }

  function titreSection(libelle) {
    return bloc('heading_3', libelle);
  }

  /**
   * Compose le contenu d'une page Notion.
   * options : { donnees, ia, contenu, surlignages, transcription, fichiers }
   *   contenu   réglages du formulaire (lien, resume, corps, transcription, surlignages, capture)
   *   fichiers  { capture: idFichier, images: { url: idFichier } }
   */
  function blocsPage(options) {
    const o = options || {};
    const d = o.donnees || {};
    const contenu = o.contenu || {};
    const ia = o.ia || {};
    const fichiers = o.fichiers || {};
    const blocs = [];

    if (contenu.resume && texte(ia.resume).trim()) {
      blocs.push(bloc('callout', ia.resume.trim(), { icon: { type: 'emoji', emoji: '✨' }, color: 'gray_background' }));
    }
    const points = contenu.resume && Array.isArray(ia.pointsCles) ? ia.pointsCles.filter((p) => texte(p).trim()) : [];
    if (points.length) {
      blocs.push(titreSection('Points clés'));
      for (const point of points) blocs.push(bloc('bulleted_list_item', texte(point).trim()));
    }

    if (contenu.lien && urlValide(d.url)) {
      blocs.push({ object: 'block', type: 'bookmark', bookmark: { url: d.url } });
    }

    if (contenu.capture && fichiers.capture) {
      blocs.push({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: fichiers.capture } } });
    }

    const surlignages = contenu.surlignages && Array.isArray(o.surlignages) ? o.surlignages.filter((s) => texte(s).trim()) : [];
    if (surlignages.length) {
      blocs.push(titreSection('Extraits surlignés'));
      for (const extrait of surlignages) blocs.push(bloc('quote', texte(extrait).trim(), { color: 'yellow_background' }));
    }

    if (d.type === 'youtube') {
      if (contenu.corps && urlValide(d.url) && d.sousType !== 'page') {
        blocs.push({ object: 'block', type: 'video', video: { type: 'external', external: { url: d.url } } });
      }
      if (contenu.corps && texte(d.description).trim()) {
        blocs.push(titreSection('Description'));
        for (const ligne of texte(d.description).split(/\n{2,}/)) {
          if (ligne.trim()) blocs.push(paragraphe(ligne.trim()));
        }
      }
      const segments = contenu.transcription && o.transcription && Array.isArray(o.transcription.segments) ? o.transcription.segments : [];
      if (segments.length) {
        blocs.push(titreSection('Transcription'));
        blocs.push(...blocsTranscription(segments, d.url));
      }
    } else if (contenu.corps) {
      const corps = blocsDepuisElements(d.elements, fichiers);
      if (corps.length) {
        const titre = d.type === 'linkedin'
          ? (d.sousType === 'profil' ? 'Profil' : (d.auteur ? 'Publication de ' + d.auteur : 'Publication'))
          : 'Contenu';
        blocs.push(titreSection(titre));
        blocs.push(...corps);
      }
    }
    return blocs;
  }

  // ---------------------------------------------------------------------------
  // Propriétés
  // ---------------------------------------------------------------------------

  function nombre(valeur) {
    if (typeof valeur === 'number') return isFinite(valeur) ? valeur : null;
    const propre = texte(valeur).replace(/\s/g, '').replace(',', '.').replace(/[^0-9.\-]/g, '');
    if (!propre) return null;
    const n = parseFloat(propre);
    return isFinite(n) ? n : null;
  }

  function nomOption(valeur) {
    // Notion refuse les virgules dans le nom d'une option.
    return texte(valeur).replace(/,/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  }

  /**
   * Construit l'objet "properties" d'une page.
   * champs : champs actifs de la destination ; valeurs : { nom: valeur } ;
   * images : { couverture: { id | url }, capture: { id } } pour les propriétés de type fichiers.
   */
  function proprietesNotion(champs, valeurs, images) {
    const proprietes = {};
    for (const champ of Array.isArray(champs) ? champs : []) {
      if (!champ || !champ.actif) continue;
      const v = valeurs ? valeurs[champ.nom] : undefined;
      switch (champ.type) {
        case 'title': {
          const riche = texteRiche(texte(v).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTE));
          proprietes[champ.nom] = { title: riche.length ? riche : texteRiche('Sans titre') };
          break;
        }
        case 'rich_text':
          if (texte(v).trim()) proprietes[champ.nom] = { rich_text: texteRiche(texte(v).trim()) };
          break;
        case 'url':
          if (urlValide(texte(v).trim())) proprietes[champ.nom] = { url: texte(v).trim() };
          break;
        case 'email':
          if (texte(v).trim()) proprietes[champ.nom] = { email: texte(v).trim() };
          break;
        case 'phone_number':
          if (texte(v).trim()) proprietes[champ.nom] = { phone_number: texte(v).trim() };
          break;
        case 'number': {
          const n = nombre(v);
          if (n !== null) proprietes[champ.nom] = { number: n };
          break;
        }
        case 'select':
          if (nomOption(v)) proprietes[champ.nom] = { select: { name: nomOption(v) } };
          break;
        case 'status':
          if (nomOption(v)) proprietes[champ.nom] = { status: { name: nomOption(v) } };
          break;
        case 'multi_select': {
          const noms = [...new Set((Array.isArray(v) ? v : texte(v).split(',')).map(nomOption).filter(Boolean))];
          if (noms.length) proprietes[champ.nom] = { multi_select: noms.map((name) => ({ name })) };
          break;
        }
        case 'date':
          if (/^\d{4}-\d{2}-\d{2}/.test(texte(v))) proprietes[champ.nom] = { date: { start: texte(v) } };
          break;
        case 'checkbox':
          proprietes[champ.nom] = { checkbox: v === true };
          break;
        case 'files': {
          const image = images && images[texte(v) || 'couverture'];
          if (image && image.id) {
            proprietes[champ.nom] = { files: [{ type: 'file_upload', file_upload: { id: image.id }, name: image.nom || 'image' }] };
          } else if (image && /^https:\/\//i.test(texte(image.url)) && urlValide(image.url)) {
            proprietes[champ.nom] = { files: [{ type: 'external', name: image.nom || 'image', external: { url: image.url } }] };
          }
          break;
        }
        default:
          break;
      }
    }
    return proprietes;
  }

  /** Remplace les images externes par un simple lien (repli quand Notion refuse une adresse d'image). */
  function sansImagesExternes(blocs) {
    return blocs.map((b) => {
      if (b && b.type === 'image' && b.image && b.image.type === 'external') {
        return paragraphe([{ x: 'Image : ' }, { x: b.image.external.url, u: b.image.external.url }]);
      }
      if (b && b.type === 'video' && b.video && b.video.type === 'external') {
        return paragraphe([{ x: 'Vidéo : ' }, { x: b.video.external.url, u: b.video.external.url }]);
      }
      return b;
    });
  }

  // ---------------------------------------------------------------------------
  // Client HTTP
  // ---------------------------------------------------------------------------

  function messageErreur(statut, donnees) {
    const code = donnees && donnees.code ? texte(donnees.code) : '';
    const detail = donnees && donnees.message ? texte(donnees.message) : '';
    if (statut === 401 || code === 'unauthorized') {
      return 'Jeton Notion refusé. Vérifiez le jeton d\'intégration dans les options.';
    }
    if (statut === 403 || code === 'restricted_resource') {
      return 'L\'intégration Notion n\'a pas le droit de faire cette action. Vérifiez ses capacités (lire, insérer et modifier du contenu).';
    }
    if (statut === 404 || code === 'object_not_found') {
      return 'Base introuvable. Partagez la base avec votre intégration : dans Notion, menu "..." de la base, puis Connexions.';
    }
    if (statut === 429 || code === 'rate_limited') {
      return 'Notion limite le débit. Réessayez dans quelques secondes.';
    }
    if (statut === 400 || code === 'validation_error') {
      return 'Notion a refusé la page : ' + (detail || 'valeur invalide.');
    }
    if (statut >= 500) return 'Notion est momentanément indisponible (erreur ' + statut + '). Réessayez dans un instant.';
    return 'Erreur Notion ' + statut + (detail ? ' : ' + detail : '.');
  }

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * Crée un client. options : { jeton, baseUrl, fetch }.
   * baseUrl sert uniquement aux tests automatisés (faux serveur Notion).
   */
  function creerClient(options) {
    const o = options || {};
    const jeton = texte(o.jeton).trim();
    const base = (texte(o.baseUrl).trim() || BASE_API).replace(/\/+$/, '');
    const appelReseau = o.fetch || ((...args) => fetch(...args));

    async function requete(methode, chemin, corps, formulaire) {
      if (!jeton) throw new ErreurNotion('Aucun jeton Notion enregistré. Ouvrez les options pour le saisir.', 'jeton_absent');
      const entetes = { authorization: 'Bearer ' + jeton, 'notion-version': VERSION_API };
      let charge;
      if (formulaire) {
        charge = formulaire; // le navigateur ajoute lui-même l'en-tête multipart
      } else if (corps !== undefined) {
        entetes['content-type'] = 'application/json';
        charge = JSON.stringify(corps);
      }
      for (let essai = 0; ; essai++) {
        const controleur = new AbortController();
        const minuterie = setTimeout(() => controleur.abort(), DELAI_MS);
        let reponse;
        let donnees = null;
        try {
          reponse = await appelReseau(base + chemin, {
            method: methode, headers: entetes, body: charge, signal: controleur.signal, credentials: 'omit', cache: 'no-store'
          });
          const brut = await reponse.text();
          try {
            donnees = brut ? JSON.parse(brut) : null;
          } catch (e) {
            donnees = null;
          }
        } catch (e) {
          clearTimeout(minuterie);
          if (e && e.name === 'AbortError') throw new ErreurNotion('Notion ne répond pas (délai dépassé). Réessayez.', 'delai');
          throw new ErreurNotion('Connexion à Notion impossible. Vérifiez votre connexion internet.', 'reseau');
        }
        clearTimeout(minuterie);
        if (reponse.ok) return donnees;
        if ((reponse.status === 429 || reponse.status >= 500) && essai < 2) {
          const attente = Math.min(Number(reponse.headers.get('retry-after')) || (essai + 1), 10);
          await pause(attente * 1000);
          continue;
        }
        throw new ErreurNotion(messageErreur(reponse.status, donnees), (donnees && donnees.code) || 'http', reponse.status);
      }
    }

    /** Vérifie le jeton : renvoie le nom de l'intégration et celui de l'espace de travail. */
    async function moi() {
      const r = await requete('GET', '/v1/users/me');
      const bot = (r && r.bot) || {};
      return { nom: texte(r && r.name) || 'Intégration', espace: texte(bot.workspace_name) };
    }

    /** Liste les bases (sources de données) partagées avec l'intégration. */
    async function rechercherBases(recherche) {
      const bases = [];
      let curseur;
      for (let page = 0; page < 10; page++) {
        const corps = { filter: { property: 'object', value: 'data_source' }, page_size: 100 };
        if (texte(recherche).trim()) corps.query = texte(recherche).trim();
        if (curseur) corps.start_cursor = curseur;
        const r = await requete('POST', '/v1/search', corps);
        for (const resultat of (r && r.results) || []) {
          if (resultat && resultat.object === 'data_source' && !resultat.in_trash) bases.push(resultat);
        }
        if (!r || !r.has_more || !r.next_cursor) break;
        curseur = r.next_cursor;
      }
      return bases;
    }

    function lireBase(id) {
      return requete('GET', '/v1/data_sources/' + encodeURIComponent(id));
    }

    /** Cherche une page déjà enregistrée avec cette adresse. Renvoie la page ou null. */
    async function chercherParUrl(dataSourceId, propriete, url) {
      if (!propriete || !urlValide(url)) return null;
      const r = await requete('POST', '/v1/data_sources/' + encodeURIComponent(dataSourceId) + '/query', {
        filter: { property: propriete, url: { equals: url } },
        page_size: 1
      });
      return (r && r.results && r.results[0]) || null;
    }

    function ajouterBlocs(idParent, blocs) {
      return requete('PATCH', '/v1/blocks/' + encodeURIComponent(idParent) + '/children', { children: blocs });
    }

    /**
     * Crée une page avec tout son contenu : 100 blocs à la création, le reste par lots.
     * Si Notion refuse la page à cause d'une image ou d'une vidéo externe, un second essai
     * les remplace par de simples liens.
     */
    async function creerPage(corps, blocs) {
      const tous = Array.isArray(blocs) ? blocs : [];
      const envoyer = async (liste, charge) => {
        const page = await requete('POST', '/v1/pages', Object.assign({}, charge, { children: liste.slice(0, MAX_BLOCS) }));
        for (let i = MAX_BLOCS; i < liste.length; i += MAX_BLOCS) {
          await ajouterBlocs(page.id, liste.slice(i, i + MAX_BLOCS));
        }
        return page;
      };
      try {
        return await envoyer(tous, corps);
      } catch (e) {
        const mediaExterne = tous.some((b) => b && ((b.type === 'image' && b.image.type === 'external') || b.type === 'video'))
          || (corps.cover && corps.cover.type === 'external');
        if (!(e instanceof ErreurNotion) || e.statut !== 400 || !mediaExterne) throw e;
        const repli = Object.assign({}, corps);
        if (repli.cover && repli.cover.type === 'external') delete repli.cover;
        return envoyer(sansImagesExternes(tous), repli);
      }
    }

    /** Envoie un fichier dans Notion et renvoie son identifiant, réutilisable dans plusieurs pages. */
    async function envoyerFichier(blob, nom) {
      if (!blob || !blob.size) throw new ErreurNotion('Fichier vide.', 'fichier');
      if (blob.size > TAILLE_MAX_FICHIER) throw new ErreurNotion('Fichier trop volumineux (20 Mo maximum).', 'fichier');
      const cree = await requete('POST', '/v1/file_uploads', {});
      const formulaire = new FormData();
      formulaire.append('file', blob, nom || 'image.png');
      await requete('POST', '/v1/file_uploads/' + encodeURIComponent(cree.id) + '/send', undefined, formulaire);
      return cree.id;
    }

    return { moi, rechercherBases, lireBase, chercherParUrl, ajouterBlocs, creerPage, envoyerFichier, requete };
  }

  /** Adresse d'une base dans Notion, pour le lien "Ouvrir la base". */
  function urlBase(base) {
    if (base && base.url) return base.url;
    const parent = base && base.parent && (base.parent.database_id || base.parent.page_id);
    return parent ? 'https://www.notion.so/' + texte(parent).replace(/-/g, '') : '';
  }

  racine.CaptureNotion = {
    BASE_API, VERSION_API, MAX_TEXTE, MAX_BLOCS, ErreurNotion,
    urlValide, decouper, texteRiche, bloc, paragraphe, blocsDepuisElements, blocsTranscription, horodatage,
    blocsPage, proprietesNotion, sansImagesExternes, creerClient, urlBase
  };
})(typeof self !== 'undefined' ? self : globalThis);
