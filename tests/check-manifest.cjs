const fs = require('node:fs');
const path = require('node:path');
const base = path.join(__dirname, '../extension');
const m = JSON.parse(fs.readFileSync(path.join(base, 'manifest.json'), 'utf8'));
for (const file of [m.background.service_worker, m.action.default_popup, ...m.content_scripts.flatMap(script => script.js)]) {
  if (!fs.existsSync(path.join(base, file))) throw new Error('Missing: ' + file);
}
console.log('Manifest references OK');
