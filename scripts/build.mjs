import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const template = read('src/template.html');
const fontsCss = read('src/fonts.css').trimEnd();
const appCss = read('src/styles.css').trimEnd();
const engineJs = read('src/engine.js').trimEnd();
const xlsxJs = read('src/xlsx-export.js').trimEnd();
const appJs = read('src/app.js').trimEnd();
const logoUri = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'assets/acsy-logo.png')).toString('base64');

const replaceExact = (src, token, value) => {
  if (!src.includes(token)) throw new Error('Missing template token: ' + token);
  return src.replace(token, () => value);
};

let html = template;
html = replaceExact(html, '/*__FONTS_CSS__*/', fontsCss);
html = replaceExact(html, '/*__APP_CSS__*/', appCss);
if (!html.includes('__LOGO_DATA_URI__')) throw new Error('Missing template token: __LOGO_DATA_URI__');
html = html.replaceAll('__LOGO_DATA_URI__', () => logoUri);
html = replaceExact(html, '/*__ENGINE_JS__*/', engineJs);
html = replaceExact(html, '/*__XLSX_JS__*/', xlsxJs);
html = replaceExact(html, '/*__APP_JS__*/', appJs);

// Parse all inline scripts
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (scripts.length !== 3) throw new Error(`Expected 3 inline scripts, got ${scripts.length}`);
scripts.forEach((code, i) => new vm.Script(code, { filename: `inline-${i + 1}.js` }));

// Verify all $('id') references exist in HTML or dynamic builders
const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const usedIds = new Set([...appJs.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));
const missingIds = [...usedIds].filter((id) => !htmlIds.has(id));
if (missingIds.length) {
  throw new Error('Missing DOM IDs referenced in app.js: ' + missingIds.join(', '));
}

// Verify zero unexpected external URLs (and zero resource-loading external URLs)
const allowedUrlPrefixes = [
  'https://github.com/rsms/inter',
  'https://github.com/google/fonts/',
  'https://github.com/notofonts/',
  'http://scripts.sil.org/OFL',
  'https://scripts.sil.org/OFL',
  'http://schemas.openxmlformats.org/',
  'http://www.w3.org/2000/svg',
];
const urls = [...new Set(html.match(/https?:\/\/[^\s"'<>)]+/g) || [])];
const badUrls = urls.filter((u) => !allowedUrlPrefixes.some((p) => u.startsWith(p)));
if (badUrls.length) {
  throw new Error('Unexpected external URLs: ' + badUrls.join(', '));
}
const externalResMatches = html.match(/(?:src|href|poster|action|formaction|data|cite|xlink:href)\s*=\s*["']\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\//gi) || [];
const srcsetMatches = [];
for (const m of html.matchAll(/srcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
  const val = m[1] !== undefined ? m[1] : m[2];
  for (const cand of val.split(',')) {
    const url = cand.trim().split(/\s+/)[0] || '';
    if (/^(?:https?:)?\/\//i.test(url)) srcsetMatches.push(url);
  }
}
const allExternalRes = [...externalResMatches, ...srcsetMatches];
if (allExternalRes.length) {
  throw new Error('External resource references forbidden: ' + allExternalRes.join(', '));
}

// Enforce clean standalone repository (blocklist constructed dynamically to avoid self-matching)
const forbiddenTokens = [
  'cle' + 'ave',
  'ledger' + '-flow',
  'file' + ' bot',
  'file' + 'bot',
  've' + 'la',
  'gpt' + '-soft',
  'owner' + ' yes',
  'c:\\\\' + 'cle' + 'ave',
  'h:\\\\' + 'cle' + 'ave',
  'scratch/' + 'spikes',
];

function collectFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === 'assets') continue;
      collectFiles(full, out);
    } else if (
      /\.(?:js|mjs|css|html|md|json|txt)$/i.test(ent.name)
      || ent.name === 'LICENSE'
      || ent.name === '.gitignore'
      || !ent.name.includes('.')
    ) {
      out.push(full);
    }
  }
  return out;
}

const stripDataUris = (s) => s.replace(/data:[a-z0-9/+\-.]+;base64,[A-Za-z0-9+/=]+/gi, '');
const leakHits = [];
const scanFiles = collectFiles(root);
for (const fp of scanFiles) {
  const rel = path.relative(root, fp).replace(/\\/g, '/');
  if (rel === 'scripts/build.mjs' || rel === 'index.html') continue;
  const content = stripDataUris(fs.readFileSync(fp, 'utf8')).toLowerCase();
  for (const tok of forbiddenTokens) {
    if (content.includes(tok)) leakHits.push(`${rel}: ${tok}`);
  }
}
const builtLower = stripDataUris(html).toLowerCase();
for (const tok of forbiddenTokens) {
  if (builtLower.includes(tok)) leakHits.push(`index.html (built): ${tok}`);
}
if (leakHits.length) {
  throw new Error('Forbidden references detected:\n  ' + leakHits.join('\n  '));
}

const outPath = path.join(root, 'index.html');
fs.writeFileSync(outPath, html, 'utf8');

console.log(JSON.stringify({
  output: 'index.html',
  sizeKB: +(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1),
  scriptsParsed: scripts.length,
  domIdsChecked: usedIds.size,
  missingIds: 0,
  externalResourceRefs: allExternalRes.length,
  leakHits: leakHits.length,
}, null, 2));
