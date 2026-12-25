// Page d'options : connexion Notion, IA, destinations (bases Notion) et formulaires.

(function () {
  'use strict';

  const { h, vider, aide } = self.CaptureDom;
  const C = self.CaptureCerveau;
  const M = self.CaptureModele;
  const N = self.CaptureNotion;
  const IA = self.CaptureIA;
  const S = self.CaptureStockage;
  const $ = (id) => document.getElementById(id);

  let config = null;
  let minuterie = null;
  const ouverts = new Set(); // blocs dépliés, conservés d'un rendu à l'autre

  // ---------------------------------------------------------------------------
  // Sauvegarde
  // ---------------------------------------------------------------------------

  function etatSauvegarde(message) {
    $('etat-sauvegarde').textContent = message;
  }

  async function sauver() {
    clearTimeout(minuterie);
    minuterie = null;
    const avance = { notionUrl: config.notionUrl, iaUrl: config.iaUrl };
    config = Object.assign(await S.ecrireConfig(config), avance);
    etatSauvegarde('Enregistré ✓');
  }

  /** Enregistre après une courte pause, pour ne pas écrire à chaque frappe. */
  function planifier() {
    etatSauvegarde('Enregistrement…');
    clearTimeout(minuterie);
    minuterie = setTimeout(() => sauver().catch((e) => etatSauvegarde('Échec : ' + e.message)), 400);
  }

  function messageDe(erreur) {
    return erreur && erreur.message ? erreur.message : String(erreur);
  }

  function client() {
    return N.creerClient({ jeton: config.notionJeton, baseUrl: config.notionUrl });
  }

  function etat(id, message, genre) {
    const zone = $(id);
    zone.textContent = message || '';
    zone.className = 'aide' + (genre ? ' ' + genre : '');
  }

  // ---------------------------------------------------------------------------
  // Destinations
  // ---------------------------------------------------------------------------

  function editeurValeur(champ) {
    const maj = (valeur) => {
      champ.valeur = valeur;
      planifier();
    };
    if (champ.source === 'gabarit') {
      const saisie = h('input', { type: 'text', value: champ.valeur || '', placeholder: '{titre}', on: { input: (e) => maj(e.target.value) } });
      const variables = h('div', { class: 'variables' }, Object.keys(M.VARIABLES).map((nom) => h('button', {
        type: 'button', title: M.VARIABLES[nom], text: '{' + nom + '}',
        on: {
          click: () => {
            saisie.value = (saisie.value ? saisie.value + ' ' : '') + '{' + nom + '}';
            maj(saisie.value);
          }
        }
      })));
      return h('div', { class: 'colonne' }, saisie, h('details', {}, h('summary', { class: 'aide', text: 'Variables disponibles (cliquez pour insérer)' }), variables));
    }
    if (champ.source === 'ia') {
      return h('input', {
        type: 'text', value: champ.consigne || '',
        placeholder: champ.type === 'multi_select' ? 'Consigne (facultative) : 2 à 4 thèmes' : 'Consigne pour l\'IA (facultative)',
        on: {
          input: (e) => {
            champ.consigne = e.target.value;
            planifier();
          }
        }
      });
    }
    if (champ.source === 'fixe') {
      if (champ.type === 'checkbox') {
        return h('label', { class: 'case' }, h('input', { type: 'checkbox', checked: champ.valeur === true, on: { change: (e) => maj(e.target.checked) } }), 'Cochée');
      }
      if (champ.type === 'select' || champ.type === 'status') {
        const options = [''].concat(champ.options);
        if (champ.valeur && !options.includes(champ.valeur)) options.push(champ.valeur);
        return h('select', { on: { change: (e) => maj(e.target.value) } },
          options.map((o) => h('option', { value: o, text: o || '(choisir)', selected: o === (champ.valeur || '') })));
      }
      return h('input', {
        type: 'text', value: M.listeDe(champ.valeur).join(', '), placeholder: 'Options séparées par des virgules',
        on: { input: (e) => maj(M.listeDe(e.target.value)) }
      });
    }
    if (champ.source === 'image') {
      return h('select', { on: { change: (e) => maj(e.target.value) } },
        [['couverture', 'Image de couverture'], ['capture', 'Capture d\'écran']]
          .map(([v, libelle]) => h('option', { value: v, text: libelle, selected: v === (champ.valeur || 'couverture') })));
    }
    return h('span', { class: 'aide', text: champ.source === 'manuel' ? 'Champ vide, à remplir dans le panneau.' : 'Automatique.' });
  }

  function ligneChamp(champ) {
    const celluleValeur = h('td', {}, editeurValeur(champ));
    const ligne = h('tr', { class: champ.actif ? '' : 'inactif' },
      h('td', {}, h('input', {
        type: 'checkbox', checked: champ.actif, 'aria-label': 'Remplir le champ ' + champ.nom,
        on: {
          change: (e) => {
            champ.actif = e.target.checked;
            ligne.className = champ.actif ? '' : 'inactif';
            planifier();
          }
        }
      })),
      h('td', {}, h('span', { class: 'nom-champ', text: champ.nom }), h('span', { class: 'aide', text: M.LIBELLES_TYPES[champ.type] || champ.type })),
      h('td', {}, h('select', {
        'aria-label': 'Source du champ ' + champ.nom,
        on: {
          change: (e) => {
            champ.source = e.target.value;
            if (champ.source === 'gabarit' && typeof champ.valeur !== 'string') champ.valeur = '';
            if (champ.source === 'fixe') champ.valeur = champ.type === 'checkbox' ? false : (champ.type === 'multi_select' ? [] : '');
            if (champ.source === 'image') champ.valeur = 'couverture';
            vider(celluleValeur).appendChild(editeurValeur(champ));
            planifier();
          }
        }
      }, M.SOURCES_PAR_TYPE[champ.type].map((s) => h('option', { value: s, text: M.LIBELLES_SOURCES[s], selected: s === champ.source })))),
      celluleValeur);
    return ligne;
  }

  function blocDestination(destination) {
    const resume = h('span', { text: destination.icone + ' ' + destination.libelle });
    const etatSchema = h('span', { class: 'aide', role: 'status' });
    const bloc = h('details', {
      class: 'bloc', open: ouverts.has(destination.id), dataset: { id: destination.id },
      on: {
        toggle: (e) => {
          if (e.target.open) ouverts.add(destination.id);
          else ouverts.delete(destination.id);
        }
      }
    },
    h('summary', {}, resume, h('span', { class: 'meta', text: 'base : ' + destination.nomBase })),
    h('div', { class: 'bloc-corps' },
      h('div', { class: 'grille' },
        h('label', {}, h('span', { class: 'libelle', text: 'Icône' }), h('input', {
          type: 'text', value: destination.icone, maxlength: 4,
          on: {
            input: (e) => {
              destination.icone = e.target.value.trim() || '📌';
              resume.textContent = destination.icone + ' ' + destination.libelle;
              planifier();
            },
            change: rendreFormulaires
          }
        })),
        h('label', {}, h('span', { class: 'libelle', text: 'Libellé de la case à cocher' }), h('input', {
          type: 'text', value: destination.libelle,
          on: {
            input: (e) => {
              destination.libelle = e.target.value.trim() || destination.nomBase || 'Destination';
              resume.textContent = destination.icone + ' ' + destination.libelle;
              planifier();
            },
            change: rendreFormulaires
          }
        }))),
      h('label', { class: 'colonne' }, h('span', { class: 'libelle' }, 'Quand cocher cette case ? (lu par l\'IA)', aide('Décrivez en une phrase le genre de contenu qui va dans cette base. L\'IA compare chaque page à ces descriptions et coche pour vous les destinations qui conviennent.\nExemple : "Étude, chiffre ou retour d\'expérience utilisable dans une formation IA pour soignants".')), h('input', {
        type: 'text', value: destination.description,
        placeholder: 'Exemple : contenu qui peut inspirer un post LinkedIn',
        on: {
          input: (e) => {
            destination.description = e.target.value;
            planifier();
          }
        }
      })),
      h('table', { class: 'champs' },
        h('thead', {}, h('tr', {}, h('th', {}), h('th', { text: 'Champ Notion' }), h('th', {}, 'Rempli par', aide('Texte avec variables : un modèle où {titre}, {url}, {auteur}... sont remplacés par les données de la page.\nRempli par l\'IA : l\'IA propose la valeur (elle choisit parmi les options existantes de la base), vous validez dans le panneau.\nValeur fixe : toujours la même valeur, par exemple un statut "À lire".\nÀ la main : le champ apparaît vide dans le panneau.\nLa case de gauche active ou non le champ : un champ décoché est laissé vide dans Notion.')), h('th', { text: 'Valeur ou consigne' }))),
        h('tbody', {}, destination.champs.map(ligneChamp))),
      destination.champs.length ? null : h('p', { class: 'aide', text: 'Aucun champ exploitable dans cette base.' }),
      h('div', { class: 'ligne' },
        h('button', {
          class: 'bouton discret', type: 'button', text: '↻ Relire les champs depuis Notion',
          on: {
            click: async () => {
              etatSchema.textContent = 'Lecture…';
              try {
                const base = await client().lireBase(destination.dataSourceId);
                destination.champs = M.champsDepuisSchema(base.properties, destination.champs);
                destination.nomBase = M.titreNotion(base) || destination.nomBase;
                destination.majSchema = Date.now();
                await sauver();
                rendreDestinations();
              } catch (e) {
                etatSchema.textContent = messageDe(e);
              }
            }
          }
        }),
        destination.urlBase ? h('a', { href: destination.urlBase, target: '_blank', rel: 'noopener', text: 'Ouvrir la base' }) : null,
        h('button', {
          class: 'bouton discret danger', type: 'button', text: 'Retirer cette destination',
          on: {
            click: () => {
              if (!confirm('Retirer la destination "' + destination.libelle + '" ? La base Notion n\'est pas touchée.')) return;
              M.retirerDestination(config, destination.id);
              planifier();
              rendreDestinations();
              rendreFormulaires();
            }
          }
        }),
        etatSchema)));
    return bloc;
  }

  function rendreDestinations() {
    const zone = vider($('destinations'));
    for (const destination of config.destinations) zone.appendChild(blocDestination(destination));
  }

  async function chercherBases() {
    const liste = vider($('bases'));
    if (!config.notionJeton) return etat('etat-bases', 'Collez d\'abord le jeton Notion (étape 1).', 'echec');
    etat('etat-bases', 'Recherche…');
    try {
      const bases = await client().rechercherBases($('recherche-base').value);
      etat('etat-bases', bases.length
        ? bases.length + ' base(s) trouvée(s).'
        : 'Aucune base visible. Dans Notion, ouvrez la base, menu "..." puis "Connexions", et ajoutez votre intégration.');
      for (const base of bases) {
        const bouton = h('button', {
          class: 'bouton', type: 'button', text: 'Ajouter',
          on: {
            click: async () => {
              bouton.disabled = true;
              try {
                const complete = await client().lireBase(base.id);
                const destination = M.nouvelleDestination(Object.assign({}, base, complete));
                if (!destination.urlBase) destination.urlBase = N.urlBase(complete);
                M.ajouterDestination(config, destination);
                ouverts.add(destination.id);
                await sauver();
                rendreDestinations();
                rendreFormulaires();
                etat('etat-bases', '"' + destination.libelle + '" ajoutée. Vérifiez ses champs ci-dessus.', 'succes');
              } catch (e) {
                etat('etat-bases', messageDe(e), 'echec');
              } finally {
                bouton.disabled = false;
              }
            }
          }
        });
        const deja = config.destinations.filter((d) => d.dataSourceId === base.id).length;
        liste.appendChild(h('li', {},
          h('span', {}, (M.iconeNotion(base) || '🗂️') + ' ' + (M.titreNotion(base) || 'Sans titre'),
            deja ? h('span', { class: 'aide', text: '  (déjà ajoutée)' }) : null),
          bouton));
      }
    } catch (e) {
      etat('etat-bases', messageDe(e), 'echec');
    }
  }

  // ---------------------------------------------------------------------------
  // Formulaires
  // ---------------------------------------------------------------------------

  const LIBELLES_CONTENU = {
    resume: 'Résumé et points clés', lien: 'Lien vers la source', corps: 'Contenu (texte, images, vidéo)',
    transcription: 'Transcription (YouTube)', surlignages: 'Extraits surlignés', couverture: 'Image de couverture'
  };

  function blocFormulaire(formulaire) {
    const deBase = !formulaire.motifs.length && ['form_linkedin', 'form_youtube', 'form_web'].includes(formulaire.id);
    const cle = 'f:' + formulaire.id;
    const resume = h('span', { text: formulaire.icone + ' ' + formulaire.nom });
    const corps = h('div', { class: 'bloc-corps' });

    if (!deBase) {
      corps.appendChild(h('div', { class: 'grille' },
        h('label', {}, h('span', { class: 'libelle', text: 'Icône' }), h('input', {
          type: 'text', value: formulaire.icone, maxlength: 4,
          on: {
            input: (e) => {
              formulaire.icone = e.target.value.trim() || '📝';
              resume.textContent = formulaire.icone + ' ' + formulaire.nom;
              planifier();
            }
          }
        })),
        h('label', {}, h('span', { class: 'libelle', text: 'Nom' }), h('input', {
          type: 'text', value: formulaire.nom,
          on: {
            input: (e) => {
              formulaire.nom = e.target.value.trim() || 'Formulaire';
              resume.textContent = formulaire.icone + ' ' + formulaire.nom;
              planifier();
            }
          }
        }))));
      corps.appendChild(h('label', { class: 'colonne' },
        h('span', { class: 'libelle' }, 'Sites concernés, séparés par des virgules', aide('Un nom de domaine (lemonde.fr) couvre tout le site et ses sous-domaines. Ajoutez un chemin pour viser une rubrique (has-sante.fr/jcms).\nDès qu\'une page correspond, ce formulaire remplace le formulaire général.')),
        h('input', {
          type: 'text', value: formulaire.motifs.join(', '), placeholder: 'lemonde.fr, has-sante.fr/jcms',
          on: {
            input: (e) => {
              formulaire.motifs = M.listeDe(e.target.value);
              planifier();
            }
          }
        })));
    }

    const lignes = h('div', { class: 'choix' });
    if (!config.destinations.length) lignes.appendChild(h('span', { class: 'aide', text: 'Ajoutez d\'abord une destination (étape 3).' }));
    for (const destination of config.destinations) {
      const proposee = formulaire.destinations.includes(destination.id);
      const caseCochee = h('input', {
        type: 'checkbox', checked: formulaire.cochees.includes(destination.id), disabled: !proposee,
        on: {
          change: (e) => {
            formulaire.cochees = formulaire.cochees.filter((id) => id !== destination.id);
            if (e.target.checked) formulaire.cochees.push(destination.id);
            planifier();
          }
        }
      });
      lignes.appendChild(h('span', { class: 'ligne' },
        h('label', { class: 'case' }, h('input', {
          type: 'checkbox', checked: proposee,
          on: {
            change: (e) => {
              formulaire.destinations = formulaire.destinations.filter((id) => id !== destination.id);
              if (e.target.checked) formulaire.destinations.push(destination.id);
              else {
                formulaire.cochees = formulaire.cochees.filter((id) => id !== destination.id);
                caseCochee.checked = false;
              }
              caseCochee.disabled = !e.target.checked;
              planifier();
            }
          }
        }), destination.icone + ' ' + destination.libelle),
        h('label', { class: 'case aide' }, caseCochee, 'cochée d\'office')));
    }
    corps.appendChild(h('div', { class: 'colonne' }, h('span', { class: 'libelle' }, 'Destinations proposées', aide('Première case : la destination apparaît dans le panneau pour ce type de page.\n"Cochée d\'office" : elle est déjà cochée à l\'ouverture, sans attendre l\'avis de l\'IA. Pratique pour une base où tout doit aller.')), lignes));

    const bascule = (propriete, libelle) => h('label', { class: 'case' }, h('input', {
      type: 'checkbox', checked: formulaire[propriete],
      on: {
        change: (e) => {
          formulaire[propriete] = e.target.checked;
          planifier();
        }
      }
    }), libelle);
    corps.appendChild(h('div', { class: 'colonne' },
      h('span', { class: 'libelle' }, 'Automatismes IA', aide('Lancer l\'IA dès l\'ouverture : le résumé, les champs et le conseil de rangement arrivent seuls, sans clic. Chaque ouverture du panneau consomme alors un appel à l\'IA.\nLaisser l\'IA cocher : les destinations qu\'elle conseille sont cochées pour vous, tant que vous n\'avez pas touché aux cases. Sinon elles sont seulement signalées par ✨.')),
      bascule('iaAuto', 'Lancer l\'IA dès l\'ouverture du panneau (sinon, bouton "Remplir avec l\'IA")'),
      bascule('iaSuggere', 'Laisser l\'IA cocher les destinations qu\'elle conseille')));

    corps.appendChild(h('div', { class: 'colonne' },
      h('span', { class: 'libelle', text: 'Contenu de la page Notion, par défaut' }),
      h('div', { class: 'choix' }, Object.keys(LIBELLES_CONTENU)
        .filter((c) => c !== 'transcription' || formulaire.type === 'youtube')
        .map((c) => h('label', { class: 'case' }, h('input', {
          type: 'checkbox', checked: formulaire.contenu[c] !== false,
          on: {
            change: (e) => {
              formulaire.contenu[c] = e.target.checked;
              planifier();
            }
          }
        }), LIBELLES_CONTENU[c])))));

    if (!deBase) {
      corps.appendChild(h('div', {}, h('button', {
        class: 'bouton discret danger', type: 'button', text: 'Supprimer ce formulaire',
        on: {
          click: () => {
            config.formulaires = config.formulaires.filter((f) => f !== formulaire);
            planifier();
            rendreFormulaires();
          }
        }
      })));
    }

    return h('details', {
      class: 'bloc', open: ouverts.has(cle),
      on: {
        toggle: (e) => {
          if (e.target.open) ouverts.add(cle);
          else ouverts.delete(cle);
        }
      }
    }, h('summary', {}, resume, h('span', {
      class: 'meta',
      text: deBase ? 'formulaire de base' : (formulaire.motifs.join(', ') || 'aucun site indiqué')
    })), corps);
  }

  function rendreFormulaires() {
    const zone = vider($('formulaires'));
    for (const formulaire of config.formulaires) zone.appendChild(blocFormulaire(formulaire));
  }

  // ---------------------------------------------------------------------------
  // Historique
  // ---------------------------------------------------------------------------

  async function rendreHistorique() {
    const historique = await S.lireHistorique();
    $('etat-historique').textContent = historique.length + ' capture(s) dans l\'historique local.';
    const liste = vider($('historique'));
    for (const entree of historique.slice(0, 50)) {
      liste.appendChild(h('li', {},
        h('span', { class: 'aide', text: new Date(entree.date).toLocaleDateString('fr-FR') }),
        h('a', { href: entree.url, target: '_blank', rel: 'noopener', text: (entree.titre || entree.url || '').slice(0, 90) }),
        (entree.pages || []).map((p) => (p.url
          ? h('a', { href: p.url, target: '_blank', rel: 'noopener', text: (p.icone || '') + ' ' + p.libelle })
          : h('span', { text: (p.icone || '') + ' ' + p.libelle })))));
    }
  }

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------

  /** Réglages du service IA choisi (créés au premier usage). */
  function compteIA() {
    const id = config.iaFournisseur;
    if (!config.iaComptes[id]) config.iaComptes[id] = { cle: '', modele: '', adresse: '' };
    return config.iaComptes[id];
  }

  /** À l'import d'un fichier, les clés restent celles de ce navigateur. */
  function avecCles(importes) {
    const comptes = Object.assign({}, importes);
    for (const [id, compte] of Object.entries(config.iaComptes)) {
      // Une adresse importée différente ne doit pas recevoir la clé existante.
      const adresse = comptes[id] ? comptes[id].adresse || '' : compte.adresse;
      comptes[id] = Object.assign({}, compte, comptes[id], { cle: adresse === compte.adresse ? compte.cle : '' });
    }
    return comptes;
  }

  function rendreIA() {
    const f = IA.FOURNISSEURS[config.iaFournisseur];
    const compte = config.iaComptes[config.iaFournisseur] || {};
    $('ia-bloc-adresse').hidden = config.iaFournisseur !== 'autre';
    $('ia-adresse').value = compte.adresse || '';
    $('ia-cle').value = compte.cle || '';
    $('ia-cle').placeholder = f.cleRequise ? 'Collez la clé ' + f.nom : 'Facultative';
    $('ia-lien-cle').hidden = !f.cles;
    $('ia-lien-cle').href = f.cles || '#';
    $('ia-modele').value = compte.modele || '';
    $('ia-modele').placeholder = f.modele || 'Nom du modèle';
    vider($('ia-modeles')).append(...f.modeles.map((m) => h('option', { value: m })));
  }

  function brancher() {
    const lier = (id, propriete, lire) => {
      $(id).addEventListener('input', (e) => {
        config[propriete] = lire ? lire(e.target) : e.target.value;
        planifier();
      });
    };
    lier('notion-jeton', 'notionJeton', (el) => el.value.trim());
    $('ia-fournisseur').addEventListener('change', (e) => {
      config.iaFournisseur = e.target.value;
      etat('etat-ia', '');
      rendreIA();
      planifier();
    });
    for (const [id, propriete] of [['ia-cle', 'cle'], ['ia-modele', 'modele'], ['ia-adresse', 'adresse']]) {
      $(id).addEventListener('input', (e) => {
        compteIA()[propriete] = e.target.value.trim();
        planifier();
      });
    }
    lier('contexte-ia', 'contexteIA');
    lier('envoyer-images', 'envoyerImages', (el) => el.checked);
    lier('cerveau-url', 'cerveauUrl', (el) => el.value.trim());
    lier('cerveau-jeton', 'cerveauJeton', (el) => el.value.trim());
    lier('cerveau-univers', 'cerveauUnivers');
    lier('cerveau-genre', 'cerveauGenre');

    $('tester-cerveau').addEventListener('click', async () => {
      if (!config.cerveauUrl || !config.cerveauJeton) return etat('etat-cerveau', 'Renseignez l\'adresse et le jeton.', 'echec');
      etat('etat-cerveau', 'Test en cours…');
      try {
        await C.tester({ url: config.cerveauUrl, jeton: config.cerveauJeton });
        etat('etat-cerveau', 'Connecté : le Second Cerveau accepte les écritures.', 'succes');
      } catch (e) {
        etat('etat-cerveau', messageDe(e), 'echec');
      }
    });

    $('tester-notion').addEventListener('click', async () => {
      if (!config.notionJeton) return etat('etat-notion', 'Collez le jeton d\'intégration.', 'echec');
      etat('etat-notion', 'Test en cours…');
      try {
        const moi = await client().moi();
        etat('etat-notion', 'Connecté : ' + moi.nom + (moi.espace ? ' (espace ' + moi.espace + ')' : '') + '.', 'succes');
      } catch (e) {
        etat('etat-notion', messageDe(e), 'echec');
      }
    });

    $('tester-ia').addEventListener('click', async () => {
      const absent = IA.manque(config);
      if (absent) return etat('etat-ia', absent, 'echec');
      etat('etat-ia', 'Test en cours…');
      try {
        await IA.testerCle(config);
        etat('etat-ia', 'Connecté : le modèle répond.', 'succes');
      } catch (e) {
        etat('etat-ia', messageDe(e), 'echec');
      }
    });

    $('chercher-bases').addEventListener('click', chercherBases);
    $('recherche-base').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') chercherBases();
    });

    $('ajouter-formulaire').addEventListener('click', () => {
      const formulaire = {
        id: M.identifiant('form'), nom: 'Nouveau site', icone: '📝', type: 'web', motifs: [],
        destinations: config.destinations.map((d) => d.id), cochees: [], iaAuto: false, iaSuggere: true,
        contenu: Object.assign({}, M.CONTENU_PAR_DEFAUT, { transcription: false })
      };
      config.formulaires.unshift(formulaire);
      ouverts.add('f:' + formulaire.id);
      planifier();
      rendreFormulaires();
    });

    $('exporter').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(M.configExportable(config), null, 2)], { type: 'application/json' });
      const lien = h('a', { href: URL.createObjectURL(blob), download: 'capture-notion-reglages.json' });
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      setTimeout(() => URL.revokeObjectURL(lien.href), 1000);
    });
    $('importer').addEventListener('click', () => $('fichier-import').click());
    $('fichier-import').addEventListener('change', async (e) => {
      const fichier = e.target.files[0];
      e.target.value = '';
      if (!fichier) return;
      try {
        const importe = JSON.parse(await fichier.text());
        if (!importe || typeof importe !== 'object' || !Array.isArray(importe.destinations)) throw new Error('fichier non reconnu');
        // Les secrets ne voyagent pas dans l'export : on garde ceux du navigateur.
        config = Object.assign(M.normaliserConfig(Object.assign({}, importe, { notionJeton: config.notionJeton, cerveauJeton: config.cerveauJeton, iaComptes: avecCles(importe.iaComptes) })),
          { notionUrl: config.notionUrl, iaUrl: config.iaUrl });
        await sauver();
        toutRendre();
        etatSauvegarde('Réglages importés ✓');
      } catch (erreur) {
        etatSauvegarde('Import impossible : ' + messageDe(erreur));
      }
    });

    $('vider-historique').addEventListener('click', async () => {
      if (!confirm('Vider l\'historique local des captures ? Les pages Notion ne sont pas touchées.')) return;
      await chrome.storage.local.set({ historique: [] });
      rendreHistorique();
    });

    window.addEventListener('beforeunload', () => {
      if (minuterie) sauver();
    });
  }

  function toutRendre() {
    $('notion-jeton').value = config.notionJeton;
    vider($('ia-fournisseur')).append(...Object.entries(IA.FOURNISSEURS).map(([v, f]) => h('option', { value: v, text: f.libelle, selected: v === config.iaFournisseur })));
    rendreIA();
    $('contexte-ia').value = config.contexteIA;
    $('envoyer-images').checked = config.envoyerImages;
    $('cerveau-url').value = config.cerveauUrl;
    $('cerveau-jeton').value = config.cerveauJeton;
    vider($('cerveau-univers')).append(...Object.entries(C.UNIVERS).map(([v, u]) => h('option', { value: v, text: u.icone + ' ' + u.libelle, selected: v === config.cerveauUnivers })));
    vider($('cerveau-genre')).append(...Object.entries(C.GENRES).map(([v, g]) => h('option', { value: v, text: g.icone + ' ' + g.libelle, selected: v === config.cerveauGenre })));
    rendreDestinations();
    rendreFormulaires();
    rendreHistorique();
  }

  async function demarrer() {
    config = await S.lireConfig();
    brancher();
    toutRendre();
  }

  demarrer();
})();
