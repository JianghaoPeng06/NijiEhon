import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const serverFiles = [
  'runtime.mjs', 'server.mjs', 'content.mjs', 'images.mjs', 'site-copy.mjs', 'package-lock.json',
  'public/purchase-options.js', 'public/slug.js',
  '../../orders/api.js', '../../orders/session.js', '../../order.js',
  '../../auth-config.js', '../../payment-config.js', '../../shop.js'
];

export function runtimeVersion() {
  const digest = createHash('sha256');
  for (const file of serverFiles) {
    const data = readFileSync(new URL(file, import.meta.url));
    digest.update(`${file}\0${data.length}\0`).update(data);
  }
  return digest.digest('hex');
}

if (process.argv.includes('--print-admin-version')) console.log(runtimeVersion());
