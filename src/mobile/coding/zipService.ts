import JSZip from 'jszip';
import { getMobileBridge } from '../mobileTypes';
import {
  getBaseName,
  makeNodeId,
  normalizeVirtualPath,
  sortNodes,
  upsertVirtualNode,
} from './storage';
import {
  inferLanguageFromPath,
  type StudioNode,
  type StudioProject,
} from './types';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function triggerFileDownload(
  filename: string,
  mimeType: string,
  data: string | Blob,
): Promise<{ ok: boolean; message: string }> {
  const bridge = getMobileBridge();
  return (async () => {
    if (bridge?.exportCodingFile) {
      if (typeof data === 'string') {
        bridge.exportCodingFile(filename, mimeType, data, false);
        return { ok: true, message: `Opening Android save dialog for ${filename}...` };
      }
      const buffer = await data.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      bridge.exportCodingFile(filename, mimeType, base64, true);
      return { ok: true, message: `Opening Android save dialog for ${filename}...` };
    }

    if (typeof document === 'undefined') {
      return { ok: false, message: 'Download requires a browser or Android WebView.' };
    }

    const blob = typeof data === 'string' ? new Blob([data], { type: mimeType }) : data;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    return { ok: true, message: `Downloaded ${filename}.` };
  })();
}

export async function buildProjectZipBlob(project: StudioProject): Promise<Blob> {
  const zip = new JSZip();
  const rootSlug = project.name.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
  const root = zip.folder(rootSlug) || zip;

  for (const node of project.nodes) {
    const cleanPath = normalizeVirtualPath(node.path);
    if (!cleanPath) continue;
    if (node.kind === 'folder') {
      root.folder(cleanPath);
    } else {
      const content = node.content || '';
      const dataMatch = /^data:image\/[a-z0-9+.-]+;base64,([A-Za-z0-9+/=]+)$/i.exec(content.trim());
      if (dataMatch) {
        root.file(cleanPath, dataMatch[1], { base64: true });
      } else {
        root.file(cleanPath, content);
      }
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export async function exportProjectAsZip(
  project: StudioProject,
): Promise<{ ok: boolean; message: string }> {
  const slug = project.name.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').toLowerCase() || 'darkmask-project';
  const blob = await buildProjectZipBlob(project);
  return triggerFileDownload(`${slug}.zip`, 'application/zip', blob);
}

export async function exportSingleProjectFile(
  node: StudioNode,
): Promise<{ ok: boolean; message: string }> {
  if (node.kind !== 'file') {
    return { ok: false, message: 'Select a file to download.' };
  }
  return triggerFileDownload(
    node.name || 'file.txt',
    'text/plain;charset=utf-8',
    node.content || '',
  );
}

const TEXT_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'scss', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx',
  'py', 'java', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'json', 'md', 'txt',
  'xml', 'yml', 'yaml', 'svg', 'sql', 'sh', 'env', 'gitignore',
]);

function isLikelyTextFile(path: string): boolean {
  const base = getBaseName(path).toLowerCase();
  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  return TEXT_EXTENSIONS.has(ext) || base === 'readme' || base === 'makefile' || base === 'dockerfile';
}

export async function importZipToProject(
  file: File,
  fallbackName?: string,
): Promise<StudioProject> {
  const zip = await JSZip.loadAsync(file);
  const now = Date.now();
  const entries = Object.values(zip.files);
  const nonEmptyPaths = entries.map((e) => e.name.replace(/\\/g, '/').replace(/^\/+/, ''));

  // Strip shared single top-level wrapper folder when present
  let commonPrefix = '';
  const firstSlashSegments = new Set(
    nonEmptyPaths.filter(Boolean).map((p) => (p.includes('/') ? p.split('/')[0] : '')),
  );
  if (firstSlashSegments.size === 1) {
    const candidate = [...firstSlashSegments][0];
    if (candidate && nonEmptyPaths.every((p) => !p || p === `${candidate}/` || p.startsWith(`${candidate}/`))) {
      commonPrefix = `${candidate}/`;
    }
  }

  let nodes: StudioNode[] = [];
  for (const entry of entries) {
    if (entry.dir) continue;
    let rel = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (commonPrefix && rel.startsWith(commonPrefix)) {
      rel = rel.slice(commonPrefix.length);
    }
    if (!rel || rel.startsWith('__MACOSX/')) continue;
    let safePath: string;
    try {
      safePath = normalizeVirtualPath(rel);
    } catch {
      continue;
    }
    if (!safePath || !isLikelyTextFile(safePath)) continue;
    const text = await entry.async('string');
    if (text.length > 512_000) continue;
    nodes = upsertVirtualNode(nodes, safePath, 'file', text);
  }

  const firstFile = nodes.find((n) => n.kind === 'file');
  const htmlFile = nodes.find((n) => n.kind === 'file' && n.path.toLowerCase().endsWith('index.html'));
  const active = htmlFile?.path || firstFile?.path || null;

  const projectName =
    fallbackName ||
    file.name.replace(/\.zip$/i, '').replace(/[-_]+/g, ' ').trim() ||
    'Imported Project';

  return {
    id: makeNodeId(),
    name: projectName,
    template: 'web-app',
    nodes: sortNodes(nodes),
    openPaths: active ? [active] : [],
    activePath: active,
    createdAt: now,
    updatedAt: now,
  };
}

export async function importLocalFilesIntoProject(
  project: StudioProject,
  files: FileList,
): Promise<StudioProject> {
  let nodes = [...project.nodes];
  let firstImported: string | null = null;
  const now = Date.now();

  for (const file of Array.from(files)) {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    let clean: string;
    try {
      clean = normalizeVirtualPath(rawRel);
    } catch {
      continue;
    }
    if (!clean) continue;
    const content = await file.text();
    if (content.length > 512_000) continue;
    nodes = upsertVirtualNode(nodes, clean, 'file', content);
    if (!firstImported) firstImported = clean;
  }

  const openPaths =
    firstImported && !project.openPaths.includes(firstImported)
      ? [...project.openPaths, firstImported]
      : project.openPaths;

  return {
    ...project,
    nodes,
    openPaths,
    activePath: firstImported || project.activePath,
    updatedAt: now,
  };
}

export function parsePackageDependencies(project: StudioProject): Record<string, string> {
  const pkgFile = project.nodes.find(
    (n) => n.kind === 'file' && n.path.toLowerCase() === 'package.json',
  );
  if (!pkgFile?.content) return {};
  try {
    const parsed = JSON.parse(pkgFile.content);
    if (parsed && typeof parsed.dependencies === 'object' && parsed.dependencies !== null) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.dependencies)) {
        if (typeof k === 'string' && typeof v === 'string' && /^[a-zA-Z0-9@/._-]+$/.test(k)) {
          out[k] = v;
        }
      }
      return out;
    }
  } catch {
    /* ignore malformed package.json */
  }
  return {};
}

export function buildPreviewHtmlFromProject(project: StudioProject): {
  html: string;
  entryPath: string | null;
  warnings: string[];
} {
  const files = project.nodes.filter((n) => n.kind === 'file');
  const warnings: string[] = [];

  const activeHtml =
    project.activePath && project.activePath.toLowerCase().endsWith('.html')
      ? files.find((f) => f.path === project.activePath)
      : undefined;

  const indexHtml =
    activeHtml ||
    files.find((f) => f.path.toLowerCase() === 'index.html') ||
    files.find((f) => f.path.toLowerCase().endsWith('.html'));

  if (!indexHtml) {
    return {
      html: `<!DOCTYPE html><html><body style="background:#070b14;color:#94a3b8;font-family:system-ui;padding:24px;"><h2>No HTML entry file</h2><p>Create <code>index.html</code> to preview your web application.</p></body></html>`,
      entryPath: null,
      warnings: ['No HTML file found in project.'],
    };
  }

  const fileMap = new Map<string, StudioNode>();
  for (const f of files) {
    fileMap.set(f.path, f);
  }

  const resolveSibling = (refPath: string): StudioNode | undefined => {
    const cleanRef = refPath.split('?')[0].split('#')[0].replace(/^\.\//, '').replace(/^\/+/, '');
    if (fileMap.has(cleanRef)) return fileMap.get(cleanRef);
    const parentIdx = indexHtml.path.lastIndexOf('/');
    const parent = parentIdx > 0 ? indexHtml.path.slice(0, parentIdx + 1) : '';
    if (parent && fileMap.has(`${parent}${cleanRef}`)) return fileMap.get(`${parent}${cleanRef}`);
    return undefined;
  };

  let html = indexHtml.content || '';

  // Inline local <link rel="stylesheet" href="..."> tags safely
  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (full, href: string) => {
      if (/^https?:\/\//i.test(href)) return full;
      const target = resolveSibling(href);
      if (!target) {
        warnings.push(`Stylesheet not found: ${href}`);
        return full;
      }
      return `<style data-source="${target.path}">\n${target.content || ''}\n</style>`;
    },
  );

  // Inline local <script src="..."></script> tags safely
  html = html.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)><\/script>/gi,
    (full, before: string, src: string, after: string) => {
      if (/^https?:\/\//i.test(src)) return full;
      const target = resolveSibling(src);
      if (!target) {
        warnings.push(`Script not found: ${src}`);
        return full;
      }
      const attrs = `${before} ${after}`.trim();
      const escapedContent = (target.content || '').replace(/<\/script/gi, '<\\/script');
      return `<script ${attrs} data-source="${target.path}">\n${escapedContent}\n</script>`;
    },
  );

  // Resolve virtual local image assets (assets/*.webp, etc.) into data URIs for sandboxed srcDoc preview
  html = html.replace(
    /(\b(?:src|poster)\s*=\s*["'])([^"']+)(["'])/gi,
    (full, prefix: string, ref: string, suffix: string) => {
      if (/^(?:https?:|data:|blob:|mailto:|tel:|#)/i.test(ref)) return full;
      const target = resolveSibling(ref);
      if (target?.content && /^data:image\//i.test(target.content.trim())) {
        return `${prefix}${target.content.trim()}${suffix}`;
      }
      return full;
    },
  );

  html = html.replace(
    /(\bsrcset\s*=\s*["'])([^"']+)(["'])/gi,
    (full, prefix: string, srcsetVal: string, suffix: string) => {
      const mapped = srcsetVal
        .split(',')
        .map((entry) => {
          const parts = entry.trim().split(/\s+/);
          const urlPart = parts[0] || '';
          if (!urlPart || /^(?:https?:|data:|blob:)/i.test(urlPart)) return entry.trim();
          const target = resolveSibling(urlPart);
          if (target?.content && /^data:image\//i.test(target.content.trim())) {
            parts[0] = target.content.trim();
            return parts.join(' ');
          }
          return entry.trim();
        })
        .join(', ');
      return `${prefix}${mapped}${suffix}`;
    },
  );

  // Build compact virtual file registry for relative fetch('products.json') / dynamic asset lookup
  const virtualAssetRegistry: Record<string, string> = {};
  for (const f of files) {
    if (f.path.startsWith('dist/')) continue;
    const lower = f.path.toLowerCase();
    if (
      lower.endsWith('.json') ||
      lower.endsWith('.md') ||
      lower.endsWith('.txt') ||
      (typeof f.content === 'string' && f.content.startsWith('data:image/'))
    ) {
      virtualAssetRegistry[f.path] = f.content || '';
    }
  }
  const safeVirtualJson = JSON.stringify(virtualAssetRegistry).replace(/<\/script/gi, '<\\/script');

  // Resolve installed package.json dependencies via ESM importmap when project has no custom importmap
  const deps = parsePackageDependencies(project);
  const depKeys = Object.keys(deps);
  let importMapScript = '';
  if (depKeys.length > 0 && !/<script\b[^>]*type=["']importmap["']/i.test(html)) {
    const imports: Record<string, string> = {};
    for (const pkg of depKeys) {
      const ver = deps[pkg].trim();
      const cleanVer = ver && ver !== 'latest' && ver !== '*' ? `@${ver.replace(/^[\^~]/, '')}` : '';
      imports[pkg] = `https://esm.sh/${pkg}${cleanVer}`;
      imports[`${pkg}/`] = `https://esm.sh/${pkg}${cleanVer}/`;
    }
    importMapScript = `<script type="importmap">${JSON.stringify({ imports })}</script>\n`;
  }

  // Bridge console & virtual relative asset fetch (products.json, assets/*.webp) out to PreviewPane safely
  const consoleBridgeScript = `<script>(function(){
    var __dmVirtualFiles = ${safeVirtualJson};
    var __origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
    if (__origFetch) {
      window.fetch = function(input, init) {
        try {
          var rawUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          if (rawUrl && !/^(?:https?:|data:|blob:)/i.test(rawUrl)) {
            var clean = rawUrl.split('?')[0].split('#')[0].replace(/^\\.\\//, '').replace(/^\\/+/, '');
            if (Object.prototype.hasOwnProperty.call(__dmVirtualFiles, clean)) {
              var body = __dmVirtualFiles[clean];
              var mime = clean.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8';
              return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': mime } }));
            }
          }
        } catch(e) {}
        return __origFetch(input, init);
      };
    }
    window.__DARKMASK_VIRTUAL_FILES__ = __dmVirtualFiles;
    var send = function(level, args){
      try {
        var text = Array.prototype.slice.call(args).map(function(a){
          if (typeof a === 'object') { try { return JSON.stringify(a); } catch(e) { return String(a); } }
          return String(a);
        }).join(' ');
        window.parent.postMessage({ source: 'darkmask-preview', level: level, text: text }, '*');
      } catch(e) {}
    };
    ['log','info','warn','error'].forEach(function(fn){
      var orig = console[fn];
      console[fn] = function(){ send(fn, arguments); if (orig) return orig.apply(console, arguments); };
    });
    window.addEventListener('error', function(e){ send('error', [e.message || 'Script error']); });
    window.addEventListener('unhandledrejection', function(e){ send('error', ['Unhandled promise rejection: ' + (e.reason && e.reason.message ? e.reason.message : e.reason)]); });
  })();</script>`;

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${importMapScript}${consoleBridgeScript}`);
  } else {
    html = `${importMapScript}${consoleBridgeScript}\n${html}`;
  }

  return { html, entryPath: indexHtml.path, warnings };
}

export async function exportStandaloneHtmlBundle(
  project: StudioProject,
): Promise<{ ok: boolean; message: string; bytes: number }> {
  const bundled = buildPreviewHtmlFromProject(project);
  if (!bundled.entryPath) {
    return {
      ok: false,
      message: 'Create an HTML entry file (e.g. index.html) before exporting a standalone dist build.',
      bytes: 0,
    };
  }
  const slug = project.name.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').toLowerCase() || 'darkmask-app';
  const res = await triggerFileDownload(`${slug}-dist.html`, 'text/html;charset=utf-8', bundled.html);
  return { ...res, bytes: bundled.html.length };
}

export function getSuggestedExtension(lang: string): string {
  switch (lang) {
    case 'javascript':
      return 'js';
    case 'python':
      return 'py';
    case 'java':
      return 'java';
    case 'cpp':
      return 'cpp';
    case 'c':
      return 'c';
    case 'css':
      return 'css';
    case 'html':
      return 'html';
    case 'xml':
      return 'xml';
    case 'kotlin':
      return 'kt';
    case 'sql':
      return 'sql';
    case 'json':
      return 'json';
    case 'markdown':
      return 'md';
    case 'text':
      return 'txt';
    default:
      return inferLanguageFromPath(`file.${lang}`) === 'text' ? 'txt' : lang;
  }
}
