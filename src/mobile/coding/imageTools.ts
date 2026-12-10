import type { ReferenceImageItem, StudioProject } from './types';
import { upsertVirtualNode } from './storage';

export interface ImageAssetVariant {
  path: string;
  smallPath: string;
  dataUrl: string;
  smallDataUrl: string;
  mimeType: 'image/webp' | 'image/svg+xml' | 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  alt: string;
}

export interface CreditEntry {
  assetPath: string;
  title: string;
  source: string;
  creator: string;
  license: string;
  sourceUrl?: string;
}

export interface ProductCatalogItem {
  id: string;
  name: string;
  price: string;
  category: string;
  image: string;
  imageSmall?: string;
  alt: string;
  description?: string;
  badge?: string;
}

export function slugifyAssetName(raw: string): string {
  const withoutExt = String(raw || '')
    .trim()
    .replace(/\.[a-z0-9]{1,6}$/i, '');
  const slug = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || `asset-${Date.now().toString(36)}`;
}

export function inferAltTextFromName(rawName: string, fallback = 'Project image asset'): string {
  const cleaned = String(rawName || '')
    .replace(/\.[a-z0-9]{1,6}$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || /^img\d*$|^image\d*$|^screenshot\d*$/i.test(cleaned)) {
    return fallback;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader unavailable'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

function renderDataUrlScaledWebp(
  srcDataUrl: string,
  maxWidth: number,
  quality: number,
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve({ dataUrl: srcDataUrl, width: maxWidth, height: Math.round(maxWidth * 0.75) });
      return;
    }

    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || maxWidth;
        const natH = img.naturalHeight || Math.round(maxWidth * 0.75);
        const scale = natW > maxWidth ? maxWidth / natW : 1;
        const targetW = Math.max(1, Math.round(natW * scale));
        const targetH = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: srcDataUrl, width: natW, height: natH });
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const webpUrl = canvas.toDataURL('image/webp', quality);
        if (webpUrl.startsWith('data:image/webp')) {
          resolve({ dataUrl: webpUrl, width: targetW, height: targetH });
          return;
        }
        resolve({ dataUrl: srcDataUrl, width: targetW, height: targetH });
      } catch {
        resolve({ dataUrl: srcDataUrl, width: maxWidth, height: Math.round(maxWidth * 0.75) });
      }
    };
    img.onerror = () => {
      resolve({ dataUrl: srcDataUrl, width: maxWidth, height: Math.round(maxWidth * 0.75) });
    };
    img.src = srcDataUrl;
  });
}

/**
 * Resizes and compresses a user photo or base64 image into WebP at responsive
 * sizes (`1200px` main + `640px` small) with clean `assets/<slug>.webp` paths.
 */
export async function convertImageToResponsiveWebp(
  source: File | string,
  rawName: string,
  altText?: string,
  existingPaths: string[] = [],
): Promise<ImageAssetVariant> {
  const srcDataUrl =
    typeof source === 'string' ? source : await readBlobAsDataUrl(source);
  let baseSlug = slugifyAssetName(rawName);
  const existingSet = new Set(existingPaths.map((p) => p.toLowerCase()));
  let candidatePath = `assets/${baseSlug}.webp`;
  let suffix = 2;
  while (existingSet.has(candidatePath.toLowerCase())) {
    candidatePath = `assets/${baseSlug}-${suffix}.webp`;
    suffix += 1;
  }
  const smallPath = candidatePath.replace(/\.webp$/i, '-sm.webp');

  const mainRes = await renderDataUrlScaledWebp(srcDataUrl, 1200, 0.84);
  const smallRes = await renderDataUrlScaledWebp(srcDataUrl, 640, 0.78);

  const detectedMime: ImageAssetVariant['mimeType'] = mainRes.dataUrl.startsWith('data:image/webp')
    ? 'image/webp'
    : mainRes.dataUrl.startsWith('data:image/svg+xml')
      ? 'image/svg+xml'
      : mainRes.dataUrl.startsWith('data:image/jpeg')
        ? 'image/jpeg'
        : 'image/png';

  return {
    path: candidatePath,
    smallPath,
    dataUrl: mainRes.dataUrl,
    smallDataUrl: smallRes.dataUrl,
    mimeType: detectedMime,
    width: mainRes.width,
    height: mainRes.height,
    alt: (altText || '').trim() || inferAltTextFromName(rawName),
  };
}

/**
 * Persists responsive WebP asset nodes into the virtual project cleanly.
 */
export async function saveAttachedPhotosAsProjectWebpAssets(
  project: StudioProject,
  images: ReferenceImageItem[],
): Promise<{
  project: StudioProject;
  savedAssets: ImageAssetVariant[];
  creditsMarkdown: string;
}> {
  let nextNodes = [...project.nodes];
  const existingPaths = nextNodes.map((n) => n.path);
  const savedAssets: ImageAssetVariant[] = [];
  const creditAdditions: CreditEntry[] = [];

  for (const img of images) {
    const asset = await convertImageToResponsiveWebp(
      img.dataUrl,
      img.name,
      inferAltTextFromName(img.name, 'Uploaded project photo'),
      existingPaths,
    );
    existingPaths.push(asset.path, asset.smallPath);
    nextNodes = upsertVirtualNode(nextNodes, asset.path, 'file', asset.dataUrl);
    nextNodes = upsertVirtualNode(nextNodes, asset.smallPath, 'file', asset.smallDataUrl);
    savedAssets.push(asset);
    creditAdditions.push({
      assetPath: asset.path,
      title: asset.alt,
      source: 'User Upload',
      creator: 'Project Owner',
      license: 'User-supplied project asset',
    });
  }

  const existingCredits = nextNodes.find(
    (n) => n.kind === 'file' && (n.path === 'CREDITS.md' || n.path === 'CREDITS'),
  )?.content;
  const creditsMarkdown = mergeCreditEntries(existingCredits, creditAdditions);
  nextNodes = upsertVirtualNode(nextNodes, 'CREDITS.md', 'file', creditsMarkdown);

  return {
    project: {
      ...project,
      nodes: nextNodes,
      updatedAt: Date.now(),
    },
    savedAssets,
    creditsMarkdown,
  };
}

export function buildCreditsFileContent(entries: CreditEntry[]): string {
  const lines: string[] = [
    '# Image & Media Credits',
    '',
    'Licensed and attributed assets used in this project:',
    '',
    '| Asset File | Title | Source | Creator | License |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const e of entries) {
    const safeCell = (v: string) => String(v || '').replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim();
    const creatorLabel =
      e.sourceUrl && /^https?:\/\//i.test(e.sourceUrl)
        ? `[${safeCell(e.creator)}](${e.sourceUrl})`
        : safeCell(e.creator);
    lines.push(
      `| \`${safeCell(e.assetPath)}\` | ${safeCell(e.title)} | ${safeCell(e.source)} | ${creatorLabel} | ${safeCell(e.license)} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

export function parseCreditEntries(markdown: string | undefined): CreditEntry[] {
  if (!markdown) return [];
  const entries: CreditEntry[] = [];
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || trimmed.startsWith('| Asset File') || trimmed.startsWith('| ---')) {
      continue;
    }
    const cols = trimmed
      .slice(1, trimmed.endsWith('|') ? -1 : undefined)
      .split('|')
      .map((c) => c.trim());
    if (cols.length < 5) continue;
    const assetPath = cols[0].replace(/`/g, '').trim();
    if (!assetPath) continue;
    let creator = cols[3];
    let sourceUrl: string | undefined;
    const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/i.exec(creator);
    if (linkMatch) {
      creator = linkMatch[1].trim();
      sourceUrl = linkMatch[2].trim();
    }
    entries.push({
      assetPath,
      title: cols[1],
      source: cols[2],
      creator,
      license: cols[4],
      sourceUrl,
    });
  }
  return entries;
}

export function mergeCreditEntries(
  existingMarkdown: string | undefined,
  additions: CreditEntry[],
): string {
  const byPath = new Map<string, CreditEntry>();
  for (const prev of parseCreditEntries(existingMarkdown)) {
    byPath.set(prev.assetPath, prev);
  }
  for (const item of additions) {
    byPath.set(item.assetPath, item);
  }
  return buildCreditsFileContent(Array.from(byPath.values()));
}

export function upsertProductsJson(
  existingJson: string | undefined,
  additions: ProductCatalogItem[],
): string {
  let existingList: ProductCatalogItem[] = [];
  if (existingJson && existingJson.trim()) {
    try {
      const parsed = JSON.parse(existingJson);
      const rawArr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.products)
          ? parsed.products
          : [];
      existingList = rawArr.filter((x: unknown): x is ProductCatalogItem =>
        Boolean(x && typeof x === 'object' && typeof (x as any).name === 'string'),
      );
    } catch {
      existingList = [];
    }
  }

  const byKey = new Map<string, ProductCatalogItem>();
  for (const item of existingList) {
    const key = (item.id || item.name).toLowerCase().trim();
    byKey.set(key, item);
  }
  for (const next of additions) {
    const key = (next.id || next.name).toLowerCase().trim();
    byKey.set(key, next);
  }

  return `${JSON.stringify({ products: Array.from(byKey.values()) }, null, 2)}\n`;
}

export function extractRequestedProductSubjects(promptText: string): string[] {
  const lower = String(promptText || '').toLowerCase();
  const explicit = /(?:put|add|use|fetch|find|show|include|generate|get)\s+(?:real\s+|licensed\s+|stock\s+)?(?:product\s+)?(?:photos?|images?|pictures?)\s+(?:of|for)\s+([a-z0-9,\s&-]{2,120})/i.exec(
    lower,
  );
  if (explicit && explicit[1]) {
    const parts = explicit[1]
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.replace(/\b(?:images?|photos?|pictures?|for\s+my\s+.*|into\s+.*|in\s+my\s+.*)$/gi, '').trim())
      .filter((s) => s.length >= 2 && s.length <= 40);
    if (parts.length > 0) return parts.slice(0, 8);
  }

  const foodStoreDefaults = [
    'fresh organic apples',
    'fresh milk bottle',
    'artisan wholegrain bread',
    'basmati rice grain',
    'ripe tomatoes',
    'extra virgin olive oil',
  ];
  if (/\b(?:grocery|mart|supermarket|kirana|veggie|vegetable|fruit|dairy)\b/i.test(lower)) {
    return foodStoreDefaults;
  }
  if (/\b(?:coffee|cafe|bakery|restaurant|food|menu|pizza|burger)\b/i.test(lower)) {
    return ['espresso coffee cup', 'fresh croissant pastry', 'artisan sourdough loaf', 'iced latte glass'];
  }
  if (/\b(?:fashion|clothing|apparel|shoe|sneaker|boutique)\b/i.test(lower)) {
    return ['minimalist white sneakers', 'cotton denim jacket', 'linen summer shirt', 'leather crossbody bag'];
  }
  if (/\b(?:electronics|tech|gadget|headphone|watch|laptop|store|shop|ecommerce|catalog)\b/i.test(lower)) {
    return ['wireless studio headphones', 'minimalist smartwatch', 'mechanical keyboard', 'portable camera'];
  }
  return ['featured product showcase', 'artisan craft collection', 'modern studio item', 'quality essentials'];
}
