const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
execFileSync(process.execPath, [path.join(__dirname, 'check.cjs')], { stdio: 'inherit' });

if (fs.lstatSync(output, { throwIfNoEntry: false })) {
  if (fs.realpathSync(output) !== path.join(fs.realpathSync(root), 'dist')) throw new Error('dist must be inside the site workspace');
  fs.rmSync(output, { recursive: true });
}
fs.mkdirSync(output);
const files = fs.readdirSync(root).filter(file => /\.(html|css|js)$/.test(file));
for (const file of [...files, '_redirects', 'robots.txt', 'sitemap.xml']) {
  fs.copyFileSync(path.join(root, file), path.join(output, file));
}
fs.cpSync(path.join(root, 'assets'), path.join(output, 'assets'), { recursive: true });
console.log(`Built ${files.length + 3} site files and assets in ${output}`);
