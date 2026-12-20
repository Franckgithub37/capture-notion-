// Fabrique dist/capture-notion.zip à partir du dossier extension/ (nécessite la commande zip).
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync } = require('node:fs');
const { join } = require('node:path');

const racine = join(__dirname, '..');
const sortie = join(racine, 'dist', 'capture-notion.zip');
mkdirSync(join(racine, 'dist'), { recursive: true });
rmSync(sortie, { force: true });
execFileSync('zip', ['-r', '-q', sortie, '.', '-x', '.*'], { cwd: join(racine, 'extension') });
console.log('Archive créée : ' + sortie);
