// Panneau latéral : lit la page, propose les destinations, remplit les champs (IA) et crée les pages Notion.

(function () {
  'use strict';

  const { h, vider, ajusterHauteur } = self.CaptureDom;
  const M = self.CaptureModele;
  const N = self.CaptureNotion;
  const IA = self.CaptureIA;
  const S = self.CaptureStockage;
  const X = self.CaptureExtraction;
  const C = self.CaptureCerveau;
  const $ = (id) => document.getElementById(id);

  const MAX_IMAGES_ENVOYEES = 12;
  const ONGLET_FORCE = Number(new URLSearchParams(location.search).get('onglet')) || 0;
  const EMOJI_PAGE = { linkedin: '💼', youtube: '🎬', web: '🔖' };

  const etat = {
    config: null,
    fenetre: null,
    onglet: null,
    donnees: null,
    transcription: null,
    formulaire: null,
    cochees: new Set(),      // destinations cochées
    suggerees: new Set(),    // destinations conseillées par l'IA
    cochesTouchees: false,
    ia: null,
    iaEnCours: false,
    valeurs: {},             // { idDestination: { nomChamp: valeur } }
    touches: new Set(),      // champs modifiés à la main ("idDestination::nom", "resume", "points")
    surlignages: [],
    capture: null,           // { blob, url }
    couverture: '',
    contenu: {},
    mode: 'notion',          // 'notion' ou 'cerveau'
    cerveau: { univers: 'inbox', genre: 'veille', touche: false, conseil: null },
    enregistrement: false,
    urlChargee: '',
    tour: 0                  // numéro de chargement, pour ignorer les réponses arrivées trop tard
  };

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------

  function alerter(message) {
    const zone = $('alerte');
    zone.textContent = message || '';
    zone.hidden = !message;
  }

  function messageDe(erreur) {
    if (erreur instanceof N.ErreurNotion || erreur instanceof IA.ErreurIA || erreur instanceof C.ErreurCerveau) return erreur.message;
    return 'Erreur inattendue : ' + (erreur && erreur.message ? erreur.message : String(erreur));
  }

  // ---------------------------------------------------------------------------
  // Données courantes
  // ---------------------------------------------------------------------------

  function destinationsDuFormulaire() {
    if (!etat.formulaire || !etat.config) return [];
    return etat.formulaire.destinations
      .map((id) => etat.config.destinations.find((d) => d.id === id))
      .filter(Boolean);
  }

  function destinationsCochees() {
    return destinationsDuFormulaire().filter((d) => etat.cochees.has(d.id));
  }

  function iaCourante() {
    return {
      resume: $('resume').value.trim(),
      pointsCles: $('points').value.split('\n').map((l) => l.replace(/^[\s•\-*]+/, '').trim()).filter(Boolean)
    };
  }

  function variables() {
    return M.variablesDepuis(etat.donnees, iaCourante());
  }

  /** Recalcule les champs que l'utilisateur n'a pas retouchés. */
  function recalculerValeurs() {
    const v = variables();
    const iaChamps = etat.ia ? etat.ia.champs : null;
    for (const destination of destinationsDuFormulaire()) {
      const valeurs = etat.valeurs[destination.id] || (etat.valeurs[destination.id] = {});
      for (const champ of destination.champs) {
        if (!champ.actif) continue;
        const cle = M.cleChamp(destination, champ);
        if (etat.touches.has(cle)) continue;
        valeurs[champ.nom] = M.valeurInitiale(destination, champ, v, iaChamps);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Rendu : source
  // ---------------------------------------------------------------------------

  function rendreSource() {
    const d = etat.donnees;
    $('source').hidden = !d;
    if (!d) return;
    $('type-contenu').textContent = M.LIBELLES_SOUS_TYPES[d.sousType] || M.LIBELLES_SOUS_TYPES.page;
    $('titre').value = d.titre || '';
    ajusterHauteur($('titre'), 120);

    const vignette = $('vignette');
    vignette.hidden = !d.image;
    vignette.onerror = () => { vignette.hidden = true; };
    if (d.image) vignette.src = d.image;

    const yt = d.youtube || {};
    const li = d.linkedin || {};
    const morceaux = [
      d.auteur,
      d.auteurTitre,
      d.type === 'web' ? d.site : '',
      M.dateIso(d.date) ? new Date(M.dateIso(d.date)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '',
      yt.duree ? yt.duree : '',
      li.reactions ? li.reactions + ' réactions' : ''
    ].filter(Boolean);
    $('meta').textContent = morceaux.join(' · ');

    const aide = $('aide-source');
    aide.hidden = true;
    if (d.type === 'linkedin' && d.sousType === 'post') {
      aide.hidden = false;
      aide.textContent = d.trouve
        ? 'Autre post ? Placez-le au milieu de l\'écran (ou sélectionnez un passage), puis cliquez sur ↻.'
        : 'Aucun post reconnu. Placez le post au milieu de l\'écran ou sélectionnez son texte, puis cliquez sur ↻.';
    }

    const texte = (d.texte || '').trim();
    $('apercu').hidden = !texte;
    $('apercu-titre').textContent = d.type === 'linkedin' ? 'Texte capturé' : (d.type === 'youtube' ? 'Description' : 'Contenu capturé') + ' (' + texte.length.toLocaleString('fr-FR') + ' caractères)';
    $('apercu-texte').textContent = texte.slice(0, 4000) + (texte.length > 4000 ? '…' : '');

    const ligne = $('ligne-transcription');
    ligne.hidden = !(d.type === 'youtube' && d.youtube);
    if (!ligne.hidden) {
      const segments = etat.transcription ? etat.transcription.segments.length : 0;
      $('etat-transcription').textContent = segments
        ? 'Transcription : ' + segments + ' segments' + (etat.transcription.automatique ? ' (sous-titres automatiques)' : '')
        : 'Transcription non récupérée.';
      $('chercher-transcription').hidden = segments > 0;
    }
  }

  // ---------------------------------------------------------------------------
  // Rendu : destinations
  // ---------------------------------------------------------------------------

  function rendreDestinations() {
    const liste = destinationsDuFormulaire();
    const zone = vider($('destinations'));
    $('rangement').hidden = !etat.donnees || !liste.length || etat.mode !== 'notion';
    for (const destination of liste) {
      const cochee = etat.cochees.has(destination.id);
      const conseillee = etat.suggerees.has(destination.id);
      const case_ = h('input', {
        type: 'checkbox', checked: cochee,
        on: {
          change: (e) => {
            etat.cochesTouchees = true;
            if (e.target.checked) etat.cochees.add(destination.id);
            else etat.cochees.delete(destination.id);
            rendreDestinations();
            rendreChamps();
            majBouton();
            verifierDoublons();
          }
        }
      });
      zone.appendChild(h('label', {
        class: 'destination' + (cochee ? ' cochee' : '') + (conseillee ? ' conseillee' : ''),
        title: (destination.description || 'Base Notion : ' + destination.nomBase) + (conseillee ? ' (conseillée par l\'IA)' : '')
      }, case_, h('span', { class: 'icone', text: destination.icone }), h('span', { text: destination.libelle }), conseillee ? h('span', { class: 'marque-ia', text: '✨' }) : null));
    }
    $('remplir').disabled = etat.iaEnCours || !etat.config.cleApi;
    $('remplir').title = etat.config.cleApi ? '' : 'Ajoutez une clé API Anthropic dans les options pour activer l\'IA.';
  }

  // ---------------------------------------------------------------------------
  // Rendu : champs des destinations cochées
  // ---------------------------------------------------------------------------

  function noter(destination, champ, valeur) {
    etat.valeurs[destination.id][champ.nom] = valeur;
    etat.touches.add(M.cleChamp(destination, champ));
  }

  function champTexte(destination, champ, valeur, multiligne) {
    if (multiligne) {
      const zone = h('textarea', {
        rows: champ.type === 'title' ? 2 : 3, value: valeur || '',
        on: {
          input: (e) => {
            noter(destination, champ, e.target.value);
            ajusterHauteur(e.target);
          }
        }
      });
      requestAnimationFrame(() => ajusterHauteur(zone));
      return zone;
    }
    const types = { url: 'url', email: 'email', phone_number: 'tel', number: 'text', date: 'date' };
    return h('input', {
      type: types[champ.type] || 'text', value: valeur || '',
      inputmode: champ.type === 'number' ? 'decimal' : null,
      on: { input: (e) => noter(destination, champ, e.target.value) }
    });
  }

  function champSelection(destination, champ, valeur) {
    if (champ.type === 'status') {
      const options = [''].concat(champ.options);
      if (valeur && !options.includes(valeur)) options.push(valeur);
      return h('select', { on: { change: (e) => noter(destination, champ, e.target.value) } },
        options.map((o) => h('option', { value: o, text: o || '(aucun)', selected: o === (valeur || '') })));
    }
    const idListe = 'liste-' + Math.random().toString(36).slice(2);
    return h('div', { class: 'avec-liste' },
      h('input', {
        type: 'text', list: idListe, value: valeur || '', placeholder: 'Choisir ou saisir une option',
        on: { input: (e) => noter(destination, champ, e.target.value) }
      }),
      h('datalist', { id: idListe }, champ.options.map((o) => h('option', { value: o }))));
  }

  function champMultiple(destination, champ, valeur) {
    const choisies = Array.isArray(valeur) ? valeur.slice() : [];
    const conteneur = h('div', { class: 'multi' });
    const idListe = 'liste-' + Math.random().toString(36).slice(2);
    const redessiner = () => {
      vider(conteneur);
      for (const option of choisies) {
        conteneur.appendChild(h('span', { class: 'pastille' + (champ.options.includes(option) ? '' : ' nouvelle'), title: champ.options.includes(option) ? '' : 'Nouvelle option, créée dans Notion à l\'enregistrement' },
          option,
          h('button', {
            type: 'button', 'aria-label': 'Retirer ' + option, text: '×',
            on: {
              click: () => {
                choisies.splice(choisies.indexOf(option), 1);
                noter(destination, champ, choisies.slice());
                redessiner();
              }
            }
          })));
      }
      const saisie = h('input', { type: 'text', list: idListe, placeholder: choisies.length ? 'Ajouter' : 'Ajouter une option' });
      const valider = () => {
        const nouvelle = M.optionProche(saisie.value.replace(/,/g, ' '), champ.options);
        if (!nouvelle) return;
        if (!choisies.includes(nouvelle)) choisies.push(nouvelle);
        noter(destination, champ, choisies.slice());
        redessiner();
        conteneur.querySelector('input').focus();
      };
      saisie.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ',') {
          e.preventDefault();
          valider();
        } else if (e.key === 'Backspace' && !saisie.value && choisies.length) {
          choisies.pop();
          noter(destination, champ, choisies.slice());
          redessiner();
          conteneur.querySelector('input').focus();
        }
      });
      saisie.addEventListener('change', () => {
        if (champ.options.includes(saisie.value)) valider();
      });
      saisie.addEventListener('blur', () => {
        if (saisie.value.trim()) valider();
      });
      conteneur.appendChild(saisie);
      conteneur.appendChild(h('datalist', { id: idListe }, champ.options.filter((o) => !choisies.includes(o)).map((o) => h('option', { value: o }))));
    };
    redessiner();
    return conteneur;
  }

  function controle(destination, champ) {
    const valeur = etat.valeurs[destination.id][champ.nom];
    switch (champ.type) {
      case 'title':
      case 'rich_text':
        return champTexte(destination, champ, valeur, true);
      case 'select':
      case 'status':
        return champSelection(destination, champ, valeur);
      case 'multi_select':
        return champMultiple(destination, champ, valeur);
      case 'checkbox':
        return h('input', { type: 'checkbox', checked: valeur === true, on: { change: (e) => noter(destination, champ, e.target.checked) } });
      case 'files':
        return h('select', { on: { change: (e) => noter(destination, champ, e.target.value) } },
          [['couverture', 'Image de couverture'], ['capture', 'Capture d\'écran'], ['aucune', 'Aucune']]
            .map(([v, libelle]) => h('option', { value: v, text: libelle, selected: v === (valeur || 'couverture') })));
      default:
        return champTexte(destination, champ, valeur, false);
    }
  }

  function rendreChamps() {
    const zone = vider($('champs'));
    if (!etat.donnees || etat.mode !== 'notion') return;
    for (const destination of destinationsCochees()) {
      const actifs = destination.champs.filter((c) => c.actif);
      const corps = h('div', { class: 'champs' });
      for (const champ of actifs) {
        const deIA = etat.ia && champ.source === 'ia' && (etat.ia.champs[M.cleChamp(destination, champ)] || []).length > 0;
        const attente = champ.source === 'ia' && !etat.ia;
        corps.appendChild(h('div', { class: 'champ' + (champ.type === 'checkbox' ? ' en-ligne' : '') },
          h('span', { class: 'libelle' }, champ.nom,
            deIA ? h('span', { class: 'marque-ia', title: 'Proposé par l\'IA', text: ' ✨' }) : null,
            attente ? h('span', { class: 'attente', text: etat.iaEnCours ? ' l\'IA réfléchit…' : ' à remplir par l\'IA' }) : null),
          controle(destination, champ)));
      }
      if (!actifs.length) corps.appendChild(h('p', { class: 'aide', text: 'Aucun champ activé pour cette destination. Réglez-la dans les options.' }));
      zone.appendChild(h('details', { class: 'carte destination-champs', open: true },
        h('summary', {}, h('span', { class: 'icone', text: destination.icone }), h('strong', { text: destination.libelle }),
          destination.nomBase && destination.nomBase !== destination.libelle ? h('span', { class: 'meta', text: ' dans ' + destination.nomBase }) : null),
        corps));
    }
  }

  // ---------------------------------------------------------------------------
  // Rendu : extraits, contenu de la page, bouton
  // ---------------------------------------------------------------------------

  function rendreExtraits() {
    $('extraits').hidden = !etat.donnees;
    const liste = vider($('liste-extraits'));
    if (!etat.surlignages.length) {
      liste.appendChild(h('li', { class: 'aide', text: 'Sélectionnez un passage dans la page, puis "+ Sélection" (ou clic droit, ou Alt+Maj+H).' }));
    }
    etat.surlignages.forEach((extrait, index) => {
      liste.appendChild(h('li', { class: 'extrait' },
        h('span', { text: extrait.length > 320 ? extrait.slice(0, 320) + '…' : extrait }),
        h('button', {
          type: 'button', class: 'bouton-icone', 'aria-label': 'Retirer cet extrait', text: '×',
          on: {
            click: () => {
              etat.surlignages.splice(index, 1);
              enregistrerSurlignages();
              rendreExtraits();
            }
          }
        })));
    });
  }

  async function enregistrerSurlignages() {
    if (!etat.onglet) return;
    const v = await chrome.storage.session.get('surlignages');
    const tous = v.surlignages && typeof v.surlignages === 'object' ? v.surlignages : {};
    tous[etat.onglet.id] = etat.surlignages.slice();
    await chrome.storage.session.set({ surlignages: tous });
  }

  function rendreContenu() {
    const d = etat.donnees;
    $('contenu-page').hidden = !d;
    if (!d) return;
    const libelleCorps = d.type === 'youtube' ? 'Vidéo et description' : (d.type === 'linkedin' ? 'Texte et images du post' : 'Contenu de l\'article');
    const options = [
      ['resume', 'Résumé et points clés'],
      ['lien', 'Lien vers la source'],
      ['corps', libelleCorps],
      d.type === 'youtube' ? ['transcription', 'Transcription'] : null,
      ['surlignages', 'Extraits surlignés'],
      ['couverture', 'Image de couverture']
    ].filter(Boolean);
    const zone = vider($('options-contenu'));
    for (const [cle, libelle] of options) {
      zone.appendChild(h('label', { class: 'case' },
        h('input', {
          type: 'checkbox', checked: etat.contenu[cle] !== false && !!etat.contenu[cle],
          on: {
            change: (e) => {
              etat.contenu[cle] = e.target.checked;
              rendreContenu();
            }
          }
        }), libelle));
    }

    $('apercu-capture').hidden = !etat.capture;
    if (etat.capture) $('image-capture').src = etat.capture.url;

    const images = (d.images || []).slice(0, 8);
    $('choix-couverture').hidden = !etat.contenu.couverture || images.length < 2;
    const grille = vider($('images'));
    for (const src of images) {
      grille.appendChild(h('button', {
        type: 'button', class: 'image' + (src === etat.couverture ? ' choisie' : ''), 'aria-label': 'Choisir cette image de couverture',
        on: {
          click: () => {
            etat.couverture = src;
            rendreContenu();
          }
        }
      }, h('img', { src, alt: '', loading: 'lazy' })));
    }
  }

  function cerveauPret() {
    return !!(etat.config && etat.config.cerveauUrl && etat.config.cerveauJeton);
  }

  function configCerveau() {
    return { url: etat.config.cerveauUrl, jeton: etat.config.cerveauJeton };
  }

  function rendreMode() {
    for (const bouton of $('mode').querySelectorAll('button')) {
      bouton.setAttribute('aria-pressed', String(bouton.dataset.mode === etat.mode));
    }
  }

  function rendreCerveau() {
    const zone = $('cerveau');
    zone.hidden = !etat.donnees || etat.mode !== 'cerveau';
    if (zone.hidden) return;
    const conseil = etat.cerveau.conseil || {};
    const puces = (id, liste, cle) => {
      const conteneur = vider($(id));
      for (const [valeur, info] of Object.entries(liste)) {
        const conseillee = conseil[cle] === valeur;
        conteneur.appendChild(h('button', {
          type: 'button', class: 'puce' + (conseillee ? ' conseillee' : ''), 'aria-pressed': String(etat.cerveau[cle] === valeur),
          title: conseillee ? 'Conseillé par l\'IA' : null,
          on: {
            click: () => {
              etat.cerveau[cle] = valeur;
              etat.cerveau.touche = true;
              rendreCerveau();
            }
          }
        }, info.icone + ' ' + info.libelle, conseillee ? h('span', { class: 'marque-ia', text: '✨' }) : null));
      }
    };
    puces('cerveau-univers', C.UNIVERS, 'univers');
    puces('cerveau-genre', C.GENRES, 'genre');
    const impose = C.GENRES[etat.cerveau.genre].universImpose;
    const reel = C.universEffectif(etat.cerveau.univers, etat.cerveau.genre);
    $('cerveau-chemin').textContent = 'Note : ' + C.cheminNote({ univers: etat.cerveau.univers, genre: etat.cerveau.genre, titre: $('titre').value })
      + (impose && reel !== etat.cerveau.univers ? ' (ce type se range toujours dans ' + C.UNIVERS[impose].libelle + ')' : '');
    $('remplir-cerveau').disabled = etat.iaEnCours || !etat.config.cleApi;
    $('remplir-cerveau').title = etat.config.cleApi ? '' : 'Ajoutez une clé API Anthropic dans les options pour activer l\'IA.';
  }

  function majBouton() {
    const bouton = $('enregistrer');
    const rapide = $('envoi-cerveau');
    if (etat.mode === 'cerveau') {
      rapide.hidden = true;
      bouton.disabled = etat.enregistrement || !etat.donnees || !cerveauPret();
      bouton.textContent = etat.enregistrement ? 'Envoi…' : 'Envoyer au Second Cerveau';
      return;
    }
    const nombre = destinationsCochees().length;
    rapide.hidden = !cerveauPret() || !etat.donnees;
    rapide.disabled = etat.enregistrement;
    bouton.disabled = etat.enregistrement || !etat.donnees || !etat.config.notionJeton || nombre === 0;
    if (etat.enregistrement) bouton.textContent = 'Enregistrement…';
    else if (nombre > 1) bouton.textContent = 'Enregistrer dans ' + nombre + ' bases Notion';
    else bouton.textContent = 'Enregistrer dans Notion';
  }

  function rendreAccueil() {
    const c = etat.config;
    let message = '';
    if (etat.mode === 'cerveau') {
      if (!cerveauPret()) message = 'Pour envoyer vers le Second Cerveau, renseignez son adresse et son jeton de service dans les options.';
    } else if (!c.notionJeton) message = 'Pour commencer, collez votre jeton d\'intégration Notion dans les options, puis ajoutez vos destinations (idée, source de formation, veille...).';
    else if (!c.destinations.length) message = 'Notion est connecté. Ajoutez maintenant au moins une destination : une base Notion dans laquelle ranger vos captures.';
    else if (etat.formulaire && !destinationsDuFormulaire().length) message = 'Le formulaire "' + etat.formulaire.nom + '" ne propose aucune destination. Cochez-en dans les options.';
    $('accueil').hidden = !message;
    $('accueil-texte').textContent = message;
  }

  function rendreFormulaires() {
    const choix = vider($('formulaire'));
    for (const f of etat.config.formulaires) {
      choix.appendChild(h('option', { value: f.id, text: f.icone + '  ' + f.nom, selected: etat.formulaire && f.id === etat.formulaire.id }));
    }
  }

  function toutRendre() {
    rendreFormulaires();
    rendreMode();
    rendreAccueil();
    rendreSource();
    rendreDestinations();
    rendreCerveau();
    $('synthese').hidden = !etat.donnees || (etat.mode === 'notion' && !destinationsDuFormulaire().length);
    // Les captures d'écran et la couverture ne concernent que Notion.
    $('capture-visible').closest('.ligne').hidden = etat.mode !== 'notion';
    rendreChamps();
    rendreExtraits();
    rendreContenu();
    majBouton();
  }

  // ---------------------------------------------------------------------------
  // Chargement de la page courante
  // ---------------------------------------------------------------------------

  function appliquerFormulaire(formulaire) {
    etat.formulaire = formulaire;
    const disponibles = new Set(destinationsDuFormulaire().map((d) => d.id));
    etat.cochees = new Set((formulaire ? formulaire.cochees : []).filter((id) => disponibles.has(id)));
    etat.suggerees = new Set();
    etat.cochesTouchees = false;
    etat.contenu = Object.assign({}, M.CONTENU_PAR_DEFAUT, formulaire ? formulaire.contenu : {});
    etat.valeurs = {};
    etat.touches = new Set();
    etat.ia = null;
    etat.cerveau = { univers: etat.config.cerveauUnivers, genre: etat.config.cerveauGenre, touche: false, conseil: null };
    $('resume').value = '';
    $('points').value = '';
    $('cerveau-note').value = '';
  }

  async function lireYoutube(ouvrirPanneau) {
    if (!etat.donnees || etat.donnees.type !== 'youtube' || !etat.donnees.youtube) return;
    try {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: etat.onglet.id }, world: 'MAIN', func: X.extraireYoutube, args: [!!ouvrirPanneau]
      });
      const resultat = r && r.result;
      if (!resultat) return;
      const d = etat.donnees;
      const details = resultat.details;
      if (details) {
        if (details.titre) d.titre = details.titre;
        if (details.chaine) d.auteur = details.chaine;
        if (details.chaineUrl && !d.auteurUrl) d.auteurUrl = details.chaineUrl;
        if (details.description) d.description = details.description;
        if (details.date) d.date = details.date;
        d.youtube.duree = details.duree || '';
        d.youtube.vues = details.vues || '';
        d.texte = d.description;
      }
      if (resultat.transcription && resultat.transcription.segments.length) etat.transcription = resultat.transcription;
    } catch (e) {
      // Lecteur inaccessible : on garde ce que la page affichait.
    }
  }

  async function charger() {
    const tour = ++etat.tour;
    alerter('');
    $('resultats').hidden = true;
    $('deja').hidden = true;
    etat.config = await S.lireConfig();
    const memoire = await chrome.storage.local.get('mode');
    etat.mode = memoire.mode === 'cerveau' ? 'cerveau' : 'notion';
    if (!etat.fenetre) etat.fenetre = (await chrome.windows.getCurrent()).id;
    // ?onglet=<id> : panneau ouvert dans un onglet et attaché à un autre (tests automatisés).
    const onglet = ONGLET_FORCE
      ? await chrome.tabs.get(ONGLET_FORCE).catch(() => null)
      : (await chrome.tabs.query({ active: true, windowId: etat.fenetre }))[0];
    etat.onglet = onglet || null;
    etat.donnees = null;
    etat.transcription = null;
    etat.capture = null;
    etat.urlChargee = onglet ? onglet.url || '' : '';

    if (!onglet || !/^https?:/i.test(onglet.url || '')) {
      appliquerFormulaire(M.choisirFormulaire(etat.config.formulaires, ''));
      toutRendre();
      alerter('Cette page ne peut pas être capturée (page interne du navigateur). Ouvrez une page web.');
      return;
    }

    let donnees = null;
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: onglet.id }, func: X.extrairePage });
      donnees = r && r.result;
    } catch (e) {
      donnees = null;
    }
    if (tour !== etat.tour) return;
    if (!donnees) {
      appliquerFormulaire(M.choisirFormulaire(etat.config.formulaires, onglet.url));
      toutRendre();
      alerter('Lecture de la page impossible (page protégée par le navigateur, ou encore en chargement). Réessayez avec ↻.');
      return;
    }
    if (donnees.type === 'web' || donnees.sousType === 'page') donnees.titre = M.nettoyerTitre(donnees.titre, donnees.site);
    etat.donnees = donnees;
    await lireYoutube(false);
    if (tour !== etat.tour) return;

    appliquerFormulaire(M.choisirFormulaire(etat.config.formulaires, onglet.url));
    etat.couverture = donnees.image || (donnees.images || [])[0] || '';
    const session = await chrome.storage.session.get('surlignages');
    etat.surlignages = ((session.surlignages || {})[onglet.id] || []).slice();

    recalculerValeurs();
    toutRendre();
    verifierDoublons();
    if (etat.formulaire && etat.formulaire.iaAuto && etat.config.cleApi && (destinationsDuFormulaire().length || etat.mode === 'cerveau')) remplirIA();
  }

  // ---------------------------------------------------------------------------
  // Déjà enregistré ?
  // ---------------------------------------------------------------------------

  async function verifierDoublons() {
    const tour = etat.tour;
    if (!etat.donnees) return;
    const liens = new Map();
    const historique = await S.lireHistorique();
    for (const entree of S.dansHistorique(historique, etat.donnees.url).concat(S.dansHistorique(historique, etat.urlChargee))) {
      for (const page of entree.pages || []) liens.set(page.url || page.libelle, (page.icone || '') + ' ' + page.libelle);
    }
    const afficher = () => {
      if (tour !== etat.tour) return;
      const zone = vider($('deja'));
      zone.hidden = liens.size === 0;
      if (!liens.size) return;
      zone.appendChild(h('span', { text: 'Déjà enregistré : ' }));
      [...liens.entries()].slice(0, 6).forEach(([url, libelle], i) => {
        if (i) zone.appendChild(document.createTextNode(', '));
        zone.appendChild(/^https?:/i.test(url)
          ? h('a', { href: url, target: '_blank', rel: 'noopener', text: libelle.trim() })
          : h('span', { text: libelle.trim() }));
      });
    };
    afficher();
    if (!etat.config.notionJeton) return;
    const client = N.creerClient({ jeton: etat.config.notionJeton, baseUrl: etat.config.notionUrl });
    for (const destination of destinationsCochees()) {
      const champUrl = destination.champs.find((c) => c.actif && c.type === 'url' && c.source === 'gabarit' && /\{url\}/.test(String(c.valeur)));
      if (!champUrl) continue;
      try {
        const page = await client.chercherParUrl(destination.dataSourceId, champUrl.nom, etat.donnees.url);
        if (page && page.url) {
          liens.set(page.url, destination.icone + ' ' + destination.libelle);
          afficher();
        }
      } catch (e) {
        // Vérification facultative : une erreur ici ne bloque rien.
      }
    }
  }

  // ---------------------------------------------------------------------------
  // IA
  // ---------------------------------------------------------------------------

  function etatIA(message) {
    // Le message suit la carte visible (Notion ou Second Cerveau).
    const carte = etat.mode === 'cerveau' ? $('cerveau') : $('rangement');
    if ($('etat-ia').parentElement !== carte) carte.appendChild($('etat-ia'));
    $('etat-ia').hidden = !message;
    $('etat-ia').textContent = message || '';
  }

  async function remplirIA() {
    if (etat.iaEnCours || !etat.donnees) return;
    const tour = etat.tour;
    etat.iaEnCours = true;
    alerter('');
    etatIA('L\'IA lit le contenu…');
    rendreDestinations();
    rendreCerveau();
    rendreChamps();
    try {
      const donnees = Object.assign({}, etat.donnees, { titre: $('titre').value.trim() || etat.donnees.titre });
      const resultat = await IA.remplir({
        donnees,
        destinations: destinationsDuFormulaire(),
        contexte: etat.config.contexteIA,
        transcription: etat.transcription,
        modele: etat.config.modele
      }, { cleApi: etat.config.cleApi, iaUrl: etat.config.iaUrl });
      if (tour !== etat.tour) return;
      etat.ia = resultat;
      if (!etat.touches.has('resume')) $('resume').value = resultat.resume;
      if (!etat.touches.has('points')) $('points').value = resultat.pointsCles.join('\n');
      ajusterHauteur($('resume'));
      ajusterHauteur($('points'));
      if (etat.formulaire.iaSuggere) {
        etat.suggerees = new Set(resultat.destinations);
        if (!etat.cochesTouchees) for (const id of resultat.destinations) etat.cochees.add(id);
      }
      if (resultat.cerveau && (resultat.cerveau.univers || resultat.cerveau.genre)) {
        etat.cerveau.conseil = resultat.cerveau;
        if (!etat.cerveau.touche) {
          if (resultat.cerveau.univers) etat.cerveau.univers = resultat.cerveau.univers;
          if (resultat.cerveau.genre) etat.cerveau.genre = resultat.cerveau.genre;
        }
      }
      recalculerValeurs();
      etatIA(resultat.tronque ? 'Contenu très long : l\'IA n\'en a lu que le début. La page Notion, elle, reçoit tout.' : '');
    } catch (e) {
      if (tour === etat.tour) {
        etatIA('');
        alerter(messageDe(e));
      }
    } finally {
      etat.iaEnCours = false;
      if (tour === etat.tour) {
        rendreDestinations();
        rendreCerveau();
        rendreChamps();
        majBouton();
        verifierDoublons();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Captures d'écran
  // ---------------------------------------------------------------------------

  async function capturer(avecZone) {
    if (!etat.onglet) return;
    alerter('');
    try {
      let zone = null;
      if (avecZone) {
        const [r] = await chrome.scripting.executeScript({ target: { tabId: etat.onglet.id }, func: X.choisirZone });
        zone = r && r.result;
        if (!zone) return;
      }
      const dataUrl = await chrome.tabs.captureVisibleTab(etat.onglet.windowId, { format: 'png' });
      let blob = await (await fetch(dataUrl)).blob();
      if (zone) {
        const image = await createImageBitmap(blob);
        const k = zone.ratio || 1;
        const toile = new OffscreenCanvas(Math.max(1, Math.round(zone.largeur * k)), Math.max(1, Math.round(zone.hauteur * k)));
        toile.getContext('2d').drawImage(image, Math.round(zone.x * k), Math.round(zone.y * k), toile.width, toile.height, 0, 0, toile.width, toile.height);
        blob = await toile.convertToBlob({ type: 'image/png' });
      }
      if (etat.capture) URL.revokeObjectURL(etat.capture.url);
      etat.capture = { blob, url: URL.createObjectURL(blob) };
      etat.contenu.capture = true;
      rendreContenu();
    } catch (e) {
      alerter('Capture d\'écran impossible sur cette page.');
    }
  }

  // ---------------------------------------------------------------------------
  // Enregistrement dans Notion
  // ---------------------------------------------------------------------------

  const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };

  async function televerser(client, url) {
    const reponse = await fetch(url, { credentials: 'omit' });
    if (!reponse.ok) throw new Error('image inaccessible');
    const blob = await reponse.blob();
    const extension = EXTENSIONS[blob.type];
    if (!extension) throw new Error('format non géré');
    return client.envoyerFichier(blob, 'image.' + extension);
  }

  /** Envoie dans Notion la capture, la couverture et les images du contenu. Un échec retombe sur un simple lien. */
  async function preparerFichiers(client) {
    const fichiers = { capture: '', images: {} };
    if (etat.capture && etat.contenu.capture) {
      fichiers.capture = await client.envoyerFichier(etat.capture.blob, 'capture.png');
    }
    if (!etat.config.envoyerImages) return fichiers;
    const urls = new Set();
    if (etat.contenu.couverture && etat.couverture) urls.add(etat.couverture);
    if (etat.contenu.corps) {
      for (const element of etat.donnees.elements || []) {
        if (element.t === 'img' && urls.size < MAX_IMAGES_ENVOYEES) urls.add(element.src);
      }
    }
    await Promise.all([...urls].map(async (url) => {
      try {
        fichiers.images[url] = await televerser(client, url);
      } catch (e) {
        // L'image restera un lien externe.
      }
    }));
    return fichiers;
  }

  async function enregistrer() {
    if (etat.enregistrement || !etat.donnees) return;
    const destinations = destinationsCochees();
    if (!destinations.length) return alerter('Cochez au moins une destination.');
    etat.enregistrement = true;
    majBouton();
    alerter('');
    const zone = vider($('resultats'));
    zone.hidden = true;

    const donnees = Object.assign({}, etat.donnees, { titre: $('titre').value.trim() || etat.donnees.titre });
    const ia = iaCourante();
    const client = N.creerClient({ jeton: etat.config.notionJeton, baseUrl: etat.config.notionUrl });
    const pages = [];
    const echecs = [];

    try {
      let fichiers = { capture: '', images: {} };
      try {
        fichiers = await preparerFichiers(client);
      } catch (e) {
        echecs.push({ libelle: 'Capture d\'écran', message: messageDe(e) });
      }
      const couvertureUrl = etat.contenu.couverture ? etat.couverture : '';
      const couvertureId = couvertureUrl ? fichiers.images[couvertureUrl] : '';
      const images = {
        couverture: couvertureUrl ? { id: couvertureId, url: couvertureUrl, nom: 'couverture' } : null,
        capture: fichiers.capture ? { id: fichiers.capture, nom: 'capture.png' } : null,
        aucune: null
      };
      const blocs = N.blocsPage({
        donnees, ia, contenu: etat.contenu, surlignages: etat.surlignages, transcription: etat.transcription, fichiers
      });

      for (const destination of destinations) {
        try {
          const corps = {
            parent: { type: 'data_source_id', data_source_id: destination.dataSourceId },
            properties: N.proprietesNotion(destination.champs, etat.valeurs[destination.id] || {}, images),
            icon: { type: 'emoji', emoji: EMOJI_PAGE[donnees.type] || EMOJI_PAGE.web }
          };
          if (couvertureId) corps.cover = { type: 'file_upload', file_upload: { id: couvertureId } };
          else if (/^https:\/\//i.test(couvertureUrl) && N.urlValide(couvertureUrl)) corps.cover = { type: 'external', external: { url: couvertureUrl } };
          const page = await client.creerPage(corps, blocs);
          pages.push({ libelle: destination.libelle, icone: destination.icone, url: page.url || '' });
        } catch (e) {
          echecs.push({ libelle: destination.icone + ' ' + destination.libelle, message: messageDe(e) });
        }
      }

      if (pages.length) {
        await S.ajouterHistorique({ url: donnees.url, urlOnglet: etat.urlChargee, titre: donnees.titre, type: donnees.type, pages });
      }
    } finally {
      etat.enregistrement = false;
    }

    zone.hidden = false;
    if (pages.length) zone.appendChild(h('h2', { text: pages.length > 1 ? pages.length + ' pages créées' : 'Page créée' }));
    for (const page of pages) {
      zone.appendChild(h('p', { class: 'succes' }, '✓ ',
        page.url ? h('a', { href: page.url, target: '_blank', rel: 'noopener', text: page.icone + ' ' + page.libelle }) : page.icone + ' ' + page.libelle));
    }
    for (const echec of echecs) {
      zone.appendChild(h('p', { class: 'echec' }, '✗ ' + echec.libelle + ' : ' + echec.message));
    }
    majBouton();
    if (pages.length) $('enregistrer').textContent = 'Enregistrer à nouveau';
    zone.scrollIntoView({ block: 'nearest' });
    verifierDoublons();
  }

  // ---------------------------------------------------------------------------
  // Envoi vers le Second Cerveau
  // ---------------------------------------------------------------------------

  async function envoyerCerveau() {
    if (etat.enregistrement || !etat.donnees) return;
    if (!cerveauPret()) return alerter('Renseignez l\'adresse et le jeton du Second Cerveau dans les options.');
    etat.enregistrement = true;
    majBouton();
    alerter('');
    const zone = vider($('resultats'));
    zone.hidden = true;
    const donnees = Object.assign({}, etat.donnees, { titre: $('titre').value.trim() || etat.donnees.titre });
    try {
      const resultat = await C.envoyer(configCerveau(), {
        donnees, ia: iaCourante(), surlignages: etat.surlignages, transcription: etat.transcription,
        univers: etat.cerveau.univers, genre: etat.cerveau.genre, note: $('cerveau-note').value, contenu: etat.contenu
      });
      await S.ajouterHistorique({
        url: donnees.url, urlOnglet: etat.urlChargee, titre: donnees.titre, type: donnees.type,
        pages: [{ libelle: 'Second Cerveau : ' + resultat.chemin, icone: '🧠', url: '' }]
      });
      zone.appendChild(h('h2', { text: 'Note créée dans le Second Cerveau' }));
      zone.appendChild(h('p', { class: 'succes' }, '✓ 🧠 ', h('span', { class: 'chemin', text: resultat.chemin })));
    } catch (e) {
      zone.appendChild(h('p', { class: 'echec', text: '✗ 🧠 ' + messageDe(e) }));
    } finally {
      etat.enregistrement = false;
    }
    zone.hidden = false;
    majBouton();
    zone.scrollIntoView({ block: 'nearest' });
    verifierDoublons();
  }

  async function changerMode(mode) {
    if (mode === etat.mode) return;
    etat.mode = mode;
    await chrome.storage.local.set({ mode });
    toutRendre();
    if (mode === 'cerveau' && !etat.ia && !etat.iaEnCours && etat.donnees && etat.formulaire && etat.formulaire.iaAuto && etat.config.cleApi) remplirIA();
  }

  // ---------------------------------------------------------------------------
  // Événements
  // ---------------------------------------------------------------------------

  let minuterie = null;
  function planifier() {
    if (ONGLET_FORCE) return;
    clearTimeout(minuterie);
    minuterie = setTimeout(async () => {
      if (etat.enregistrement) return;
      try {
        const [onglet] = await chrome.tabs.query({ active: true, windowId: etat.fenetre });
        if (onglet && onglet.url === etat.urlChargee && etat.onglet && onglet.id === etat.onglet.id) return;
      } catch (e) {
        // On recharge dans le doute.
      }
      charger();
    }, 500);
  }

  function brancher() {
    $('actualiser').addEventListener('click', () => charger());
    $('ouvrir-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
    $('accueil-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
    $('remplir').addEventListener('click', () => remplirIA());
    $('remplir-cerveau').addEventListener('click', () => remplirIA());
    $('enregistrer').addEventListener('click', () => (etat.mode === 'cerveau' ? envoyerCerveau() : enregistrer()));
    $('envoi-cerveau').addEventListener('click', () => envoyerCerveau());
    for (const bouton of $('mode').querySelectorAll('button')) bouton.addEventListener('click', () => changerMode(bouton.dataset.mode));
    $('capture-visible').addEventListener('click', () => capturer(false));
    $('capture-zone').addEventListener('click', () => capturer(true));
    $('retirer-capture').addEventListener('click', () => {
      if (etat.capture) URL.revokeObjectURL(etat.capture.url);
      etat.capture = null;
      etat.contenu.capture = false;
      rendreContenu();
    });

    $('formulaire').addEventListener('change', (e) => {
      const formulaire = etat.config.formulaires.find((f) => f.id === e.target.value);
      if (!formulaire) return;
      appliquerFormulaire(formulaire);
      recalculerValeurs();
      toutRendre();
      verifierDoublons();
    });

    $('titre').addEventListener('input', (e) => {
      if (!etat.donnees) return;
      etat.donnees.titre = e.target.value;
      ajusterHauteur(e.target, 120);
      rendreCerveau();
    });
    $('titre').addEventListener('change', () => {
      recalculerValeurs();
      rendreChamps();
    });
    for (const [id, cle] of [['resume', 'resume'], ['points', 'points']]) {
      $(id).addEventListener('input', (e) => {
        etat.touches.add(cle);
        ajusterHauteur(e.target);
      });
      $(id).addEventListener('change', () => {
        recalculerValeurs();
        rendreChamps();
      });
    }

    $('ajouter-selection').addEventListener('click', async () => {
      if (!etat.onglet) return;
      let selection = '';
      try {
        const resultats = await chrome.scripting.executeScript({ target: { tabId: etat.onglet.id, allFrames: true }, func: X.lireSelection });
        selection = ((resultats || []).find((r) => r && r.result) || {}).result || '';
      } catch (e) {
        selection = '';
      }
      if (!selection) return alerter('Aucun texte sélectionné dans la page.');
      alerter('');
      if (!etat.surlignages.includes(selection)) etat.surlignages.push(selection);
      await enregistrerSurlignages();
      rendreExtraits();
    });

    $('chercher-transcription').addEventListener('click', async () => {
      $('etat-transcription').textContent = 'Recherche de la transcription…';
      await lireYoutube(true);
      rendreSource();
      if (!etat.transcription) {
        $('etat-transcription').textContent = 'Transcription introuvable. Ouvrez le panneau "Transcription" de YouTube (sous la description), puis réessayez.';
      }
    });

    chrome.tabs.onActivated.addListener((info) => {
      if (info.windowId === etat.fenetre) planifier();
    });
    chrome.tabs.onUpdated.addListener((id, changement, onglet) => {
      if (onglet.active && onglet.windowId === etat.fenetre && (changement.url || changement.status === 'complete')) planifier();
    });

    chrome.storage.onChanged.addListener((changements, zone) => {
      if (zone === 'local' && changements.config && !etat.enregistrement) charger();
      if (zone !== 'session') return;
      if (changements.surlignages && etat.onglet) {
        etat.surlignages = (((changements.surlignages.newValue || {})[etat.onglet.id]) || []).slice();
        rendreExtraits();
      }
      const demande = changements.demande && changements.demande.newValue;
      if (demande && demande.action === 'enregistrer' && Date.now() - demande.horodatage < 5000) {
        if (etat.mode === 'cerveau') envoyerCerveau();
        else enregistrer();
      }
    });
  }

  // Exposé pour les tests automatisés (aucun effet en usage normal).
  self.capturePanneau = { etat, charger, remplirIA, enregistrer, envoyerCerveau, changerMode };

  brancher();
  charger().catch((e) => alerter(messageDe(e)));
})();
