// Service d'arrière-plan : ouverture du panneau, menu contextuel, raccourcis, pastille "déjà enregistré".
// Aucun appel réseau ici : Notion et l'IA sont appelés depuis le panneau.

importScripts('lib/modele.js', 'lib/stockage.js');

const COULEUR_PASTILLE = '#16a34a';

function installerMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'capture-page', title: 'Enregistrer cette page dans Notion', contexts: ['page', 'link', 'image', 'video'] });
    chrome.contextMenus.create({ id: 'capture-selection', title: 'Ajouter la sélection aux extraits surlignés', contexts: ['selection'] });
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  installerMenus();
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => {
  installerMenus();
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

function ouvrirPanneau(onglet) {
  // À appeler sans attendre : Chrome exige que l'ouverture suive directement le geste de l'utilisateur.
  if (!onglet || typeof onglet.windowId !== 'number') return Promise.resolve();
  return chrome.sidePanel.open({ windowId: onglet.windowId }).catch(() => {});
}

async function ajouterSurlignage(onglet, texte) {
  const propre = (texte || '').replace(/\u00a0/g, ' ').trim();
  if (!onglet || typeof onglet.id !== 'number' || !propre) return;
  const v = await chrome.storage.session.get('surlignages');
  const tous = v.surlignages && typeof v.surlignages === 'object' ? v.surlignages : {};
  const liste = Array.isArray(tous[onglet.id]) ? tous[onglet.id] : [];
  if (!liste.includes(propre)) liste.push(propre);
  tous[onglet.id] = liste;
  await chrome.storage.session.set({ surlignages: tous });
}

async function lireSelection(onglet) {
  try {
    const resultats = await chrome.scripting.executeScript({
      target: { tabId: onglet.id, allFrames: true },
      func: () => (window.getSelection ? window.getSelection().toString() : '')
    });
    for (const r of resultats || []) {
      if (r && typeof r.result === 'string' && r.result.trim()) return r.result;
    }
  } catch (e) {
    // Page protégée : pas de sélection lisible.
  }
  return '';
}

chrome.contextMenus.onClicked.addListener((info, onglet) => {
  ouvrirPanneau(onglet);
  if (info.menuItemId === 'capture-selection') ajouterSurlignage(onglet, info.selectionText);
});

async function gererCommande(commande, onglet) {
  ouvrirPanneau(onglet);
  if (commande === 'surligner') {
    await ajouterSurlignage(onglet, await lireSelection(onglet));
  } else if (commande === 'enregistrer') {
    await chrome.storage.session.set({ demande: { action: 'enregistrer', horodatage: Date.now(), onglet: onglet ? onglet.id : null } });
  }
}
chrome.commands.onCommand.addListener(gererCommande);

// --- Pastille verte quand la page a déjà été enregistrée ----------------------

async function majPastille(idOnglet, url) {
  if (typeof idOnglet !== 'number') return;
  let deja = false;
  if (url && /^https?:/i.test(url)) {
    const historique = await self.CaptureStockage.lireHistorique();
    deja = self.CaptureStockage.dansHistorique(historique, url).length > 0;
  }
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId: idOnglet, color: COULEUR_PASTILLE });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId: idOnglet, color: '#ffffff' });
    await chrome.action.setBadgeText({ tabId: idOnglet, text: deja ? '✓' : '' });
  } catch (e) {
    // Onglet fermé entre-temps.
  }
}

chrome.tabs.onUpdated.addListener((idOnglet, changement, onglet) => {
  if (changement.url || changement.status === 'complete') majPastille(idOnglet, onglet.url);
});
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const onglet = await chrome.tabs.get(tabId);
    majPastille(tabId, onglet.url);
  } catch (e) {
    // Onglet fermé entre-temps.
  }
});
chrome.tabs.onRemoved.addListener(async (idOnglet) => {
  const v = await chrome.storage.session.get('surlignages');
  if (v.surlignages && v.surlignages[idOnglet]) {
    delete v.surlignages[idOnglet];
    await chrome.storage.session.set({ surlignages: v.surlignages });
  }
});
chrome.storage.onChanged.addListener(async (changements, zone) => {
  if (zone !== 'local' || !changements.historique) return;
  const [actif] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (actif) majPastille(actif.id, actif.url);
});

// Exposé pour les tests automatisés (aucun effet en usage normal).
self.gererCommande = gererCommande;
self.ajouterSurlignage = ajouterSurlignage;
