#!/usr/bin/env node
/**
 * Cross-platform direct Android APK builder for DARK MYRAA / DARK MASK AI.
 * Runs cleanly on Linux (ubuntu-latest / local), macOS, and Windows without PowerShell/System.Drawing.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

function fail(msg) {
  console.error(`\n[build-android] ERROR: ${msg}`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || projectRoot,
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: opts.shell || false,
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (res.error) {
    fail(`Failed to run ${cmd}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    if (opts.capture) {
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
    }
    fail(`Command exited with status ${res.status}: ${cmd} ${args.join(' ')}`);
  }
  return res;
}

function findBinary(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function resolveSdkRoot() {
  const envRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (envRoot && fs.existsSync(envRoot)) return path.resolve(envRoot);
  const common = [
    '/usr/local/lib/android/sdk',
    path.join(process.env.HOME || '', 'Android/Sdk'),
    path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk'),
    'C:\\Android\\android-sdk',
  ];
  return findBinary(common) || fail('ANDROID_HOME / ANDROID_SDK_ROOT not found with platform 35 and build-tools 35.0.0.');
}

function resolveJavaBin() {
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const bin = path.join(javaHome, 'bin');
    if (fs.existsSync(path.join(bin, isWin ? 'javac.exe' : 'javac'))) return bin;
  }
  try {
    const whichCmd = isWin ? 'where' : 'which';
    const out = execFileSync(whichCmd, ['javac'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
    if (out) return path.dirname(fs.realpathSync(out));
  } catch {
    /* ignore */
  }
  fail('JDK (javac/jar/keytool) not found. Set JAVA_HOME or install JDK 17/21.');
}

// Pure-JS PNG generator (256x256 obsidian shield emblem) when build/icon.png is absent
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function ensureAppIconPng(targetPng) {
  if (fs.existsSync(targetPng)) return;
  fs.mkdirSync(path.dirname(targetPng), { recursive: true });
  const size = 256;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      const px = rowStart + 1 + x * 4;
      let r = 6;
      let g = 10;
      let b = 22;
      // Glowing cyan orbital ring
      if (Math.abs(dist - 96) < 4.5) {
        r = 34; g = 211; b = 238;
      } else if (Math.abs(dist - 72) < 2.2) {
        r = 99; g = 102; b = 241;
      } else if (dist < 64) {
        const glow = 1 - dist / 64;
        r = Math.round(10 + glow * 26);
        g = Math.round(22 + glow * 95);
        b = Math.round(46 + glow * 130);
      }
      // Minimal geometric 'M' mark inside core
      const nx = x - cx;
      const ny = y - cy;
      const inM =
        ny >= -34 &&
        ny <= 34 &&
        (Math.abs(nx + 28) <= 5 ||
          Math.abs(nx - 28) <= 5 ||
          (ny <= 8 && (Math.abs(ny - (Math.abs(nx) * 1.15 - 26)) <= 5.5)));
      if (inM) {
        r = 224; g = 247; b = 255;
      }
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const compressed = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(targetPng, png);
  console.log(`[build-android] Generated default launcher icon at ${path.relative(projectRoot, targetPng)}`);
}

function collectFiles(dir, extFilter) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, extFilter));
    else if (!extFilter || full.endsWith(extFilter)) out.push(full);
  }
  return out;
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

// Appends DEX entries to aapt2's APK without rewriting/recompressing resources.arsc (must stay STORED on API 30+)
function appendEntriesToZip(zipPath, entries) {
  const buf = fs.readFileSync(zipPath);
  let eocdOffset = -1;
  const minStart = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) fail(`Invalid ZIP archive (missing EOCD): ${zipPath}`);

  const diskEntries = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const existingLocalData = buf.subarray(0, cdOffset);
  const existingCd = buf.subarray(cdOffset, cdOffset + cdSize);

  const localChunks = [existingLocalData];
  const cdChunks = [existingCd];
  let cursor = existingLocalData.length;
  const { dosTime, dosDate } = dosDateTime();

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
    const rawCrc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // Local file header signature
    lfh.writeUInt16LE(20, 4);         // Version needed (2.0)
    lfh.writeUInt16LE(0x0800, 6);     // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(rawCrc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // Central directory header signature
    cdh.writeUInt16LE(20, 4);         // Version made by
    cdh.writeUInt16LE(20, 6);         // Version needed
    cdh.writeUInt16LE(0x0800, 8);     // UTF-8 filename flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(rawCrc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(cursor, 42);    // Relative offset of local header

    localChunks.push(lfh, nameBuf, payload);
    cdChunks.push(cdh, nameBuf);
    cursor += lfh.length + nameBuf.length + payload.length;
  }

  const newCdOffset = cursor;
  const newCdBuffer = Buffer.concat(cdChunks);
  const newCount = totalEntries + entries.length;
  const newDiskCount = diskEntries + entries.length;

  const newEocd = Buffer.alloc(22);
  newEocd.writeUInt32LE(0x06054b50, 0);
  newEocd.writeUInt16LE(0, 4);
  newEocd.writeUInt16LE(0, 6);
  newEocd.writeUInt16LE(newDiskCount, 8);
  newEocd.writeUInt16LE(newCount, 10);
  newEocd.writeUInt32LE(newCdBuffer.length, 12);
  newEocd.writeUInt32LE(newCdOffset, 16);
  newEocd.writeUInt16LE(0, 20);

  fs.writeFileSync(zipPath, Buffer.concat([...localChunks, newCdBuffer, newEocd]));
}

function main() {
  const sdkRoot = resolveSdkRoot();
  const javaBin = resolveJavaBin();

  const buildToolsDir = path.join(sdkRoot, 'build-tools');
  const preferredTools = path.join(buildToolsDir, '35.0.0');
  let toolsRoot = fs.existsSync(preferredTools) ? preferredTools : null;
  if (!toolsRoot && fs.existsSync(buildToolsDir)) {
    const versions = fs.readdirSync(buildToolsDir).sort().reverse();
    if (versions.length > 0) toolsRoot = path.join(buildToolsDir, versions[0]);
  }
  if (!toolsRoot) fail(`No Android build-tools found under ${buildToolsDir}`);

  const androidJar = findBinary([
    path.join(sdkRoot, 'platforms', 'android-35', 'android.jar'),
    path.join(sdkRoot, 'platforms', 'android-34', 'android.jar'),
  ]) || fail('Missing platforms/android-35/android.jar in Android SDK.');

  const aapt2 = path.join(toolsRoot, isWin ? 'aapt2.exe' : 'aapt2');
  const d8 = path.join(toolsRoot, isWin ? 'd8.bat' : 'd8');
  const zipalign = path.join(toolsRoot, isWin ? 'zipalign.exe' : 'zipalign');
  const apksigner = path.join(toolsRoot, isWin ? 'apksigner.bat' : 'apksigner');
  const javac = path.join(javaBin, isWin ? 'javac.exe' : 'javac');
  const jar = path.join(javaBin, isWin ? 'jar.exe' : 'jar');
  const keytool = path.join(javaBin, isWin ? 'keytool.exe' : 'keytool');

  for (const tool of [aapt2, d8, zipalign, apksigner, javac, jar, keytool]) {
    if (!fs.existsSync(tool)) fail(`Missing Android/JDK tool: ${tool}`);
  }

  console.log('[build-android] 1/6 Building mobile web bundle (vite.mobile.config.ts)...');
  const viteBin = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (fs.existsSync(viteBin)) {
    run(process.execPath, [viteBin, 'build', '--config', 'vite.mobile.config.ts']);
  } else {
    const npxBin = isWin ? 'npx.cmd' : 'npx';
    run(npxBin, ['vite', 'build', '--config', 'vite.mobile.config.ts'], { shell: isWin });
  }

  console.log('[build-android] 2/6 Exporting shared personality & optional 3D assets...');
  run(process.execPath, ['--import', 'tsx', 'scripts/export-mobile-personality.ts']);

  const assetRoot = path.join(projectRoot, 'android', 'app', 'src', 'main', 'assets');
  const evelynDest = path.join(assetRoot, 'characters', 'evelyn');
  fs.rmSync(evelynDest, { recursive: true, force: true });
  fs.mkdirSync(path.join(assetRoot, 'characters'), { recursive: true });
  const evelynSrc = path.join(projectRoot, 'assets', 'characters', 'evelyn');
  if (fs.existsSync(evelynSrc)) {
    copyDirRecursive(evelynSrc, evelynDest);
  }

  const iconPng = path.join(projectRoot, 'build', 'icon.png');
  ensureAppIconPng(iconPng);

  const androidBuildParent = path.join(projectRoot, 'android', 'app', 'build');
  if (fs.existsSync(androidBuildParent)) {
    for (const entry of fs.readdirSync(androidBuildParent, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('direct-')) {
        fs.rmSync(path.join(androidBuildParent, entry.name), { recursive: true, force: true });
      }
    }
  }

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const buildRoot = path.join(androidBuildParent, `direct-${stamp}`);
  const classesDir = path.join(buildRoot, 'classes');
  const dexDir = path.join(buildRoot, 'dex');
  const resRoot = path.join(buildRoot, 'res');
  fs.mkdirSync(classesDir, { recursive: true });
  fs.mkdirSync(dexDir, { recursive: true });
  fs.mkdirSync(path.join(resRoot, 'drawable'), { recursive: true });

  console.log('[build-android] 3/6 Compiling Java sources (-source 8 -target 8)...');
  const javaSources = collectFiles(path.join(projectRoot, 'android', 'app', 'src', 'main', 'java'), '.java');
  if (javaSources.length === 0) fail('No Java sources found.');
  run(javac, ['-J-Xmx1024m', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-classpath', androidJar, '-d', classesDir, ...javaSources]);

  const classesJar = path.join(buildRoot, 'classes.jar');
  run(jar, ['--create', '--file', classesJar, '-C', classesDir, '.']);

  console.log('[build-android] 4/6 Converting classes to DEX bytecode...');
  run(d8, ['--lib', androidJar, '--min-api', '26', '--output', dexDir, classesJar], { shell: isWin });

  console.log('[build-android] 5/6 Compiling & linking Android resources...');
  const srcRes = path.join(projectRoot, 'android', 'app', 'src', 'main', 'res');
  if (fs.existsSync(srcRes)) copyDirRecursive(srcRes, resRoot);
  fs.copyFileSync(iconPng, path.join(resRoot, 'drawable', 'myraa_icon.png'));

  const compiledRes = path.join(buildRoot, 'resources.zip');
  run(aapt2, ['compile', '--dir', resRoot, '-o', compiledRes]);

  const unsignedApk = path.join(buildRoot, 'unsigned.apk');
  run(aapt2, [
    'link',
    '--manifest',
    path.join(projectRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    '-I',
    androidJar,
    '-A',
    assetRoot,
    '--min-sdk-version',
    '26',
    '--target-sdk-version',
    '35',
    '-o',
    unsignedApk,
    compiledRes,
  ]);

  // Inject compiled DEX files into unsigned.apk while keeping resources.arsc STORED (uncompressed)
  const dexFiles = collectFiles(dexDir, '.dex');
  if (dexFiles.length === 0) fail('d8 produced no .dex files.');
  appendEntriesToZip(
    unsignedApk,
    dexFiles.map((dexFile) => ({
      name: path.basename(dexFile),
      data: fs.readFileSync(dexFile),
    })),
  );

  console.log('[build-android] 6/6 Aligning, signing & verifying APK...');
  const alignedApk = path.join(buildRoot, 'aligned.apk');
  run(zipalign, ['-f', '-p', '4', unsignedApk, alignedApk]);

  const keystore = path.join(projectRoot, 'android', 'local-debug.keystore');
  if (!fs.existsSync(keystore)) {
    run(keytool, [
      '-genkeypair',
      '-keystore',
      keystore,
      '-storepass',
      'android',
      '-alias',
      'androiddebugkey',
      '-keypass',
      'android',
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '10000',
      '-dname',
      'CN=MYRAA Local Development,O=MYRAA,C=IN',
    ]);
  }

  const outDir = path.join(projectRoot, 'artifacts', 'android');
  fs.mkdirSync(outDir, { recursive: true });
  const finalApk = path.join(outDir, 'DARK-MYRAA.apk');
  run(
    apksigner,
    ['sign', '--ks', keystore, '--ks-key-alias', 'androiddebugkey', '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', finalApk, alignedApk],
    { shell: isWin },
  );
  run(apksigner, ['verify', '--verbose', finalApk], { shell: isWin });
  run(zipalign, ['-c', '-v', '4', finalApk], { capture: true });

  const badging = run(aapt2, ['dump', 'badging', finalApk], { capture: true });
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(finalApk)).digest('hex');
  fs.writeFileSync(path.join(outDir, 'DARK-MYRAA.apk.sha256'), `${sha256}  DARK-MYRAA.apk\n`, 'ascii');

  console.log('\n[build-android] APK READY:');
  console.log(`  Path:   ${path.relative(projectRoot, finalApk)}`);
  console.log(`  Size:   ${(fs.statSync(finalApk).size / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`  SHA256: ${sha256}`);
  console.log(`  Info:   ${badging.stdout.split(/\r?\n/).slice(0, 2).join(' | ')}`);
}

main();
