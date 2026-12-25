// Tests unitaires des modules purs (modèle, blocs Notion, IA, Second Cerveau). Usage : node tests/tests-unitaires.js
const assert = require('node:assert/strict');
const { join } = require('node:path');

const lib = join(__dirname, '..', 'extension', 'lib');
for (const f of ['modele.js', 'notion.js', 'ia.js', 'cerveau.js']) require(join(lib, f));
const M = globalThis.CaptureModele;
const N = globalThis.CaptureNotion;
const IA = globalThis.CaptureIA;
const C = globalThis.CaptureCerveau;
const TIRET_LONG = '\u2014';

let reussis = 0;
const tests = [];
function test(nom, fonction) {
  tests.push({ nom, fonction });
}

const schema = {
  Nom: { type: 'title', title: {} },
  Lien: { type: 'url', url: {} },
  Tags: { type: 'multi_select', multi_select: { options: [{ name: 'IA' }, { name: 'Santé' }] } },
  'Priorité': { type: 'select', select: { options: [{ name: 'Haute' }, { name: 'Basse' }] } },
  'Résumé': { type: 'rich_text', rich_text: {} },
  'Date de publication': { type: 'date', date: {} },
  Lu: { type: 'checkbox', checkbox: {} },
  Lien2: { type: 'relation', relation: {} }
};
const base = { id: 'ds_1', title: [{ plain_text: 'Idées' }], icon: { type: 'emoji', emoji: '💡' }, url: 'https://www.notion.so/x', properties: schema };

test('type de page et choix du formulaire', () => {
  assert.equal(M.typeDePage('https://www.linkedin.com/feed/'), 'linkedin');
  assert.equal(M.typeDePage('https://youtu.be/abc'), 'youtube');
  assert.equal(M.typeDePage('https://exemple.fr/a'), 'web');
  const formulaires = M.formulairesParDefaut();
  formulaires.unshift({ id: 'f', nom: 'HAS', type: 'web', motifs: ['has-sante.fr/jcms'], destinations: [], cochees: [] });
  assert.equal(M.choisirFormulaire(formulaires, 'https://www.has-sante.fr/jcms/p_1').id, 'f');
  assert.equal(M.choisirFormulaire(formulaires, 'https://www.has-sante.fr/autre').id, 'form_web');
  assert.equal(M.choisirFormulaire(formulaires, 'https://www.youtube.com/watch?v=1').id, 'form_youtube');
});

test('destination déduite du schéma Notion', () => {
  const d = M.nouvelleDestination(base);
  assert.equal(d.libelle, 'Idées');
  assert.equal(d.icone, '💡');
  const noms = d.champs.map((c) => c.nom);
  assert.equal(noms[0], 'Nom');
  assert.ok(!noms.includes('Lien2'), 'les relations ne sont pas gérées');
  const par = Object.fromEntries(d.champs.map((c) => [c.nom, c]));
  assert.deepEqual([par.Nom.source, par.Nom.valeur], ['gabarit', '{titre}']);
  assert.equal(par.Lien.valeur, '{url}');
  assert.equal(par.Tags.source, 'ia');
  assert.deepEqual(par.Tags.options, ['IA', 'Santé']);
  assert.equal(par['Résumé'].valeur, '{resume}');
  assert.equal(par['Date de publication'].source, 'date_publication');
  assert.equal(par.Lu.actif, false);
});

test('valeurs initiales, gabarits et propositions de l\'IA', () => {
  const d = M.nouvelleDestination(base);
  const variables = M.variablesDepuis({ titre: 'Mon titre', url: 'https://exemple.fr/a', date: '2026-05-04T10:00:00Z' }, { resume: 'Un résumé.', pointsCles: ['a', 'b'] });
  const ia = { [d.id + '::Tags']: ['ia', 'Nouveau'], [d.id + '::Priorité']: ['haute'] };
  const v = M.valeursInitiales(d, variables, ia, new Date('2026-06-01T12:00:00'));
  assert.equal(v.Nom, 'Mon titre');
  assert.equal(v.Lien, 'https://exemple.fr/a');
  assert.deepEqual(v.Tags, ['IA', 'Nouveau'], 'option existante reprise avec sa casse');
  assert.equal(v['Priorité'], 'Haute');
  assert.equal(v['Résumé'], 'Un résumé.');
  assert.equal(v['Date de publication'], '2026-05-04');
});

test('configuration : normalisation et export sans secrets', () => {
  const config = M.configParDefaut();
  const d = M.nouvelleDestination(base);
  M.ajouterDestination(config, d);
  config.notionJeton = 'ntn_secret';
  config.iaFournisseur = 'ollama';
  config.iaComptes = { ollama: { cle: 'cle-secret', modele: 'gemma4' } };
  config.cerveauJeton = 'jeton';
  config.formulaires[0].cochees = [d.id, 'inconnue'];
  const propre = M.normaliserConfig(JSON.parse(JSON.stringify(config)));
  assert.deepEqual(propre.formulaires[0].cochees, [d.id]);
  assert.ok(propre.formulaires.every((f) => f.destinations.includes(d.id)));
  const exporte = JSON.stringify(M.configExportable(propre));
  assert.ok(!/secret|"cerveauJeton"/.test(exporte));
  M.retirerDestination(propre, d.id);
  assert.ok(propre.formulaires.every((f) => !f.destinations.length && !f.cochees.length));
});

test('nettoyage du titre', () => {
  assert.equal(M.nettoyerTitre('Un article utile | Le Monde', 'Le Monde'), 'Un article utile');
  assert.equal(M.nettoyerTitre('Titre ' + TIRET_LONG + ' Site', 'Site'), 'Titre');
});

test('propriétés Notion', () => {
  const d = M.nouvelleDestination(base);
  for (const c of d.champs) c.actif = true;
  const p = N.proprietesNotion(d.champs, {
    Nom: 'Titre', Lien: 'https://exemple.fr', Tags: ['IA', 'Santé'], 'Priorité': 'Haute',
    'Résumé': 'x'.repeat(4500), 'Date de publication': '2026-05-04', Lu: true
  }, {});
  assert.equal(p.Nom.title[0].text.content, 'Titre');
  assert.equal(p.Lien.url, 'https://exemple.fr');
  assert.deepEqual(p.Tags.multi_select.map((o) => o.name), ['IA', 'Santé']);
  assert.equal(p['Priorité'].select.name, 'Haute');
  assert.equal(p['Résumé'].rich_text.length, 3, 'texte découpé par tranches de 2000');
  assert.ok(p['Résumé'].rich_text.every((r) => r.text.content.length <= 2000));
  assert.equal(p['Date de publication'].date.start, '2026-05-04');
  assert.equal(p.Lu.checkbox, true);
  const vide = N.proprietesNotion(d.champs, { Nom: 'T', Lien: '', Tags: [], 'Priorité': '' }, {});
  assert.ok(!('Lien' in vide) && !('Priorité' in vide), 'un champ vide n\'est pas envoyé');
});

test('blocs de la page Notion', () => {
  const blocs = N.blocsPage({
    donnees: {
      type: 'youtube', url: 'https://www.youtube.com/watch?v=abc', titre: 'Vidéo', texte: 'Description', description: 'Description', sousType: 'video',
      elements: [{ t: 'p', s: [{ x: 'Description' }] }], youtube: { videoId: 'abc' }
    },
    ia: { resume: 'Résumé.', pointsCles: ['Un', 'Deux'] },
    contenu: M.CONTENU_PAR_DEFAUT,
    surlignages: ['Un passage'],
    transcription: { segments: [{ t: 0, texte: 'Bonjour' }, { t: 65, texte: 'la suite' }] },
    fichiers: { capture: '', images: {} }
  });
  const types = blocs.map((b) => b.type);
  assert.equal(types[0], 'callout');
  assert.ok(types.includes('bulleted_list_item') && types.includes('bookmark') && types.includes('quote') && types.includes('video'));
  const json = JSON.stringify(blocs);
  assert.ok(json.includes('Description') && json.includes('Bonjour') && json.includes('t=0'), 'transcription avec horodatage cliquable');
  const leger = N.blocsPage({ donnees: { type: 'web', url: 'https://exemple.fr', elements: [{ t: 'p', s: [{ x: 'Corps' }] }] }, ia: {}, contenu: { lien: true, corps: false }, surlignages: [], fichiers: {} });
  assert.deepEqual(leger.map((b) => b.type), ['bookmark']);
});

test('IA : fournisseur choisi, une clé par service', () => {
  const config = M.normaliserConfig({ iaFournisseur: 'deepseek', iaComptes: { deepseek: { cle: 'k1' }, ollama: { cle: 'k2' } } });
  const r = IA.reglages(config);
  assert.equal(r.adresse, 'https://api.deepseek.com/chat/completions');
  assert.deepEqual([r.cle, r.modele], ['k1', 'deepseek-flash']);
  assert.equal(IA.manque(config), '');
  assert.equal(IA.reglages(Object.assign({}, config, { iaFournisseur: 'ollama' })).cle, 'k2');
  assert.match(IA.manque(Object.assign({}, config, { iaFournisseur: 'mistral' })), /clé API Mistral/);
  assert.equal(IA.manque({ iaFournisseur: 'ollama_local', iaComptes: { ollama_local: { modele: 'gemma4' } } }), '', 'local : sans clé, http accepté');
  assert.match(IA.manque({ iaFournisseur: 'autre', iaComptes: { autre: { adresse: 'http://exemple.fr/v1', modele: 'm' } } }), /https/);
  assert.equal(M.normaliserConfig({ iaFournisseur: 'inconnu' }).iaFournisseur, 'deepseek');
  assert.deepEqual([...M.IDS_FOURNISSEURS].sort(), Object.keys(IA.FOURNISSEURS).sort());
});

test('IA : corps de requête et lecture de la réponse', () => {
  const d = M.nouvelleDestination(base);
  const r = IA.reglages({ iaFournisseur: 'deepseek' });
  const { corps } = IA.construireCorps({ donnees: { titre: 'T', texte: 'Contenu', type: 'web' }, destinations: [d], contexte: 'Formateur' }, r);
  assert.equal(corps.model, 'deepseek-flash');
  assert.deepEqual(corps.response_format, { type: 'json_object' });
  assert.deepEqual(corps.thinking, { type: 'disabled' });
  assert.equal(corps.messages[0].role, 'system');
  assert.match(corps.messages[0].content, /JSON/);
  assert.ok(corps.messages[1].content.includes(d.id + '::Tags'));
  const lu = IA.lireReponse('<think>{brouillon}</think>Voici : ' + JSON.stringify({
    resume: 'Un résumé ' + TIRET_LONG + ' net.', points_cles: 'a', destinations: [d.libelle, 'intrus'],
    cerveau: { univers: 'Elliacare', genre: 'veille' },
    champs: [{ cle: d.id + '::Tags', valeurs: 'IA' }, { cle: 'intrus::x', valeurs: ['y'] }]
  }), [d]);
  assert.ok(!lu.resume.includes(TIRET_LONG));
  assert.deepEqual(lu.pointsCles, ['a']);
  assert.deepEqual(lu.destinations, [d.id]);
  assert.deepEqual(lu.champs, { [d.id + '::Tags']: ['IA'] });
  assert.deepEqual(lu.cerveau, { univers: 'elliacare', genre: 'veille' });
  assert.throws(() => IA.lireReponse('pas du json', [d]), /illisible/);
});

test('Second Cerveau : chemin et note', () => {
  const quand = new Date('2026-12-20T10:00:00');
  assert.equal(C.cheminNote({ univers: 'elliacare', genre: 'veille', titre: 'L\'IA à l\'hôpital : état des lieux !', maintenant: quand }),
    '10_Elliacare/Veille/2026-12-20_l-ia-a-l-hopital-etat-des-lieux.md');
  assert.equal(C.cheminNote({ univers: 'perso', genre: 'post_je', titre: 'T', maintenant: quand }),
    '10_Elliacare/Idees-Posts-LinkedIn/Franck-Perso/2026-12-20_t.md', 'un post LinkedIn va toujours chez Elliacare');
  assert.equal(C.cheminNote({ univers: 'inbox', genre: 'idee', titre: 'T', maintenant: quand, essai: 2 }), '00_Inbox/2026-12-20_t-2.md');
  assert.equal(C.cheminNote({ univers: 'ocd', genre: 'idee', titre: 'T', maintenant: quand }), '20_OCD/Idees/2026-12-20_t.md');
  const note = C.noteMarkdown({
    donnees: { type: 'web', titre: 'Titre "cité"', url: 'https://exemple.fr/a', auteur: 'Jeanne', site: 'Exemple', texte: 'Le corps ' + TIRET_LONG + ' du texte.' },
    ia: { resume: 'Résumé.', pointsCles: ['Un'] }, surlignages: ['Passage'], univers: 'ocd', genre: 'veille', note: 'À relire', maintenant: quand
  });
  assert.ok(note.startsWith('---\ntype: veille\nunivers: ocd\nstatut: a-traiter\ncree: 2026-12-20\nsource: manuel\n'));
  assert.ok(note.includes('url: "https://exemple.fr/a"'));
  for (const morceau of ['# Titre "cité"', '## Ma note', '## Résumé', '- Un', '> Passage', '## Contenu']) assert.ok(note.includes(morceau), morceau);
  assert.ok(!note.includes(TIRET_LONG));
  const inbox = C.noteMarkdown({ donnees: { titre: 'T' }, univers: 'inbox', genre: 'veille', maintenant: quand });
  assert.ok(inbox.includes('univers: auto') && inbox.includes('statut: inbox'));
  assert.deepEqual(C.lireCorps('event: message\ndata: {"result":{"ok":1}}\n\n'), { result: { ok: 1 } });
});

(async () => {
  for (const t of tests) {
    try {
      await t.fonction();
      reussis++;
      console.log('  ok  ' + t.nom);
    } catch (e) {
      console.error('ECHEC ' + t.nom + '\n' + (e.stack || e));
      process.exitCode = 1;
    }
  }
  console.log(reussis + '/' + tests.length + ' tests unitaires réussis');
})();
