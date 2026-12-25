// Modèle de données de l'extension : configuration, destinations, formulaires, variables.
// Fonctions pures (aucun accès réseau, aucun accès au DOM), utilisables aussi dans les tests Node.

(function (racine) {
  'use strict';

  const VERSION_CONFIG = 1;

  // Types de propriétés Notion que l'extension sait remplir.
  const TYPES_GERES = [
    'title', 'rich_text', 'url', 'select', 'multi_select', 'status',
    'date', 'checkbox', 'number', 'email', 'phone_number', 'files'
  ];

  // Sources possibles pour chaque type de propriété.
  //   gabarit           texte avec variables, ex. "{titre}"
  //   ia                valeur proposée par l'IA (avec une consigne facultative)
  //   fixe              valeur toujours identique
  //   manuel            champ vide, à remplir dans le panneau
  //   date_publication  date de publication de la page (sinon date du jour)
  //   aujourdhui        date du jour
  //   image             image de couverture de la page ou capture d'écran
  const SOURCES_PAR_TYPE = {
    title: ['gabarit', 'ia'],
    rich_text: ['gabarit', 'ia', 'manuel'],
    url: ['gabarit', 'manuel'],
    email: ['manuel', 'gabarit'],
    phone_number: ['manuel', 'gabarit'],
    number: ['manuel', 'gabarit', 'ia'],
    select: ['ia', 'fixe', 'manuel'],
    status: ['fixe', 'ia', 'manuel'],
    multi_select: ['ia', 'fixe', 'manuel'],
    date: ['date_publication', 'aujourdhui', 'manuel'],
    checkbox: ['fixe', 'manuel'],
    files: ['image']
  };

  const LIBELLES_SOURCES = {
    gabarit: 'Texte avec variables',
    ia: 'Rempli par l\'IA',
    fixe: 'Valeur fixe',
    manuel: 'À la main',
    date_publication: 'Date de publication',
    aujourdhui: 'Date du jour',
    image: 'Image'
  };

  const LIBELLES_TYPES = {
    title: 'Titre', rich_text: 'Texte', url: 'URL', select: 'Sélection', multi_select: 'Sélection multiple',
    status: 'Statut', date: 'Date', checkbox: 'Case à cocher', number: 'Nombre', email: 'E-mail',
    phone_number: 'Téléphone', files: 'Fichiers'
  };

  // Variables utilisables dans un gabarit.
  const VARIABLES = {
    titre: 'Titre nettoyé (sans le nom du site)',
    titre_brut: 'Titre complet de l\'onglet',
    url: 'Adresse de la page',
    site: 'Nom du site',
    auteur: 'Auteur, chaîne ou profil',
    auteur_titre: 'Intitulé de l\'auteur (LinkedIn)',
    auteur_url: 'Lien vers l\'auteur',
    description: 'Description de la page',
    date: 'Date de publication',
    selection: 'Texte sélectionné',
    texte: 'Texte principal (post, début d\'article)',
    resume: 'Résumé rédigé par l\'IA',
    points_cles: 'Points clés rédigés par l\'IA',
    type: 'Type de contenu (post, vidéo, article...)',
    duree: 'Durée (YouTube)',
    vues: 'Nombre de vues (YouTube)',
    reactions: 'Nombre de réactions (LinkedIn)',
    commentaires: 'Nombre de commentaires (LinkedIn)'
  };

  // Services IA proposés (leur adresse et leurs modèles sont décrits dans ia.js).
  const IDS_FOURNISSEURS = ['deepseek', 'ollama', 'ollama_local', 'mistral', 'qwen', 'openrouter', 'autre'];

  const CONTENU_PAR_DEFAUT = {
    lien: true,          // signet vers la page d'origine
    resume: true,        // résumé et points clés de l'IA en tête de page
    corps: true,         // texte du post, de l'article
    transcription: true, // transcription YouTube
    surlignages: true,   // extraits surlignés
    capture: false,      // capture d'écran de la zone visible
    couverture: true     // image de couverture
  };

  function identifiant(prefixe) {
    const hasard = Math.random().toString(36).slice(2, 8);
    return (prefixe || 'id') + '_' + Date.now().toString(36) + hasard;
  }

  function texte(valeur) {
    return typeof valeur === 'string' ? valeur : (valeur == null ? '' : String(valeur));
  }

  // ---------------------------------------------------------------------------
  // Formulaires
  // ---------------------------------------------------------------------------

  function formulairesParDefaut() {
    return [
      {
        id: 'form_linkedin', nom: 'LinkedIn', icone: '💼', type: 'linkedin', motifs: [],
        destinations: [], cochees: [], iaAuto: true, iaSuggere: true,
        contenu: Object.assign({}, CONTENU_PAR_DEFAUT, { transcription: false })
      },
      {
        id: 'form_youtube', nom: 'YouTube', icone: '▶️', type: 'youtube', motifs: [],
        destinations: [], cochees: [], iaAuto: true, iaSuggere: true,
        contenu: Object.assign({}, CONTENU_PAR_DEFAUT)
      },
      {
        id: 'form_web', nom: 'Page web', icone: '🌐', type: 'web', motifs: [],
        destinations: [], cochees: [], iaAuto: false, iaSuggere: true,
        contenu: Object.assign({}, CONTENU_PAR_DEFAUT, { transcription: false })
      }
    ];
  }

  function hote(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch (e) {
      return '';
    }
  }

  /** Renvoie 'linkedin', 'youtube' ou 'web' d'après l'adresse. */
  function typeDePage(url) {
    const h = hote(url);
    if (h === 'linkedin.com' || h.endsWith('.linkedin.com')) return 'linkedin';
    if (h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be') return 'youtube';
    return 'web';
  }

  function motifCorrespond(motif, url) {
    const m = texte(motif).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
    if (!m) return false;
    const h = hote(url);
    if (!m.includes('/')) return h === m || h.endsWith('.' + m);
    let chemin = '';
    try {
      chemin = new URL(url).pathname;
    } catch (e) {
      return false;
    }
    return (h + chemin).startsWith(m) || ('.' + h + chemin).includes('.' + m);
  }

  /**
   * Choisit le formulaire d'une page : d'abord un formulaire dont un motif de site correspond,
   * puis le formulaire du type de page (LinkedIn, YouTube), sinon le formulaire web.
   */
  function choisirFormulaire(formulaires, url) {
    const liste = Array.isArray(formulaires) ? formulaires : [];
    const parMotif = liste.find((f) => (f.motifs || []).some((m) => motifCorrespond(m, url)));
    if (parMotif) return parMotif;
    const type = typeDePage(url);
    return liste.find((f) => f.type === type && !(f.motifs || []).length)
      || liste.find((f) => f.type === 'web' && !(f.motifs || []).length)
      || liste[0]
      || null;
  }

  // ---------------------------------------------------------------------------
  // Destinations : champs déduits du schéma de la base Notion
  // ---------------------------------------------------------------------------

  function sansAccent(chaine) {
    return texte(chaine).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /** Propose une source et une valeur pour une propriété, d'après son nom et son type. */
  function devinerSource(nom, type) {
    const n = sansAccent(nom);
    switch (type) {
      case 'title':
        return { source: 'gabarit', valeur: '{titre}', actif: true };
      case 'url':
        return { source: 'gabarit', valeur: /auteur|author|profil|chaine|channel/.test(n) ? '{auteur_url}' : '{url}', actif: true };
      case 'rich_text':
        if (/resume|summary|synthese|tl;?dr/.test(n)) return { source: 'gabarit', valeur: '{resume}', actif: true };
        if (/point|cle|takeaway|retenir/.test(n)) return { source: 'gabarit', valeur: '{points_cles}', actif: true };
        if (/auteur|author|createur|chaine|channel|par$/.test(n)) return { source: 'gabarit', valeur: '{auteur}', actif: true };
        if (/source|site|origine|media/.test(n)) return { source: 'gabarit', valeur: '{site}', actif: true };
        if (/description|extrait|excerpt/.test(n)) return { source: 'gabarit', valeur: '{description}', actif: true };
        if (/citation|verbatim|selection|surlign/.test(n)) return { source: 'gabarit', valeur: '{selection}', actif: true };
        if (/note|commentaire|idee|angle|pourquoi|usage/.test(n)) return { source: 'ia', valeur: '', actif: true };
        return { source: 'manuel', valeur: '', actif: false };
      case 'select':
      case 'multi_select':
        return { source: 'ia', valeur: type === 'multi_select' ? [] : '', actif: true };
      case 'status':
        return { source: 'manuel', valeur: '', actif: false };
      case 'date':
        if (/publi|parution|date de la|posted/.test(n)) return { source: 'date_publication', valeur: '', actif: true };
        return { source: 'aujourdhui', valeur: '', actif: /date|ajout|capture|cree|saved|added/.test(n) };
      case 'checkbox':
        return { source: 'fixe', valeur: false, actif: false };
      case 'number':
        return { source: 'manuel', valeur: '', actif: false };
      case 'files':
        return { source: 'image', valeur: 'couverture', actif: /image|couverture|cover|visuel|miniature|capture/.test(n) };
      default:
        return { source: 'manuel', valeur: '', actif: false };
    }
  }

  function optionsDe(propriete) {
    const bloc = propriete && propriete[propriete.type];
    const options = bloc && Array.isArray(bloc.options) ? bloc.options : [];
    return options.map((o) => texte(o && o.name)).filter(Boolean);
  }

  /**
   * Construit la liste des champs d'une destination à partir des propriétés Notion.
   * Les réglages déjà faits (anciens) sont conservés ; les propriétés disparues sont retirées.
   */
  function champsDepuisSchema(proprietes, anciens) {
    const precedents = new Map((Array.isArray(anciens) ? anciens : []).map((c) => [c.nom, c]));
    const champs = [];
    for (const nom of Object.keys(proprietes || {})) {
      const propriete = proprietes[nom];
      if (!propriete || !TYPES_GERES.includes(propriete.type)) continue;
      const ancien = precedents.get(nom);
      const options = optionsDe(propriete);
      if (ancien && ancien.type === propriete.type) {
        champs.push(Object.assign({}, ancien, { options }));
      } else {
        champs.push(Object.assign({ nom, type: propriete.type, options, consigne: '' }, devinerSource(nom, propriete.type)));
      }
    }
    // Le titre d'abord, puis l'ordre de Notion.
    champs.sort((a, b) => (a.type === 'title' ? -1 : 0) - (b.type === 'title' ? -1 : 0));
    return champs;
  }

  function titreNotion(objet) {
    const morceaux = objet && Array.isArray(objet.title) ? objet.title : [];
    return morceaux.map((m) => texte(m && m.plain_text)).join('').trim() || 'Sans titre';
  }

  function iconeNotion(objet) {
    const icone = objet && objet.icon;
    return icone && icone.type === 'emoji' && icone.emoji ? icone.emoji : '';
  }

  function nouvelleDestination(base) {
    return {
      id: identifiant('dest'),
      libelle: titreNotion(base),
      icone: iconeNotion(base) || '📌',
      description: '',
      dataSourceId: base.id,
      nomBase: titreNotion(base),
      urlBase: texte(base.url),
      majSchema: Date.now(),
      champs: champsDepuisSchema(base.properties, [])
    };
  }

  // ---------------------------------------------------------------------------
  // Variables et valeurs
  // ---------------------------------------------------------------------------

  /** Retire le nom du site en fin ou en début de titre ("Article | Le Monde" devient "Article"). */
  function nettoyerTitre(titre, site) {
    let t = texte(titre).replace(/\s+/g, ' ').trim();
    t = t.replace(/^\(\d+\+?\)\s*/, ''); // compteur de notifications "(3) Titre"
    const separateurs = [' | ', ' - ', ' \u2013 ', ' \u2014 ', ' · ', ' : '];
    const s = sansAccent(site).replace(/\.[a-z]{2,}$/, '');
    for (const sep of separateurs) {
      const morceaux = t.split(sep);
      if (morceaux.length < 2) continue;
      const dernier = sansAccent(morceaux[morceaux.length - 1]);
      const premier = sansAccent(morceaux[0]);
      if (s && (dernier.includes(s) || s.includes(dernier)) && dernier.length <= 40) {
        t = morceaux.slice(0, -1).join(sep).trim();
        break;
      }
      if (s && (premier === s) && morceaux.length > 1) {
        t = morceaux.slice(1).join(sep).trim();
        break;
      }
    }
    return t || texte(titre).trim();
  }

  function dateIso(valeur) {
    if (!valeur) return '';
    const direct = /^(\d{4})-(\d{2})-(\d{2})/.exec(texte(valeur));
    if (direct) return direct[0];
    const d = new Date(valeur);
    if (isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function aujourdhui(maintenant) {
    return dateIso(maintenant instanceof Date ? maintenant : new Date());
  }

  const LIBELLES_SOUS_TYPES = {
    post: 'Post LinkedIn', profil: 'Profil LinkedIn', article: 'Article', offre: 'Offre d\'emploi',
    entreprise: 'Page entreprise', video: 'Vidéo YouTube', short: 'Short YouTube', page: 'Page web'
  };

  /** Variables de gabarit tirées de la page capturée et de la réponse de l'IA. */
  function variablesDepuis(donnees, ia) {
    const d = donnees || {};
    const li = d.linkedin || {};
    const yt = d.youtube || {};
    const points = ia && Array.isArray(ia.pointsCles) ? ia.pointsCles : [];
    return {
      titre: texte(d.titre),
      titre_brut: texte(d.titreBrut || d.titre),
      url: texte(d.url),
      site: texte(d.site),
      auteur: texte(d.auteur),
      auteur_titre: texte(d.auteurTitre),
      auteur_url: texte(d.auteurUrl),
      description: texte(d.description),
      date: dateIso(d.date),
      selection: texte(d.selection),
      texte: texte(d.texte).slice(0, 1900),
      resume: texte(ia && ia.resume),
      points_cles: points.map((p) => '• ' + p).join('\n'),
      type: LIBELLES_SOUS_TYPES[d.sousType] || LIBELLES_SOUS_TYPES.page,
      duree: texte(yt.duree),
      vues: texte(yt.vues),
      reactions: texte(li.reactions),
      commentaires: texte(li.commentaires)
    };
  }

  function rendreGabarit(gabarit, variables) {
    return texte(gabarit)
      .replace(/\{([a-z_]+)\}/g, (tout, nom) => (Object.prototype.hasOwnProperty.call(variables || {}, nom) ? texte(variables[nom]) : tout))
      .replace(/[ \t]+\n/g, '\n')
      .trim();
  }

  function gabaritUtiliseIA(champ) {
    return champ.source === 'gabarit' && /\{(resume|points_cles)\}/.test(texte(champ.valeur));
  }

  function listeDe(valeur) {
    if (Array.isArray(valeur)) return valeur.map(texte).map((v) => v.trim()).filter(Boolean);
    return texte(valeur).split(',').map((v) => v.trim()).filter(Boolean);
  }

  /** Rapproche une valeur proposée d'une option existante (sans tenir compte de la casse ni des accents). */
  function optionProche(valeur, options) {
    const v = sansAccent(valeur).trim();
    if (!v) return '';
    const trouve = (options || []).find((o) => sansAccent(o).trim() === v);
    return trouve || texte(valeur).trim();
  }

  function cleChamp(destination, champ) {
    return destination.id + '::' + champ.nom;
  }

  /**
   * Valeur de départ d'un champ, avant toute retouche dans le panneau.
   * iaChamps : { "<idDestination>::<nom du champ>": [valeurs] } renvoyé par l'IA.
   */
  function valeurInitiale(destination, champ, variables, iaChamps, maintenant) {
    const propose = iaChamps && iaChamps[cleChamp(destination, champ)];
    const proposees = Array.isArray(propose) ? propose.map(texte).filter((v) => v.trim()) : [];
    switch (champ.type) {
      case 'checkbox':
        return champ.source === 'fixe' ? champ.valeur === true || champ.valeur === 'oui' : false;
      case 'date':
        if (champ.source === 'date_publication') return variables.date || aujourdhui(maintenant);
        if (champ.source === 'aujourdhui') return aujourdhui(maintenant);
        return '';
      case 'multi_select':
        if (champ.source === 'ia') return proposees.map((v) => optionProche(v, champ.options));
        if (champ.source === 'fixe') return listeDe(champ.valeur);
        return [];
      case 'select':
      case 'status':
        if (champ.source === 'ia') return proposees.length ? optionProche(proposees[0], champ.options) : '';
        if (champ.source === 'fixe') return texte(champ.valeur);
        return '';
      case 'files':
        return texte(champ.valeur) || 'couverture';
      default:
        if (champ.source === 'ia') return proposees.join('\n');
        if (champ.source === 'gabarit') return rendreGabarit(champ.valeur, variables);
        if (champ.source === 'fixe') return texte(champ.valeur);
        return '';
    }
  }

  function valeursInitiales(destination, variables, iaChamps, maintenant) {
    const valeurs = {};
    for (const champ of destination.champs || []) {
      if (!champ.actif) continue;
      valeurs[champ.nom] = valeurInitiale(destination, champ, variables, iaChamps, maintenant);
    }
    return valeurs;
  }

  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  function configParDefaut() {
    return {
      version: VERSION_CONFIG,
      notionJeton: '',
      iaFournisseur: 'deepseek',
      iaComptes: {},   // par fournisseur : { cle, modele, adresse }
      contexteIA: '',
      envoyerImages: true,
      cerveauUrl: '',
      cerveauJeton: '',
      cerveauUnivers: 'inbox',
      cerveauGenre: 'veille',
      destinations: [],
      formulaires: formulairesParDefaut()
    };
  }

  function comptesIA(brut) {
    const comptes = {};
    for (const id of IDS_FOURNISSEURS) {
      const c = brut && brut[id];
      if (!c) continue;
      comptes[id] = { cle: texte(c.cle).trim(), modele: texte(c.modele).trim(), adresse: texte(c.adresse).trim() };
    }
    return comptes;
  }

  /** Remet d'aplomb une configuration lue du stockage ou importée d'un fichier. */
  function normaliserConfig(brut) {
    const defaut = configParDefaut();
    const b = brut && typeof brut === 'object' ? brut : {};
    const config = {
      version: VERSION_CONFIG,
      notionJeton: texte(b.notionJeton).trim(),
      iaFournisseur: IDS_FOURNISSEURS.includes(b.iaFournisseur) ? b.iaFournisseur : 'deepseek',
      iaComptes: comptesIA(b.iaComptes),
      contexteIA: texte(b.contexteIA),
      envoyerImages: b.envoyerImages !== false,
      cerveauUrl: texte(b.cerveauUrl).trim(),
      cerveauJeton: texte(b.cerveauJeton).trim(),
      cerveauUnivers: ['elliacare', 'ocd', 'perso', 'inbox'].includes(b.cerveauUnivers) ? b.cerveauUnivers : 'inbox',
      cerveauGenre: ['veille', 'idee', 'post_je', 'post_nous'].includes(b.cerveauGenre) ? b.cerveauGenre : 'veille',
      destinations: [],
      formulaires: []
    };
    for (const d of Array.isArray(b.destinations) ? b.destinations : []) {
      if (!d || !d.dataSourceId) continue;
      config.destinations.push({
        id: texte(d.id) || identifiant('dest'),
        libelle: texte(d.libelle) || texte(d.nomBase) || 'Destination',
        icone: texte(d.icone) || '📌',
        description: texte(d.description),
        dataSourceId: texte(d.dataSourceId),
        nomBase: texte(d.nomBase),
        urlBase: texte(d.urlBase),
        majSchema: Number(d.majSchema) || 0,
        champs: (Array.isArray(d.champs) ? d.champs : [])
          .filter((c) => c && c.nom && TYPES_GERES.includes(c.type))
          .map((c) => ({
            nom: texte(c.nom),
            type: c.type,
            options: Array.isArray(c.options) ? c.options.map(texte) : [],
            actif: c.actif === true,
            source: (SOURCES_PAR_TYPE[c.type] || []).includes(c.source) ? c.source : SOURCES_PAR_TYPE[c.type][0],
            valeur: c.valeur == null ? '' : c.valeur,
            consigne: texte(c.consigne)
          }))
      });
    }
    const connues = new Set(config.destinations.map((d) => d.id));
    const formulaires = Array.isArray(b.formulaires) && b.formulaires.length ? b.formulaires : defaut.formulaires;
    for (const f of formulaires) {
      if (!f) continue;
      const destinations = (Array.isArray(f.destinations) ? f.destinations : []).filter((id) => connues.has(id));
      config.formulaires.push({
        id: texte(f.id) || identifiant('form'),
        nom: texte(f.nom) || 'Formulaire',
        icone: texte(f.icone) || '📝',
        type: ['linkedin', 'youtube', 'web'].includes(f.type) ? f.type : 'web',
        motifs: (Array.isArray(f.motifs) ? f.motifs : []).map(texte).map((m) => m.trim()).filter(Boolean),
        destinations,
        cochees: (Array.isArray(f.cochees) ? f.cochees : []).filter((id) => destinations.includes(id)),
        iaAuto: f.iaAuto === true,
        iaSuggere: f.iaSuggere !== false,
        contenu: Object.assign({}, CONTENU_PAR_DEFAUT, f.contenu && typeof f.contenu === 'object' ? f.contenu : {})
      });
    }
    // Les trois formulaires de base existent toujours.
    for (const base of defaut.formulaires) {
      if (!config.formulaires.some((f) => f.type === base.type && !f.motifs.length)) config.formulaires.push(base);
    }
    return config;
  }

  /** Une destination nouvelle est proposée dans tous les formulaires. */
  function ajouterDestination(config, destination) {
    config.destinations.push(destination);
    for (const f of config.formulaires) {
      if (!f.destinations.includes(destination.id)) f.destinations.push(destination.id);
    }
    return config;
  }

  function retirerDestination(config, id) {
    config.destinations = config.destinations.filter((d) => d.id !== id);
    for (const f of config.formulaires) {
      f.destinations = f.destinations.filter((x) => x !== id);
      f.cochees = f.cochees.filter((x) => x !== id);
    }
    return config;
  }

  /** Copie de la configuration sans les secrets, pour l'export vers un fichier. */
  function configExportable(config) {
    const copie = JSON.parse(JSON.stringify(normaliserConfig(config)));
    delete copie.notionJeton;
    for (const compte of Object.values(copie.iaComptes)) delete compte.cle;
    delete copie.cerveauJeton;
    return copie;
  }

  racine.CaptureModele = {
    VERSION_CONFIG, TYPES_GERES, SOURCES_PAR_TYPE, LIBELLES_SOURCES, LIBELLES_TYPES, VARIABLES,
    IDS_FOURNISSEURS, CONTENU_PAR_DEFAUT, LIBELLES_SOUS_TYPES,
    identifiant, hote, typeDePage, motifCorrespond, choisirFormulaire, formulairesParDefaut,
    devinerSource, champsDepuisSchema, nouvelleDestination, titreNotion, iconeNotion,
    nettoyerTitre, dateIso, aujourdhui, variablesDepuis, rendreGabarit, gabaritUtiliseIA,
    listeDe, optionProche, cleChamp, valeurInitiale, valeursInitiales,
    configParDefaut, normaliserConfig, ajouterDestination, retirerDestination, configExportable
  };
})(typeof self !== 'undefined' ? self : globalThis);
