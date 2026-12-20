// Fonctions injectées dans la page (chrome.scripting.executeScript).
// Chacune est autonome : elle ne dépend d'aucune variable extérieure, car Chrome ne transmet que son code.
// Elles lisent la page sans jamais la modifier (sauf la sélection de zone, qui pose un voile temporaire).

(function (racine) {
  'use strict';

  /**
   * Lit la page courante : titre, auteur, date, texte principal, images, sélection.
   * Reconnaît LinkedIn (post, profil, article, offre) et YouTube ; sinon, extraction d'article générique.
   * Renvoie un objet de données neutre, converti plus tard en page Notion.
   */
  function extrairePage() {
    const MAX_ELEMENTS = 800;
    const propre = (chaine) => (chaine || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
    const txt = (el) => (el ? propre(el.innerText || el.textContent || '') : '');
    const absolue = (u) => {
      if (!u || !String(u).trim()) return '';
      try {
        return new URL(u, location.href).href;
      } catch (e) {
        return '';
      }
    };
    const meta = (...noms) => {
      for (const nom of noms) {
        const el = document.querySelector('meta[property="' + nom + '"], meta[name="' + nom + '"], meta[itemprop="' + nom + '"]');
        const valeur = el && el.getAttribute('content');
        if (valeur && valeur.trim()) return valeur.trim();
      }
      return '';
    };
    const premier = (contexte, selecteurs) => {
      for (const s of selecteurs) {
        let el = null;
        try {
          el = contexte.querySelector(s);
        } catch (e) {
          el = null;
        }
        if (el && txt(el)) return el;
      }
      return null;
    };
    const visible = (el) => {
      if (!el || el.hidden) return false;
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    };
    const adressePropre = () => {
      try {
        const u = new URL(location.href);
        for (const cle of [...u.searchParams.keys()]) {
          if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|trk$|trackingId$|lipi$|midToken$|midSig$)/i.test(cle)) u.searchParams.delete(cle);
        }
        u.hash = '';
        return u.href;
      } catch (e) {
        return location.href;
      }
    };

    // --- Données structurées (JSON-LD) ---------------------------------------
    const structurees = (() => {
      const objets = [];
      const aplatir = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(aplatir);
        objets.push(o);
        if (o['@graph']) aplatir(o['@graph']);
      };
      for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          aplatir(JSON.parse(script.textContent));
        } catch (e) {
          // JSON-LD invalide : ignoré.
        }
      }
      const typeDe = (o) => [].concat(o['@type'] || []).join(' ');
      const article = objets.find((o) => /Article|BlogPosting|NewsArticle|Report|VideoObject|Recipe|JobPosting/i.test(typeDe(o))) || {};
      const nomAuteur = (a) => {
        if (!a) return '';
        if (typeof a === 'string') return a;
        if (Array.isArray(a)) return a.map(nomAuteur).filter(Boolean).join(', ');
        return a.name || '';
      };
      return { auteur: nomAuteur(article.author || article.creator), date: article.datePublished || article.uploadDate || article.datePosted || '' };
    })();

    // --- Segments de texte avec mise en forme --------------------------------
    const IGNORES = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'BUTTON', 'NAV', 'ASIDE', 'FOOTER', 'FORM', 'IFRAME', 'TEMPLATE', 'SELECT', 'INPUT', 'TEXTAREA', 'DIALOG']);
    const BLOCS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'FIGURE', 'FIGCAPTION', 'TABLE', 'HR', 'IMG', 'PICTURE', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'ADDRESS']);
    const ignorable = (el) => IGNORES.has(el.tagName.toUpperCase()) || el.getAttribute('aria-hidden') === 'true' || !visible(el);

    const segmentsDe = (noeud, sansListes) => {
      const segments = [];
      const marcher = (n, style) => {
        if (n.nodeType === 3) {
          const valeur = n.nodeValue.replace(/\s+/g, ' ');
          if (valeur) segments.push(Object.assign({ x: valeur }, style));
          return;
        }
        if (n.nodeType !== 1) return;
        const tag = n.tagName.toUpperCase();
        if (tag === 'BR') return void segments.push({ x: '\n' });
        if (ignorable(n) || tag === 'IMG') return;
        if (sansListes && (tag === 'UL' || tag === 'OL')) return;
        const suivant = Object.assign({}, style);
        if (tag === 'B' || tag === 'STRONG') suivant.b = true;
        if (tag === 'I' || tag === 'EM') suivant.i = true;
        if (tag === 'CODE' || tag === 'KBD') suivant.c = true;
        if (tag === 'A' && n.getAttribute('href') && !/^(javascript:|#)/i.test(n.getAttribute('href'))) suivant.u = absolue(n.getAttribute('href'));
        for (const enfant of n.childNodes) marcher(enfant, suivant);
      };
      marcher(noeud, {});
      // Fusion des segments voisins de même style, puis rognage des bords.
      const fusion = [];
      for (const s of segments) {
        const d = fusion[fusion.length - 1];
        if (d && !!d.b === !!s.b && !!d.i === !!s.i && !!d.c === !!s.c && (d.u || '') === (s.u || '')) d.x += s.x;
        else fusion.push(s);
      }
      if (fusion.length) {
        fusion[0].x = fusion[0].x.replace(/^\s+/, '');
        fusion[fusion.length - 1].x = fusion[fusion.length - 1].x.replace(/\s+$/, '');
      }
      return fusion.filter((s) => s.x);
    };
    const longueur = (segments) => segments.reduce((total, s) => total + s.x.length, 0);

    const elements = [];
    const images = [];
    const ajouter = (t, segments) => {
      if (elements.length >= MAX_ELEMENTS) return;
      if (segments && longueur(segments) > 0) elements.push({ t, s: segments });
    };
    const ajouterImage = (img) => {
      const src = absolue(img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '');
      if (!/^https?:/i.test(src)) return;
      const largeur = img.naturalWidth || img.width || 0;
      const hauteur = img.naturalHeight || img.height || 0;
      if ((largeur && largeur < 120) || (hauteur && hauteur < 80)) return;
      if (!images.includes(src)) images.push(src);
      if (elements.length < MAX_ELEMENTS) elements.push({ t: 'img', src });
    };

    const visiter = (noeud) => {
      if (elements.length >= MAX_ELEMENTS) return;
      const tag = noeud.tagName.toUpperCase();
      if (ignorable(noeud) && tag !== 'IMG') return;
      if (/^H[1-6]$/.test(tag)) return ajouter(tag === 'H1' || tag === 'H2' ? 'h2' : 'h3', segmentsDe(noeud));
      if (tag === 'P' || tag === 'FIGCAPTION' || tag === 'DT' || tag === 'DD' || tag === 'SUMMARY') {
        for (const img of noeud.querySelectorAll('img')) ajouterImage(img);
        return ajouter('p', segmentsDe(noeud));
      }
      if (tag === 'BLOCKQUOTE') return ajouter('quote', segmentsDe(noeud));
      if (tag === 'PRE') return ajouter('code', [{ x: (noeud.innerText || noeud.textContent || '').replace(/\s+$/, '') }]);
      if (tag === 'HR') return void (elements.length < MAX_ELEMENTS && elements.push({ t: 'hr' }));
      if (tag === 'IMG') return ajouterImage(noeud);
      if (tag === 'UL' || tag === 'OL') {
        for (const li of noeud.children) {
          if (li.tagName.toUpperCase() !== 'LI') continue;
          ajouter(tag === 'OL' ? 'ol' : 'ul', segmentsDe(li, true));
          for (const sousListe of li.children) {
            if (/^(UL|OL)$/i.test(sousListe.tagName)) visiter(sousListe);
          }
        }
        return;
      }
      if (tag === 'TABLE') {
        for (const ligne of noeud.querySelectorAll('tr')) {
          const cellules = [...ligne.children].map((c) => txt(c).replace(/\n/g, ' ')).filter(Boolean);
          if (cellules.length) ajouter('p', [{ x: cellules.join(' | ') }]);
        }
        return;
      }
      // Conteneur : les morceaux de texte en vrac deviennent des paragraphes, les blocs sont visités.
      let tampon = [];
      const vider = () => {
        if (!tampon.length) return;
        const enveloppe = document.createElement('span');
        for (const n of tampon) enveloppe.appendChild(n.cloneNode(true));
        const segments = segmentsDe(enveloppe);
        if (longueur(segments) > 1) ajouter('p', segments);
        tampon = [];
      };
      for (const enfant of noeud.childNodes) {
        if (enfant.nodeType === 3) {
          if (enfant.nodeValue.trim()) tampon.push(enfant);
        } else if (enfant.nodeType === 1) {
          const t = enfant.tagName.toUpperCase();
          const contientBloc = BLOCS.has(t) || enfant.querySelector('p, div, h1, h2, h3, h4, ul, ol, blockquote, pre, img, table');
          if (contientBloc) {
            vider();
            visiter(enfant);
          } else if (!ignorable(enfant)) {
            tampon.push(enfant);
          }
        }
      }
      vider();
    };

    const texteDesElements = () => elements
      .filter((e) => e.s)
      .map((e) => e.s.map((s) => s.x).join(''))
      .join('\n')
      .slice(0, 400000);
    const paragraphes = (chaine) => {
      for (const ligne of (chaine || '').split(/\n+/)) {
        if (ligne.trim()) ajouter('p', [{ x: ligne.trim() }]);
      }
    };

    // --- Socle commun ---------------------------------------------------------
    const hoteCourant = location.hostname.replace(/^www\./, '').toLowerCase();
    const type = /(^|\.)linkedin\.com$/.test(hoteCourant) ? 'linkedin'
      : (/(^|\.)youtube\.com$/.test(hoteCourant) || hoteCourant === 'youtu.be' ? 'youtube' : 'web');
    const selection = (() => {
      const s = window.getSelection ? window.getSelection() : null;
      return s ? propre(s.toString()) : '';
    })();
    const icone = document.querySelector('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]');
    const donnees = {
      type,
      sousType: 'page',
      url: adressePropre(),
      titre: '',
      titreBrut: document.title || '',
      site: meta('og:site_name', 'application-name') || hoteCourant,
      auteur: '',
      auteurUrl: '',
      auteurTitre: '',
      description: meta('og:description', 'description', 'twitter:description'),
      date: '',
      image: '',
      favicon: icone ? absolue(icone.getAttribute('href')) : absolue('/favicon.ico'),
      selection,
      texte: '',
      elements: [],
      images: [],
      langue: (document.documentElement.getAttribute('lang') || '').slice(0, 5)
    };

    // --- LinkedIn -------------------------------------------------------------
    if (type === 'linkedin') {
      donnees.site = 'LinkedIn';
      const chemin = location.pathname;
      const nomPropre = (chaine) => {
        // LinkedIn répète souvent le nom sur plusieurs lignes ("Prénom Nom\nPrénom Nom").
        const lignes = propre(chaine).split('\n').map((l) => l.trim()).filter(Boolean);
        return (lignes[0] || '').replace(/\s*[•·]\s*(1er|2e|3e|1st|2nd|3rd).*$/i, '').replace(/\s*(View|Voir)\s.*$/i, '').trim();
      };

      if (/^\/in\//.test(chemin)) {
        donnees.sousType = 'profil';
        const principal = document.querySelector('main') || document.body;
        const nom = premier(principal, ['h1']);
        const intitule = premier(principal, ['.text-body-medium.break-words', '[data-generated-suggestion-target]', '.pv-text-details__left-panel .text-body-medium', 'h1 ~ div']);
        donnees.auteur = nomPropre(txt(nom));
        donnees.auteurTitre = intitule ? txt(intitule).split('\n')[0] : '';
        donnees.auteurUrl = location.origin + chemin.replace(/\/(details|overlay|recent-activity)\/.*$/, '/');
        donnees.titre = donnees.auteur || donnees.titreBrut;
        const photo = principal.querySelector('img.pv-top-card-profile-picture__image--show, img.pv-top-card-profile-picture__image, .pv-top-card img[src*="profile-displayphoto"], img[src*="profile-displayphoto-shrink"]');
        if (photo) donnees.image = absolue(photo.currentSrc || photo.src);
        if (donnees.auteurTitre) ajouter('p', [{ x: donnees.auteurTitre, b: true }]);
        const apropos = document.querySelector('#about');
        const sectionApropos = apropos ? apropos.closest('section') : null;
        const texteApropos = sectionApropos ? premier(sectionApropos, ['.inline-show-more-text', '.display-flex.full-width', 'div[dir="ltr"]', 'span[aria-hidden="true"]']) : null;
        if (texteApropos) {
          ajouter('h3', [{ x: 'À propos' }]);
          paragraphes(txt(texteApropos));
        }
        const experience = document.querySelector('#experience');
        const sectionExperience = experience ? experience.closest('section') : null;
        if (sectionExperience) {
          const postes = [...sectionExperience.querySelectorAll('li')].map((li) => txt(li).split('\n').filter((l, i, t) => l && t.indexOf(l) === i).slice(0, 3).join(' · ')).filter(Boolean).slice(0, 5);
          if (postes.length) {
            ajouter('h3', [{ x: 'Expérience' }]);
            for (const poste of postes) ajouter('ul', [{ x: poste.slice(0, 300) }]);
          }
        }
      } else if (/^\/pulse\//.test(chemin) || /^\/jobs\/view\//.test(chemin) || /^\/company\/[^/]+\/?$/.test(chemin)) {
        donnees.sousType = /^\/pulse\//.test(chemin) ? 'article' : (/^\/jobs\//.test(chemin) ? 'offre' : 'entreprise');
        const principal = document.querySelector('article, main, [role="main"]') || document.body;
        const h1 = premier(principal, ['h1']);
        donnees.titre = h1 ? txt(h1).split('\n')[0] : donnees.titreBrut;
        const auteur = premier(principal, ['.reader-author-info__content a', '[data-test-id="author-name"]', '.job-details-jobs-unified-top-card__company-name', '.org-top-card-summary__title']);
        donnees.auteur = auteur ? nomPropre(txt(auteur)) : '';
        const corps = document.querySelector('.reader-article-content, [data-test-id="article-content"], .jobs-description__content, #job-details') || principal;
        visiter(corps);
      } else {
        donnees.sousType = 'post';
        const SELECTEUR_POST = [
          '[data-urn*="urn:li:activity"]', '[data-urn*="urn:li:ugcPost"]', '[data-urn*="urn:li:share"]',
          '[data-id*="urn:li:activity"]', 'div.feed-shared-update-v2', '[data-view-name="feed-full-update"]',
          'article[role="article"]', '[role="article"]', 'article'
        ].join(', ');
        let post = null;
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && sel.rangeCount && sel.toString().trim()) {
          const ancre = sel.getRangeAt(0).commonAncestorContainer;
          const depart = ancre.nodeType === 1 ? ancre : ancre.parentElement;
          post = depart ? depart.closest(SELECTEUR_POST) : null;
        }
        if (!post) {
          // Le post le plus présent autour du centre de l'écran.
          const milieu = window.innerHeight / 2;
          let meilleur = Infinity;
          for (const candidat of document.querySelectorAll(SELECTEUR_POST)) {
            const r = candidat.getBoundingClientRect();
            if (r.height < 80 || r.bottom < 0 || r.top > window.innerHeight) continue;
            // Un conteneur qui englobe d'autres posts n'est pas un post.
            if (candidat.querySelector('[data-urn*="urn:li:activity"]') && !/urn:li:(activity|ugcPost|share)/.test(candidat.getAttribute('data-urn') || candidat.getAttribute('data-id') || '') && candidat.tagName !== 'ARTICLE') continue;
            const distance = r.top <= milieu && r.bottom >= milieu ? 0 : Math.min(Math.abs(r.top - milieu), Math.abs(r.bottom - milieu));
            if (distance < meilleur) {
              meilleur = distance;
              post = candidat;
            }
          }
        }
        const zone = post || document.querySelector('main') || document.body;

        let commentaire = premier(zone, [
          '.update-components-text', '.feed-shared-update-v2__description', '.feed-shared-inline-show-more-text',
          '[data-test-id="main-feed-activity-card__commentary"]', '.attributed-text-segment-list__content',
          '.feed-shared-text', '[data-view-name="feed-commentary"]'
        ]);
        if (!commentaire && post) {
          // Repli : le bloc de texte le plus long du post.
          let max = 0;
          for (const candidat of post.querySelectorAll('span[dir="ltr"], div[dir="ltr"], p')) {
            const taille = txt(candidat).length;
            if (taille > max) {
              max = taille;
              commentaire = candidat;
            }
          }
        }
        const textePost = commentaire ? txt(commentaire).replace(/\n?\s*(…|\.\.\.)\s*(voir plus|see more|plus)\s*$/i, '') : '';

        const acteur = premier(zone, [
          '.update-components-actor__title span[aria-hidden="true"]', '.update-components-actor__title',
          '.update-components-actor__name', '.feed-shared-actor__name', '[data-test-id="main-feed-activity-card__entity-lockup"] a',
          '.base-main-feed-card__entity-lockup a'
        ]);
        let lienActeur = zone.querySelector('a.update-components-actor__meta-link, a.update-components-actor__image, a[href*="/in/"], a[href*="/company/"]');
        donnees.auteur = acteur ? nomPropre(txt(acteur)) : (lienActeur ? nomPropre(txt(lienActeur)) : '');
        donnees.auteurUrl = lienActeur ? absolue(lienActeur.getAttribute('href')).split('?')[0] : '';
        const intitule = premier(zone, ['.update-components-actor__description span[aria-hidden="true"]', '.update-components-actor__description', '.feed-shared-actor__description']);
        donnees.auteurTitre = intitule ? txt(intitule).split('\n')[0] : '';

        const urn = post ? (post.getAttribute('data-urn') || post.getAttribute('data-id') || '') : '';
        const identifiantPost = /urn:li:(activity|ugcPost|share):\d+/.exec(urn);
        if (identifiantPost && !/\/(feed\/update|posts)\//.test(chemin)) {
          donnees.url = 'https://www.linkedin.com/feed/update/' + identifiantPost[0] + '/';
        }
        const horloge = zone.querySelector('time[datetime]');
        if (horloge) donnees.date = horloge.getAttribute('datetime');

        const reactions = premier(zone, ['.social-details-social-counts__reactions-count', '[data-test-id="social-actions__reaction-count"]', 'button[aria-label*="réaction"] span', 'button[aria-label*="reaction"] span']);
        const commentaires = premier(zone, ['.social-details-social-counts__comments', 'button[aria-label*="commentaire"]', 'button[aria-label*="comment"]', '[data-test-id="social-actions__comments"]']);
        const chiffres = (el) => (el ? (/[\d\s.,]+[kKmM]?/.exec(txt(el)) || [''])[0].trim() : '');
        donnees.linkedin = { reactions: chiffres(reactions), commentaires: chiffres(commentaires), urn: identifiantPost ? identifiantPost[0] : '' };

        const debut = (textePost || selection).split('\n')[0].slice(0, 90);
        donnees.titre = donnees.auteur
          ? 'Post de ' + donnees.auteur + (debut ? ' : ' + debut + (debut.length >= 90 ? '…' : '') : '')
          : (debut || donnees.titreBrut);
        donnees.description = (textePost || selection).slice(0, 300);
        paragraphes(textePost || selection);
        if (post) {
          for (const img of post.querySelectorAll('.update-components-image img, .feed-shared-image img, .update-components-article img, img[src*="feedshare"], img[src*="media.licdn.com/dms/image"]')) {
            if (!/profile-displayphoto|company-logo|emoji|static\.licdn/.test(img.src)) ajouterImage(img);
          }
        }
        donnees.trouve = !!(textePost || selection);
      }
      donnees.elements = elements;
      donnees.images = images;
      donnees.texte = texteDesElements();
      if (!donnees.image) donnees.image = images[0] || '';
      return donnees;
    }

    // --- YouTube --------------------------------------------------------------
    if (type === 'youtube') {
      donnees.site = 'YouTube';
      let videoId = '';
      try {
        const u = new URL(location.href);
        videoId = u.searchParams.get('v') || (/^\/(shorts|embed|live)\/([\w-]{6,})/.exec(u.pathname) || [])[2] || (hoteCourant === 'youtu.be' ? u.pathname.slice(1) : '');
      } catch (e) {
        videoId = '';
      }
      if (videoId) {
        donnees.sousType = /^\/shorts\//.test(location.pathname) ? 'short' : 'video';
        donnees.url = 'https://www.youtube.com/watch?v=' + videoId;
        donnees.image = 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg';
        const titre = premier(document, ['ytd-watch-metadata h1', 'h1.ytd-watch-metadata', '#title h1', 'h1.title', 'ytd-reel-video-renderer[is-active] h2']);
        donnees.titre = titre ? txt(titre).split('\n')[0] : (document.title || '').replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube$/, '');
        const chaine = premier(document, ['ytd-watch-metadata ytd-channel-name a', '#owner ytd-channel-name a', '#upload-info ytd-channel-name a', 'ytd-channel-name a']);
        if (chaine) {
          donnees.auteur = txt(chaine).split('\n')[0];
          donnees.auteurUrl = absolue(chaine.getAttribute('href'));
        }
        const description = premier(document, ['#description-inline-expander #attributed-snippet-text', '#description-inline-expander', 'ytd-text-inline-expander', '#description']);
        donnees.description = description ? txt(description).slice(0, 5000) : '';
        donnees.youtube = { videoId, duree: '', vues: '' };
        donnees.texte = donnees.description;
        donnees.images = [donnees.image];
        return donnees;
      }
      // Page YouTube sans vidéo (accueil, chaîne) : extraction générique ci-dessous.
    }

    // --- Page web générique ---------------------------------------------------
    donnees.titre = meta('og:title', 'twitter:title') || (premier(document, ['article h1', 'main h1', 'h1']) ? txt(premier(document, ['article h1', 'main h1', 'h1'])).split('\n')[0] : '') || document.title || '';
    donnees.auteur = meta('author', 'article:author', 'parsely-author', 'dc.creator', 'twitter:creator') || structurees.auteur || '';
    if (/^https?:\/\//.test(donnees.auteur)) donnees.auteur = structurees.auteur || '';
    if (!donnees.auteur) {
      const signature = premier(document, ['[rel="author"]', '[itemprop="author"] [itemprop="name"]', '[itemprop="author"]', '.author-name', '.byline a', '.byline']);
      donnees.auteur = signature ? txt(signature).split('\n')[0].replace(/^(par|by)\s+/i, '').slice(0, 120) : '';
    }
    const horloge = document.querySelector('article time[datetime], main time[datetime], time[datetime]');
    donnees.date = meta('article:published_time', 'datePublished', 'date', 'parsely-pub-date', 'dc.date', 'og:updated_time') || structurees.date || (horloge ? horloge.getAttribute('datetime') : '');
    donnees.image = absolue(meta('og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'));

    let racineContenu = document.body;
    let score = 0;
    const candidats = document.querySelectorAll('article, main, [role="main"], [itemprop="articleBody"], .post-content, .entry-content, .article-content, .article-body, .post-body, #content, #main');
    for (const candidat of candidats) {
      if (!visible(candidat)) continue;
      let total = 0;
      for (const p of candidat.querySelectorAll('p')) total += (p.textContent || '').length;
      // Léger avantage aux conteneurs précis sur les conteneurs englobants.
      if (total > score * 1.15 || (total >= score * 0.85 && racineContenu.contains(candidat) && total > 400)) {
        score = Math.max(score, total);
        racineContenu = candidat;
      }
    }
    if (racineContenu) visiter(racineContenu);
    // Le titre de la page, souvent répété en tête d'article, n'est pas recopié dans le corps.
    const titreH1 = premier(document, ['article h1', 'main h1', 'h1']);
    const repete = titreH1 ? txt(titreH1).split('\n')[0].trim() : '';
    const debut = elements.findIndex((e) => e.t === 'h2' || e.t === 'h3');
    if (repete && debut >= 0 && debut < 3 && (elements[debut].s || []).map((x) => x.x).join('').trim() === repete) elements.splice(debut, 1);
    donnees.elements = elements;
    donnees.images = (donnees.image ? [donnees.image] : []).concat(images.filter((i) => i !== donnees.image)).slice(0, 40);
    donnees.texte = texteDesElements();
    return donnees;
  }

  /**
   * À exécuter dans le monde de la page (world: "MAIN") sur une vidéo YouTube :
   * métadonnées exactes du lecteur et transcription (sous-titres, sinon panneau Transcription).
   * ouvrirPanneau : autorise le clic sur "Afficher la transcription" si rien d'autre ne marche.
   */
  async function extraireYoutube(ouvrirPanneau) {
    const attendre = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let idUrl = '';
    try {
      const u = new URL(location.href);
      idUrl = u.searchParams.get('v') || (/^\/(shorts|embed|live)\/([\w-]{6,})/.exec(u.pathname) || [])[2] || '';
    } catch (e) {
      idUrl = '';
    }
    let reponse = null;
    try {
      const lecteur = document.getElementById('movie_player');
      if (lecteur && typeof lecteur.getPlayerResponse === 'function') reponse = lecteur.getPlayerResponse();
    } catch (e) {
      reponse = null;
    }
    if (!reponse) reponse = window.ytInitialPlayerResponse || null;
    const details = (reponse && reponse.videoDetails) || {};
    if (details.videoId && idUrl && details.videoId !== idUrl) reponse = null; // lecteur pas encore à jour

    const resultat = { details: null, transcription: { segments: [], langue: '', source: '', automatique: false } };
    if (reponse) {
      const micro = (reponse.microformat && reponse.microformat.playerMicroformatRenderer) || {};
      const secondes = Number(details.lengthSeconds) || 0;
      const p = (n) => String(n).padStart(2, '0');
      const h = Math.floor(secondes / 3600);
      resultat.details = {
        titre: details.title || '',
        chaine: details.author || '',
        chaineUrl: details.channelId ? 'https://www.youtube.com/channel/' + details.channelId : '',
        duree: secondes ? (h ? h + ':' + p(Math.floor((secondes % 3600) / 60)) : String(Math.floor(secondes / 60))) + ':' + p(secondes % 60) : '',
        vues: details.viewCount || '',
        description: details.shortDescription || '',
        date: micro.publishDate || micro.uploadDate || ''
      };
    }

    // 1. Pistes de sous-titres déclarées par le lecteur.
    const pistes = (reponse && reponse.captions && reponse.captions.playerCaptionsTracklistRenderer && reponse.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
    if (pistes.length) {
      const langues = [(document.documentElement.lang || '').slice(0, 2), 'fr', 'en'].filter(Boolean);
      const note = (piste) => {
        const langue = (piste.languageCode || '').slice(0, 2);
        const rang = langues.indexOf(langue);
        return (piste.kind === 'asr' ? 10 : 0) + (rang < 0 ? 5 : rang);
      };
      const piste = pistes.slice().sort((a, b) => note(a) - note(b))[0];
      try {
        const adresse = piste.baseUrl + (piste.baseUrl.includes('fmt=') ? '' : '&fmt=json3');
        const r = await fetch(adresse, { credentials: 'include' });
        const brut = await r.text();
        const json = brut ? JSON.parse(brut) : null;
        const segments = [];
        for (const evenement of (json && json.events) || []) {
          if (!evenement.segs) continue;
          const texte = evenement.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
          if (texte) segments.push({ t: (evenement.tStartMs || 0) / 1000, texte });
        }
        if (segments.length) {
          resultat.transcription = { segments, langue: piste.languageCode || '', source: 'sous-titres', automatique: piste.kind === 'asr' };
          return resultat;
        }
      } catch (e) {
        // YouTube refuse parfois l'accès direct aux sous-titres : on passe au panneau.
      }
    }

    // 2. Panneau "Transcription" de YouTube, s'il est ouvert (ou si on a le droit de l'ouvrir).
    const lirePanneau = () => {
      const segments = [];
      for (const ligne of document.querySelectorAll('ytd-transcript-segment-renderer, transcript-segment-view-model')) {
        const brut = (ligne.innerText || '').trim();
        if (!brut) continue;
        const lignes = brut.split('\n').map((l) => l.trim()).filter(Boolean);
        const minutage = /^(\d+:)?\d{1,2}:\d{2}$/.test(lignes[0] || '') ? lignes.shift() : '';
        const texte = lignes.join(' ').replace(/\s+/g, ' ').trim();
        if (!texte) continue;
        const t = minutage ? minutage.split(':').reduce((total, part) => total * 60 + Number(part), 0) : 0;
        segments.push({ t, texte });
      }
      return segments;
    };
    let segments = lirePanneau();
    if (!segments.length && ouvrirPanneau) {
      const bouton = document.querySelector('ytd-video-description-transcript-section-renderer button, button[aria-label*="transcri" i]');
      if (bouton) {
        bouton.click();
        for (let i = 0; i < 16 && !segments.length; i++) {
          await attendre(250);
          segments = lirePanneau();
        }
      }
    }
    if (segments.length) resultat.transcription = { segments, langue: '', source: 'panneau', automatique: false };
    return resultat;
  }

  /**
   * Pose un voile sur la page et laisse l'utilisateur tracer un rectangle.
   * Renvoie { x, y, largeur, hauteur, ratio } en pixels CSS, ou null si Échap.
   */
  function choisirZone() {
    return new Promise((resolve) => {
      const voile = document.createElement('div');
      voile.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(15,23,42,.35);';
      const cadre = document.createElement('div');
      cadre.style.cssText = 'position:fixed;border:2px solid #fff;box-shadow:0 0 0 9999px rgba(15,23,42,.45);display:none;pointer-events:none;';
      const aide = document.createElement('div');
      aide.textContent = 'Tracez la zone à capturer. Échap pour annuler.';
      aide.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;font:14px system-ui,sans-serif;padding:8px 14px;border-radius:8px;pointer-events:none;';
      voile.appendChild(cadre);
      voile.appendChild(aide);
      let depart = null;
      const finir = (zone) => {
        document.removeEventListener('keydown', surTouche, true);
        voile.remove();
        // Deux images d'attente : le voile doit avoir disparu avant la capture.
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(zone)));
      };
      const surTouche = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finir(null);
        }
      };
      voile.addEventListener('mousedown', (e) => {
        depart = { x: e.clientX, y: e.clientY };
        voile.style.background = 'transparent';
        aide.style.display = 'none';
        cadre.style.display = 'block';
        e.preventDefault();
      });
      voile.addEventListener('mousemove', (e) => {
        if (!depart) return;
        cadre.style.left = Math.min(depart.x, e.clientX) + 'px';
        cadre.style.top = Math.min(depart.y, e.clientY) + 'px';
        cadre.style.width = Math.abs(e.clientX - depart.x) + 'px';
        cadre.style.height = Math.abs(e.clientY - depart.y) + 'px';
      });
      voile.addEventListener('mouseup', (e) => {
        if (!depart) return;
        const zone = {
          x: Math.min(depart.x, e.clientX), y: Math.min(depart.y, e.clientY),
          largeur: Math.abs(e.clientX - depart.x), hauteur: Math.abs(e.clientY - depart.y),
          ratio: window.devicePixelRatio || 1
        };
        finir(zone.largeur > 8 && zone.hauteur > 8 ? zone : null);
      });
      document.addEventListener('keydown', surTouche, true);
      document.documentElement.appendChild(voile);
    });
  }

  /** Renvoie uniquement le texte sélectionné dans la page. */
  function lireSelection() {
    const s = window.getSelection ? window.getSelection() : null;
    return s ? s.toString().replace(/\u00a0/g, ' ').trim() : '';
  }

  racine.CaptureExtraction = { extrairePage, extraireYoutube, choisirZone, lireSelection };
})(typeof self !== 'undefined' ? self : globalThis);
