import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { recordImages } from './content.mjs';

export const imageManifest = 'tools/admin/image-variants.json';

export const uploadRoles = {
  poster: false, article: false, cover: true, product: true
};

export async function prepareImage(bytes, card, canReuse) {
  const { default: sharp } = await import('sharp');
  const key = createHash('sha256').update(bytes).update('nijiehon-responsive-v1').digest('hex').slice(0, 24);
  const source = sharp(bytes).autoOrient();
  const { autoOrient: { width, height } } = await source.metadata();
  const entry = { original: { width, height } };
  const files = new Map();
  if (card) {
    const available = Math.min(width, height);
    const widths = [...new Set([160, 320, 480, 720].map(size => Math.min(size, available)))];
    entry.card = await Promise.all(widths.map(async size => {
      const path = `assets/responsive/${key}-card-${size}.webp`;
      if (!canReuse(path)) {
        const contents = await source.clone().resize(size, size, { fit: 'cover' }).webp({ quality: 76 }).toBuffer();
        files.set(path, contents);
      }
      return { path, width: size, height: size };
    }));
  }
  return { entry, files };
}

export async function buildImageVariants(data, resolveImage, canReuse) {
  const uses = new Map();
  function add(image, card = false) {
    if (!image) return;
    uses.set(image, card || Boolean(uses.get(image)));
  }
  add(data.poster.image);
  for (const product of data.products) {
    add(product.image, true);
    for (const image of recordImages(product)) add(image);
  }
  for (const article of data.articles) {
    add(article.image, true);
    for (const image of recordImages(article)) add(image);
  }

  const manifest = {};
  const files = new Map();
  for (const [image, card] of uses) {
    const { entry, files: variants } = await prepareImage(readFileSync(resolveImage(image)), card, canReuse);
    manifest[image] = entry;
    for (const [path, contents] of variants) files.set(path, contents);
  }
  return { files, manifest };
}
