# Capture Notion

Extension Chrome (Manifest V3) qui range une page web, un post LinkedIn ou une vidéo YouTube :

- dans vos **bases Notion**, une page par destination cochée, avec les champs remplis ;
- ou dans votre **Second Cerveau** (coffre de notes Markdown), au bon dossier.

Une bascule en haut du panneau passe de l'un à l'autre. L'IA (au choix : DeepSeek, Ollama, Mistral, Qwen, OpenRouter ou tout service compatible OpenAI) résume le contenu, conseille où ranger et remplit les champs. Chaque fonction avancée a un bouton **?** qui l'explique au clic.

Aucun serveur intermédiaire : l'extension parle directement à l'API Notion, au service IA choisi et à votre connecteur Second Cerveau. Les réglages et les jetons restent dans le navigateur.

## Installation

1. Ouvrez `chrome://extensions`, activez le **mode développeur**.
2. **Charger l'extension non empaquetée**, puis choisissez le dossier `extension/`.
3. La page d'options s'ouvre. Suivez les étapes ci-dessous.

## Réglages

### 1. Notion (API officielle)

1. Sur [notion.so/profile/integrations](https://www.notion.so/profile/integrations), créez une intégration interne avec les capacités lire, insérer et mettre à jour du contenu.
2. Collez son jeton dans les options, puis **Tester**.
3. Dans Notion, pour chaque base à alimenter : menu `...` > **Connexions** > ajoutez l'intégration.

### 2. IA

Choisissez le service, collez sa clé, **Tester**, puis décrivez votre contexte en quelques lignes. Sans IA, tout fonctionne sauf les automatismes.

| Service | Modèle proposé | Coût |
|---|---|---|
| DeepSeek (par défaut) | `deepseek-flash` | à l'usage, moins d'un centime par capture |
| Ollama Cloud | `deepseek-v4.1-flash` | à l'usage, sans abonnement obligatoire |
| Ollama sur votre ordinateur | à télécharger (`ollama pull`) | gratuit, rien ne sort de la machine |
| Mistral, Qwen, OpenRouter, autre | au choix | selon le service |

Chaque service garde sa propre clé. Avec un service en ligne, le texte de la page lui est envoyé : n'y passez pas de contenu confidentiel ni de données de santé.

### 3. Second Cerveau (facultatif)

Adresse du connecteur (elle se termine par `/mcp`) et jeton de service. L'extension appelle l'outil `cerveau_ecrire` en mode `creer`. Le serveur applique ses règles ; un refus est affiché tel quel.

| Choix dans le panneau | Dossier de la note |
|---|---|
| Elliacare / OCD / Perso + Source, veille | `<univers>/Veille/` |
| Elliacare / OCD / Perso + Idée | `<univers>/Idees/` |
| Post LinkedIn (moi) | `10_Elliacare/Idees-Posts-LinkedIn/Franck-Perso/` |
| Post LinkedIn (Elliacare) | `10_Elliacare/Idees-Posts-LinkedIn/Elliacare/` |
| À trier | `00_Inbox/` |

Nom du fichier : `AAAA-MM-JJ_sujet-court.md`. En-tête : `type`, `univers`, `statut: a-traiter`, `cree`, `source: manuel`, plus `url`, `auteur`, `site`.

### 4. Destinations et formulaires

- **Destination** : une case à cocher du panneau, reliée à une base Notion. Pour chaque champ : texte avec variables (`{titre}`, `{url}`, `{auteur}`, `{resume}`...), IA, valeur fixe ou saisie à la main.
- **Formulaire** : l'écran proposé selon la page. LinkedIn, YouTube et Page web existent d'office ; vous pouvez en ajouter pour un site précis. Chaque formulaire a ses destinations, ses cases cochées d'office et ses automatismes IA.

## Usage

- Clic sur l'icône (ou `Alt+Maj+N`) : le panneau latéral s'ouvre et lit la page.
- **LinkedIn** : post au centre de l'écran (ou celui dont un passage est sélectionné), auteur, intitulé, date, réactions, images. Aussi : profils, articles, offres.
- **YouTube** : titre, chaîne, durée, vues, description, transcription horodatée.
- **Web** : article nettoyé (titres, listes, citations, images), auteur, date.
- Extraits surlignés : sélection puis `+ Sélection de la page`, clic droit, ou `Alt+Maj+H`.
- Captures d'écran (écran visible ou zone), image de couverture au choix.
- `Alt+Maj+S` enregistre sans passer par la souris. Une pastille ✓ signale une page déjà enregistrée.
- En mode Notion, le bouton 🧠 envoie aussi la capture au Second Cerveau en un clic.

## Tests

```
npm test
```

- `tests/tests-unitaires.js` : modèle, blocs et propriétés Notion, IA, note du Second Cerveau.
- `tests/test-extension.js` : l'extension chargée dans Chromium (Playwright), avec de faux serveurs Notion, IA et Second Cerveau et des pages LinkedIn, YouTube et web simulées.

`npm run zip` produit `dist/capture-notion.zip`.

## Limites connues

- Les sélecteurs LinkedIn et YouTube suivent le code de ces sites, qui change souvent. Ils sont testés sur des pages simulées, pas sur les sites réels.
- Pas de modèles de page Notion, de propriétés relation ou personne, de capture de page entière, ni de mise à jour d'une page existante (chaque enregistrement crée une page).
- Les captures d'écran et les images ne partent que vers Notion.
- Chrome uniquement.
