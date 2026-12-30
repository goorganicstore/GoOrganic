import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './typecheck.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist');
const pages = [
  'index.html',
  'home.html',
  'checkout.html',
  'admin.html',
  'delivery.html',
  'privacy.html',
  'terms.html',
  'cookies.html',
  'refunds.html'
];

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const page of pages) {
  if (fs.existsSync(path.join(root, page))) {
    fs.copyFileSync(path.join(root, page), path.join(output, page));
  }
}

for (const directory of ['assets', 'media', 'src']) {
  if (fs.existsSync(path.join(root, directory))) {
    fs.cpSync(path.join(root, directory), path.join(output, directory), {
      recursive: true,
      filter: (srcPath) => !/\.(?:xlsx|xls|psd|tmp|bak)$/i.test(srcPath)
    });
  }
}

console.log('Prepared static output in dist.');
