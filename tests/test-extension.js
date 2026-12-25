// Test de bout en bout : charge l'extension dans Chromium (Playwright) avec de faux serveurs Notion, service IA et
// Second Cerveau, et des pages LinkedIn, YouTube et web simulées. Aucun appel réel, aucun secret.
// Usage : node tests/test-extension.js
//
// Le panneau latéral ne peut pas être ouvert par un automate : le test ouvre panneau.html dans un onglet,
// attaché à l'onglet de la page simulée (paramètre ?onglet=<id>). Les captures d'écran ne sont pas couvertes.

const { cpSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const http = require('node:http');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');

let playwright;
try {
  playwright = require('playwright');
} catch (e) {
  playwright = require('/opt/node-tools/node_modules/playwright');
}
const { chromium } = playwright;

const racine = join(__dirname, '..');
const dossierCaptures = join(racine, 'tests', 'captures');
const TIRET_LONG = '\u2014';

// -----------------------------------------------------------------------------
// Faux serveurs
// -----------------------------------------------------------------------------

function lireCorps(req) {
  return new Promise((resolve) => {
    const morceaux = [];
    req.on('data', (m) => morceaux.push(m));
    req.on('end', () => resolve(Buffer.concat(morceaux)));
  });
}

function demarrer(gestionnaire, tls) {
  const serveur = (tls ? https : http).createServer(tls || {}, async (req, res) => {
    try {
      const corps = await lireCorps(req);
      await gestionnaire(req, res, corps);
    } catch (e) {
      res.writeHead(500);
      res.end(String(e));
    }
  });
  return new Promise((resolve) => serveur.listen(0, '127.0.0.1', () => resolve(serveur)));
}

function json(res, statut, objet) {
  res.writeHead(statut, { 'content-type': 'application/json' });
  res.end(JSON.stringify(objet));
}

const BASES = {
  ds_idees: {
    object: 'data_source', id: 'ds_idees', title: [{ plain_text: 'Idées de posts' }], icon: { type: 'emoji', emoji: '💡' },
    url: 'https://www.notion.so/idees',
    properties: {
      Nom: { type: 'title', title: {} },
      Lien: { type: 'url', url: {} },
      Tags: { type: 'multi_select', multi_select: { options: [{ name: 'IA' }, { name: 'Santé' }, { name: 'Formation' }] } },
      Angle: { type: 'rich_text', rich_text: {} },
      Auteur: { type: 'rich_text', rich_text: {} }
    }
  },
  ds_sources: {
    object: 'data_source', id: 'ds_sources', title: [{ plain_text: 'Sources formation' }], icon: { type: 'emoji', emoji: '🎓' },
    url: 'https://www.notion.so/sources',
    properties: {
      Titre: { type: 'title', title: {} },
      URL: { type: 'url', url: {} },
      'Catégorie': { type: 'select', select: { options: [{ name: 'Étude' }, { name: 'Vidéo' }, { name: 'Outil' }] } },
      'Résumé': { type: 'rich_text', rich_text: {} },
      'Date de publication': { type: 'date', date: {} }
    }
  }
};

const notion = { requetes: [], pages: [], televersements: 0 };
async function fauxNotion(req, res, corps) {
  const chemin = req.url.split('?')[0];
  const donnees = /json/.test(req.headers['content-type'] || '') && corps.length ? JSON.parse(corps.toString('utf8')) : null;
  notion.requetes.push({ methode: req.method, chemin, donnees, entetes: req.headers });
  if (req.headers.authorization !== 'Bearer ntn_test') return json(res, 401, { object: 'error', code: 'unauthorized', message: 'API token is invalid.' });
  if (req.headers['notion-version'] !== '2026-03-11') return json(res, 400, { object: 'error', code: 'missing_version', message: 'version' });
  if (chemin === '/v1/users/me') return json(res, 200, { object: 'user', name: 'Capture', bot: { workspace_name: 'Espace test' } });
  if (chemin === '/v1/search') return json(res, 200, { results: Object.values(BASES).map((b) => ({ object: b.object, id: b.id, title: b.title, icon: b.icon })), has_more: false });
  const base = /^\/v1\/data_sources\/([\w-]+)$/.exec(chemin);
  if (base && req.method === 'GET') return BASES[base[1]] ? json(res, 200, BASES[base[1]]) : json(res, 404, { object: 'error', code: 'object_not_found', message: 'nope' });
  if (/\/query$/.test(chemin)) return json(res, 200, { results: [] });
  if (chemin === '/v1/file_uploads') return json(res, 200, { id: 'fu_' + (++notion.televersements) });
  if (/^\/v1\/file_uploads\/[\w-]+\/send$/.test(chemin)) return json(res, 200, { status: 'uploaded' });
  if (chemin === '/v1/pages' && req.method === 'POST') {
    const id = 'page_' + (notion.pages.length + 1);
    notion.pages.push(donnees);
    return json(res, 200, { object: 'page', id, url: 'https://www.notion.so/' + id });
  }
  if (/^\/v1\/blocks\/[\w-]+\/children$/.test(chemin)) return json(res, 200, { results: [] });
  return json(res, 404, { object: 'error', code: 'object_not_found', message: chemin });
}

const ia = { requetes: [], reponse: null, refuserFormat: 0 };
async function fauxIA(req, res, corps) {
  const donnees = JSON.parse(corps.toString('utf8'));
  ia.requetes.push({ donnees, entetes: req.headers });
  if (req.headers.authorization !== 'Bearer sk-test') return json(res, 401, { error: { message: 'invalid api key' } });
  // Simule un modèle qui refuse le mode JSON : l'extension doit recommencer sans.
  if (ia.refuserFormat && donnees.response_format) {
    ia.refuserFormat -= 1;
    return json(res, 400, { error: { message: 'response_format is not supported' } });
  }
  const objet = typeof ia.reponse === 'function' ? ia.reponse(donnees) : ia.reponse;
  return json(res, 200, {
    id: 'chat_test', object: 'chat.completion', model: donnees.model,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(objet || { resume: 'ok', points_cles: [], destinations: [], cerveau: { univers: 'inbox', genre: 'veille' }, champs: [] }) } }]
  });
}

const cerveau = { appels: [], notes: {}, refuser: '' };
async function fauxCerveau(req, res, corps) {
  if (req.headers.authorization !== 'Bearer jeton_test') return json(res, 401, { error: 'invalid_token' });
  const rpc = JSON.parse(corps.toString('utf8'));
  cerveau.appels.push({ rpc, origine: req.headers.origin || '' });
  if (rpc.method === 'tools/list') return json(res, 200, { jsonrpc: '2.0', id: rpc.id, result: { tools: [{ name: 'cerveau_ecrire' }, { name: 'cerveau_lire' }] } });
  if (rpc.method === 'tools/call' && rpc.params.name === 'cerveau_ecrire') {
    const a = rpc.params.arguments;
    let texte;
    let erreur = false;
    if (cerveau.refuser) {
      texte = cerveau.refuser;
      erreur = true;
    } else if (cerveau.notes[a.chemin]) {
      texte = 'Refus : le fichier existe déjà.';
      erreur = true;
    } else {
      cerveau.notes[a.chemin] = a.contenu;
      texte = JSON.stringify({ ecrit: a.chemin });
    }
    return json(res, 200, { jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: texte }], isError: erreur } });
  }
  return json(res, 200, { jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'Method not found' } });
}

// Pages simulées, servies sous les vrais noms d'hôte grâce à --host-resolver-rules.
const POST = 'Les soignants passent encore un tiers de leur temps sur l\'administratif. L\'IA peut aider, à condition de partir des usages réels.';
const PAGES = {
  linkedin: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>(3) Fil d'actualité | LinkedIn</title></head><body><main>
    <div class="feed-shared-update-v2" data-urn="urn:li:activity:7300000000000000001" style="min-height:300px">
      <a class="update-components-actor__meta-link" href="/in/claire-martin/?miniProfile=1">
        <span class="update-components-actor__title"><span aria-hidden="true">Claire Martin</span></span>
        <span class="update-components-actor__description"><span aria-hidden="true">Cadre de santé, CHU de Lyon</span></span>
      </a>
      <time datetime="2026-12-01T08:00:00.000Z">2 sem.</time>
      <div class="update-components-text"><span dir="ltr">${POST}</span></div>
      <button aria-label="128 réactions"><span class="social-details-social-counts__reactions-count">128</span></button>
    </div></main></body></html>`,
  youtube: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>L'IA au bloc opératoire - YouTube</title></head><body>
    <ytd-watch-metadata><h1>L'IA au bloc opératoire</h1></ytd-watch-metadata>
    <div id="movie_player"></div>
    <script>
      document.getElementById('movie_player').getPlayerResponse = () => ({
        videoDetails: { videoId: 'abc123XYZ_0', title: "L'IA au bloc opératoire", author: 'Santé Numérique', channelId: 'UC123', lengthSeconds: '754', viewCount: '15230', shortDescription: 'Retour sur trois usages concrets.' },
        microformat: { playerMicroformatRenderer: { publishDate: '2026-11-15' } },
        captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: location.origin + '/sous-titres?lang=fr', languageCode: 'fr' }] } }
      });
    </script></body></html>`,
  web: `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>IA et santé : ce que disent les études | Revue Test</title>
    <meta property="og:site_name" content="Revue Test"><meta name="author" content="Paul Durand">
    <meta property="article:published_time" content="2026-10-02T09:00:00Z">
    <meta name="description" content="Une synthèse des études récentes."></head><body>
    <nav><a href="/">Accueil</a></nav>
    <article><h1>IA et santé : ce que disent les études</h1>
      <p id="p1">Trois essais récents montrent un gain de temps réel pour les équipes, à condition d'une formation préalable.</p>
      <h2>Méthode</h2><p>Les auteurs ont suivi douze services pendant six mois, avec un groupe témoin.</p>
      <ul><li>Premier constat</li><li>Second constat</li></ul>
    </article></body></html>`
};
async function fauxSite(req, res) {
  const hote = (req.headers.host || '').split(':')[0];
  if (req.url.startsWith('/sous-titres')) {
    return json(res, 200, { events: [{ tStartMs: 0, segs: [{ utf8: 'Bonjour à tous.' }] }, { tStartMs: 65000, segs: [{ utf8: 'Premier usage : la planification.' }] }] });
  }
  const page = /linkedin/.test(hote) ? PAGES.linkedin : (/youtube/.test(hote) ? PAGES.youtube : PAGES.web);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page);
}

// -----------------------------------------------------------------------------
// Déroulé
// -----------------------------------------------------------------------------

const etapes = [];
function etape(nom, fonction) {
  etapes.push({ nom, fonction });
}

async function principal() {
  const profil = mkdtempSync(join(tmpdir(), 'capture-notion-'));
  // Les pages simulées sont servies en HTTPS (Chrome impose HTTPS pour youtube.com) avec un certificat jetable.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test',
    '-keyout', join(profil, 'cle.pem'), '-out', join(profil, 'cert.pem')], { stdio: 'ignore' });
  const tls = { key: readFileSync(join(profil, 'cle.pem')), cert: readFileSync(join(profil, 'cert.pem')) };
  const serveurs = {
    notion: await demarrer(fauxNotion), ia: await demarrer(fauxIA), cerveau: await demarrer(fauxCerveau), site: await demarrer(fauxSite, tls)
  };
  const port = (s) => s.address().port;
  const copie = join(profil, 'extension');
  cpSync(join(racine, 'extension'), copie, { recursive: true });
  mkdirSync(dossierCaptures, { recursive: true });

  const contexte = await chromium.launchPersistentContext(join(profil, 'profil'), {
    headless: true,
    channel: 'chromium',
    ignoreHTTPSErrors: true,
    args: [
      '--ignore-certificate-errors', '--no-proxy-server',
      '--disable-extensions-except=' + copie, '--load-extension=' + copie,
      '--host-resolver-rules=MAP www.linkedin.com 127.0.0.1, MAP www.youtube.com 127.0.0.1, MAP revue-test.example 127.0.0.1'
    ],
    viewport: { width: 420, height: 900 }
  });
  let sw = contexte.serviceWorkers()[0] || await contexte.waitForEvent('serviceworker');
  const idExtension = new URL(sw.url()).host;
  const ext = (fichier) => 'chrome-extension://' + idExtension + '/' + fichier;
  const adresses = {
    linkedin: 'https://www.linkedin.com:' + port(serveurs.site) + '/feed/',
    youtube: 'https://www.youtube.com:' + port(serveurs.site) + '/watch?v=abc123XYZ_0',
    web: 'https://revue-test.example:' + port(serveurs.site) + '/articles/ia-sante'
  };

  await sw.evaluate(async (avance) => {
    await chrome.storage.local.set({ avance });
  }, { notionUrl: 'http://127.0.0.1:' + port(serveurs.notion), iaUrl: 'http://127.0.0.1:' + port(serveurs.ia) + '/v1/chat/completions' });

  const lireConfig = () => sw.evaluate(async () => (await chrome.storage.local.get('config')).config);
  const ecrireConfig = (config) => sw.evaluate(async (c) => chrome.storage.local.set({ config: c }), config);

  /** Ouvre une page simulée et le panneau attaché à son onglet. */
  let pageOuverte = null;
  async function ouvrir(type, { selection } = {}) {
    if (pageOuverte) await pageOuverte.close().catch(() => {});
    const page = await contexte.newPage();
    pageOuverte = page;
    await page.goto(adresses[type]);
    if (selection) await page.evaluate((s) => window.getSelection().selectAllChildren(document.querySelector(s)), selection);
    const idOnglet = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, adresses[type].replace(/\?.*$/, '') + '*');
    const panneau = await contexte.newPage();
    await panneau.goto(ext('panneau.html?onglet=' + idOnglet));
    await panneau.waitForFunction(() => self.capturePanneau && self.capturePanneau.etat.donnees !== null && !document.getElementById('source').hidden);
    return { page, panneau, idOnglet };
  }
  const attendreIA = (panneau) => panneau.waitForFunction(() => self.capturePanneau.etat.ia && !self.capturePanneau.etat.iaEnCours);

  let ids = {};

  etape('options : connexion Notion, clé IA, ajout de deux destinations', async () => {
    const options = await contexte.newPage();
    await options.goto(ext('options.html'));
    await options.fill('#notion-jeton', 'ntn_test');
    await options.click('#tester-notion');
    await options.waitForFunction(() => /Connecté : Capture \(espace Espace test\)/.test(document.getElementById('etat-notion').textContent));
    await options.fill('#ia-cle', 'sk-test');
    await options.click('#tester-ia');
    await options.waitForFunction(() => /Connecté : le modèle répond/.test(document.getElementById('etat-ia').textContent));
    await options.fill('#contexte-ia', 'Organisme de formation IA pour soignants.');
    await options.click('#chercher-bases');
    await options.waitForSelector('#bases li');
    assert.equal(await options.locator('#bases li').count(), 2);
    await options.locator('#bases li button').nth(0).click();
    await options.waitForFunction(() => document.querySelectorAll('#destinations .bloc').length === 1);
    await options.locator('#bases li button').nth(1).click();
    await options.waitForFunction(() => document.querySelectorAll('#destinations .bloc').length === 2);

    // Description lue par l'IA, champ "Angle" confié à l'IA avec une consigne.
    const premier = options.locator('#destinations .bloc').nth(0);
    await premier.locator('input[placeholder^="Exemple"]').fill('Contenu qui peut inspirer un post LinkedIn');
    const ligneAngle = premier.locator('tr', { hasText: 'Angle' });
    await ligneAngle.locator('select').selectOption('ia');
    await ligneAngle.locator('input[type="checkbox"]').check();
    await ligneAngle.locator('td').nth(3).locator('input').fill('Angle de post en une phrase');

    // Bulle d'aide : fermée par défaut, ouverte au clic, refermée au second clic.
    assert.equal(await options.locator('.bulle-aide').count(), 0);
    const boutonAide = options.locator('h2', { hasText: 'Formulaires' }).locator('.aide-bouton');
    await boutonAide.click();
    assert.equal(await options.locator('.bulle-aide').count(), 1);
    assert.match(await options.locator('.bulle-aide').innerText(), /site précis/);
    await boutonAide.click();
    assert.equal(await options.locator('.bulle-aide').count(), 0);

    // Second Cerveau.
    await options.fill('#cerveau-url', 'http://127.0.0.1:' + port(serveurs.cerveau) + '/mcp');
    await options.fill('#cerveau-jeton', 'jeton_test');
    await options.click('#tester-cerveau');
    await options.waitForFunction(() => /accepte les écritures/.test(document.getElementById('etat-cerveau').textContent));
    await options.waitForFunction(() => /Enregistré/.test(document.getElementById('etat-sauvegarde').textContent));
    await options.screenshot({ path: join(dossierCaptures, 'options.png'), fullPage: true });
    await options.close();

    const config = await lireConfig();
    assert.equal(config.destinations.length, 2);
    ids = { idees: config.destinations[0].id, sources: config.destinations[1].id };
    assert.equal(config.destinations[0].libelle, 'Idées de posts');
    const angle = config.destinations[0].champs.find((c) => c.nom === 'Angle');
    assert.deepEqual([angle.actif, angle.source, angle.consigne], [true, 'ia', 'Angle de post en une phrase']);
    assert.ok(config.formulaires.every((f) => f.destinations.length === 2), 'les destinations sont proposées dans tous les formulaires');
    assert.equal(config.cerveauJeton, 'jeton_test');
  });

  etape('LinkedIn : extraction du post, IA automatique, deux pages Notion créées', async () => {
    ia.reponse = () => ({
      resume: 'Un tiers du temps soignant part dans l\'administratif ' + TIRET_LONG + ' l\'IA aide si on part du terrain.',
      points_cles: ['Un tiers du temps sur l\'administratif', 'Partir des usages réels'],
      destinations: [ids.idees, ids.sources],
      cerveau: { univers: 'elliacare', genre: 'post_je' },
      champs: [
        { cle: ids.idees + '::Tags', valeurs: ['ia', 'Santé'] },
        { cle: ids.idees + '::Angle', valeurs: ['Le vrai sujet, c\'est le temps rendu aux soignants.'] },
        { cle: ids.sources + '::Catégorie', valeurs: ['Étude'] }
      ]
    });
    const { panneau } = await ouvrir('linkedin');
    const d = await panneau.evaluate(() => self.capturePanneau.etat.donnees);
    assert.equal(d.type, 'linkedin');
    assert.equal(d.sousType, 'post');
    assert.equal(d.auteur, 'Claire Martin');
    assert.equal(d.auteurTitre, 'Cadre de santé, CHU de Lyon');
    assert.ok(d.texte.includes('un tiers de leur temps'));
    assert.equal(d.url, 'https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000001/');
    assert.equal(d.linkedin.reactions, '128');
    assert.equal(await panneau.locator('#formulaire').inputValue(), 'form_linkedin');

    await attendreIA(panneau);
    const requete = ia.requetes[ia.requetes.length - 1];
    assert.equal(requete.donnees.model, 'deepseek-flash');
    assert.ok(!requete.entetes.origin, 'origine de l\'extension retirée des appels à l\'IA');
    assert.ok(requete.donnees.messages[1].content.includes('Organisme de formation IA pour soignants.'));
    assert.ok(requete.donnees.messages[1].content.includes('Angle de post en une phrase'));

    assert.equal(await panneau.locator('#destinations input:checked').count(), 2, 'l\'IA a coché les deux destinations');
    assert.ok(!(await panneau.locator('#resume').inputValue()).includes(TIRET_LONG));
    assert.equal(await panneau.locator('.pastille').count(), 2);
    await panneau.screenshot({ path: join(dossierCaptures, 'panneau-linkedin.png'), fullPage: true });

    await panneau.click('#enregistrer');
    await panneau.waitForSelector('#resultats .succes');
    assert.equal(await panneau.locator('#resultats .succes').count(), 2);
    assert.equal(await panneau.locator('#resultats .echec').count(), 0);
    assert.equal(notion.pages.length, 2);
    const [idee, source] = notion.pages;
    assert.deepEqual(idee.parent, { type: 'data_source_id', data_source_id: 'ds_idees' });
    assert.ok(idee.properties.Nom.title[0].text.content.startsWith('Post de Claire Martin'));
    assert.equal(idee.properties.Lien.url, d.url);
    assert.deepEqual(idee.properties.Tags.multi_select.map((o) => o.name), ['IA', 'Santé']);
    assert.ok(idee.properties.Angle.rich_text[0].text.content.includes('temps rendu'));
    assert.equal(idee.properties.Auteur.rich_text[0].text.content, 'Claire Martin');
    assert.equal(idee.icon.emoji, '💼');
    assert.equal(source.properties['Catégorie'].select.name, 'Étude');
    assert.equal(source.properties['Date de publication'].date.start, '2026-12-01');
    assert.ok(source.properties['Résumé'].rich_text[0].text.content.includes('Un tiers du temps'));
    const blocs = JSON.stringify(idee.children);
    assert.ok(blocs.includes('un tiers de leur temps') && blocs.includes('"bookmark"') && blocs.includes('"callout"'));
    assert.ok(!JSON.stringify(notion.pages).includes(TIRET_LONG), 'aucun tiret long envoyé à Notion');

    const historique = await sw.evaluate(async () => (await chrome.storage.local.get('historique')).historique);
    assert.equal(historique.length, 1);
    assert.equal(historique[0].pages.length, 2);
    await panneau.waitForFunction(() => /Déjà enregistré/.test(document.getElementById('deja').textContent));
    await panneau.close();
  });

  etape('YouTube : détails du lecteur, transcription, une seule destination', async () => {
    ia.refuserFormat = 1;
    ia.reponse = () => ({
      resume: 'Trois usages de l\'IA au bloc.', points_cles: ['Planification'], destinations: [ids.sources],
      cerveau: { univers: 'elliacare', genre: 'veille' },
      champs: [{ cle: ids.sources + '::Catégorie', valeurs: ['vidéo'] }]
    });
    const avant = notion.pages.length;
    const { panneau } = await ouvrir('youtube');
    const etat = await panneau.evaluate(() => ({ d: self.capturePanneau.etat.donnees, t: self.capturePanneau.etat.transcription }));
    assert.equal(etat.d.sousType, 'video');
    assert.equal(etat.d.auteur, 'Santé Numérique');
    assert.equal(etat.d.youtube.duree, '12:34');
    assert.equal(etat.d.url, 'https://www.youtube.com/watch?v=abc123XYZ_0');
    assert.equal(etat.t.segments.length, 2);
    assert.equal(await panneau.locator('#formulaire').inputValue(), 'form_youtube');
    await attendreIA(panneau);
    assert.ok(ia.requetes[ia.requetes.length - 1].donnees.messages[1].content.includes('Premier usage : la planification.'), 'la transcription est donnée à l\'IA');
    assert.equal(ia.requetes[ia.requetes.length - 1].donnees.response_format, undefined, 'second essai sans le mode JSON');
    assert.equal(await panneau.locator('#destinations input:checked').count(), 1);
    await panneau.screenshot({ path: join(dossierCaptures, 'panneau-youtube.png'), fullPage: true });
    await panneau.click('#enregistrer');
    await panneau.waitForSelector('#resultats .succes');
    assert.equal(notion.pages.length, avant + 1);
    const page = notion.pages[avant];
    assert.equal(page.parent.data_source_id, 'ds_sources');
    assert.equal(page.properties['Catégorie'].select.name, 'Vidéo');
    assert.equal(page.properties.Titre.title[0].text.content, 'L\'IA au bloc opératoire');
    const blocs = JSON.stringify(page.children);
    assert.ok(blocs.includes('"video"') && blocs.includes('Bonjour à tous.') && blocs.includes('t=0'));
    await panneau.close();
  });

  etape('page web : IA à la demande, champ retouché conservé, extrait surligné, erreur Notion affichée', async () => {
    ia.reponse = () => ({
      resume: 'Synthèse des études.', points_cles: [], destinations: [ids.sources], cerveau: { univers: 'ocd', genre: 'veille' },
      champs: [{ cle: ids.sources + '::Catégorie', valeurs: ['Étude'] }]
    });
    const appelsIA = ia.requetes.length;
    const avant = notion.pages.length;
    const { panneau } = await ouvrir('web', { selection: '#p1' });
    const d = await panneau.evaluate(() => self.capturePanneau.etat.donnees);
    assert.equal(d.titre, 'IA et santé : ce que disent les études');
    assert.equal(d.auteur, 'Paul Durand');
    assert.equal(d.site, 'Revue Test');
    assert.deepEqual(d.elements.map((e) => e.t), ['p', 'h2', 'p', 'ul', 'ul']);
    assert.equal(await panneau.locator('#formulaire').inputValue(), 'form_web');
    await panneau.waitForTimeout(300);
    assert.equal(ia.requetes.length, appelsIA, 'pas d\'appel IA automatique sur le formulaire web');

    await panneau.locator('#destinations label', { hasText: 'Sources formation' }).click();
    const titre = panneau.locator('.destination-champs textarea').first();
    await titre.fill('Titre retouché à la main');
    await panneau.click('#ajouter-selection');
    await panneau.waitForSelector('.extrait');
    await panneau.click('#remplir');
    await attendreIA(panneau);
    assert.equal(await panneau.locator('.destination-champs textarea').first().inputValue(), 'Titre retouché à la main');

    // Bulle d'aide dans le panneau.
    await panneau.locator('#extraits .aide-bouton').click();
    assert.match(await panneau.locator('.bulle-aide').innerText(), /Alt\+Maj\+H/);
    await panneau.locator('#extraits .aide-bouton').click();
    assert.equal(await panneau.locator('.bulle-aide').count(), 0);

    await panneau.click('#enregistrer');
    await panneau.waitForSelector('#resultats .succes');
    const page = notion.pages[avant];
    assert.equal(page.properties.Titre.title[0].text.content, 'Titre retouché à la main');
    assert.equal(page.properties['Date de publication'].date.start, '2026-10-02');
    const blocs = JSON.stringify(page.children);
    assert.ok(blocs.includes('"quote"') && blocs.includes('Trois essais récents') && blocs.includes('"heading_2"') && blocs.includes('Premier constat'));

    // Jeton refusé : le message d'erreur de la destination s'affiche, rien n'est créé.
    const config = await lireConfig();
    await ecrireConfig(Object.assign({}, config, { notionJeton: 'mauvais' }));
    await panneau.waitForFunction(() => self.capturePanneau.etat.config.notionJeton === 'mauvais' && self.capturePanneau.etat.donnees);
    await panneau.locator('#destinations label', { hasText: 'Sources formation' }).click();
    const nombre = notion.pages.length;
    await panneau.click('#enregistrer');
    await panneau.waitForSelector('#resultats .echec');
    assert.match(await panneau.locator('#resultats .echec').innerText(), /Sources formation/);
    assert.equal(notion.pages.length, nombre);
    await ecrireConfig(config);
    await panneau.close();
  });

  etape('Second Cerveau : bascule, conseil de l\'IA, note créée au bon endroit, refus affiché', async () => {
    ia.reponse = () => ({
      resume: 'Synthèse des études.', points_cles: ['Gain de temps réel'], destinations: [], cerveau: { univers: 'elliacare', genre: 'veille' }, champs: []
    });
    const { panneau } = await ouvrir('web');
    assert.equal(await panneau.locator('#cerveau').isHidden(), true);
    assert.equal(await panneau.locator('#envoi-cerveau').isVisible(), true, 'bouton d\'envoi en un clic visible en mode Notion');
    await panneau.locator('#mode button[data-mode="cerveau"]').click();
    assert.equal(await panneau.locator('#cerveau').isVisible(), true);
    assert.equal(await panneau.locator('#rangement').isHidden(), true);
    assert.equal(await panneau.locator('#enregistrer').innerText(), 'Envoyer au Second Cerveau');
    assert.match(await panneau.locator('#cerveau-chemin').innerText(), /00_Inbox\//);

    await panneau.click('#remplir-cerveau');
    await attendreIA(panneau);
    assert.match(await panneau.locator('#cerveau-chemin').innerText(), /10_Elliacare\/Veille\/\d{4}-\d{2}-\d{2}_ia-et-sante-ce-que-disent-les-etudes\.md/);
    await panneau.fill('#cerveau-note', 'À citer dans le module 2.');
    await panneau.screenshot({ path: join(dossierCaptures, 'panneau-second-cerveau.png'), fullPage: true });
    await panneau.click('#enregistrer');
    await panneau.waitForSelector('#resultats .succes');
    const chemins = Object.keys(cerveau.notes);
    assert.equal(chemins.length, 1);
    assert.match(chemins[0], /^10_Elliacare\/Veille\//);
    const note = cerveau.notes[chemins[0]];
    assert.ok(note.startsWith('---\ntype: veille\nunivers: elliacare\nstatut: a-traiter\n'));
    for (const morceau of ['## Ma note\nÀ citer dans le module 2.', '## Résumé\nSynthèse des études.', '- Gain de temps réel', 'Trois essais récents', 'url: "https://revue-test.example']) {
      assert.ok(note.includes(morceau), morceau);
    }
    const appel = cerveau.appels[cerveau.appels.length - 1];
    assert.equal(appel.rpc.params.arguments.mode, 'creer');
    assert.equal(appel.origine, '', 'l\'en-tête Origin est retiré des appels au coffre');

    // Même page une seconde fois : le nom est pris, la note reçoit un suffixe.
    await panneau.click('#enregistrer');
    await panneau.waitForFunction(() => document.querySelectorAll('#resultats .succes').length === 1 && !self.capturePanneau.etat.enregistrement);
    assert.ok(Object.keys(cerveau.notes).some((c) => /-2\.md$/.test(c)));

    // Choix manuel OCD + idée, puis refus du serveur : son message est affiché tel quel.
    await panneau.locator('#cerveau-univers .puce', { hasText: 'OCD' }).click();
    await panneau.locator('#cerveau-genre .puce', { hasText: 'Idée' }).first().click();
    assert.match(await panneau.locator('#cerveau-chemin').innerText(), /20_OCD\/Idees\//);
    cerveau.refuser = 'Refus : dossier hors carte. Posez la question à l\'utilisateur.';
    await panneau.click('#enregistrer');
    await panneau.waitForSelector('#resultats .echec');
    assert.match(await panneau.locator('#resultats .echec').innerText(), /dossier hors carte/);
    cerveau.refuser = '';

    // Le mode est mémorisé ; retour à Notion, puis envoi en un clic.
    const { panneau: second } = await ouvrir('linkedin');
    assert.equal(await second.locator('#enregistrer').innerText(), 'Envoyer au Second Cerveau');
    await second.locator('#mode button[data-mode="notion"]').click();
    await attendreIA(second);
    const avant = Object.keys(cerveau.notes).length;
    await second.click('#envoi-cerveau');
    await second.waitForSelector('#resultats .succes');
    assert.equal(Object.keys(cerveau.notes).length, avant + 1);
    await second.close();
    await panneau.close();
  });

  etape('service d\'arrière-plan : surlignage par raccourci et pastille "déjà enregistré"', async () => {
    if (pageOuverte) await pageOuverte.close().catch(() => {});
    const page = await contexte.newPage();
    await page.goto(adresses.web);
    const idOnglet = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, adresses.web + '*');
    await sw.evaluate(async (id) => self.ajouterSurlignage({ id }, '  Un passage important  '), idOnglet);
    const surlignages = await sw.evaluate(async () => (await chrome.storage.session.get('surlignages')).surlignages);
    assert.deepEqual(surlignages[idOnglet], ['Un passage important']);
    await page.reload();
    await page.waitForTimeout(400);
    const pastille = await sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), idOnglet);
    assert.equal(pastille, '✓');
    await page.close();
  });

  let echecs = 0;
  for (const e of etapes) {
    try {
      await e.fonction();
      console.log('  ok  ' + e.nom);
    } catch (erreur) {
      echecs++;
      console.error('ECHEC ' + e.nom + '\n' + (erreur.stack || erreur));
      for (const [i, p] of contexte.pages().entries()) {
        await p.screenshot({ path: join(dossierCaptures, 'echec-' + etapes.indexOf(e) + '-' + i + '.png'), fullPage: true }).catch(() => {});
      }
      break;
    }
  }
  console.log((etapes.length - echecs) + '/' + etapes.length + ' étapes de bout en bout' + (echecs ? ' (arrêt au premier échec)' : ' réussies'));

  await contexte.close();
  for (const s of Object.values(serveurs)) s.close();
  rmSync(profil, { recursive: true, force: true });
  process.exit(echecs ? 1 : 0);
}

principal().catch((e) => {
  console.error(e);
  process.exit(1);
});
