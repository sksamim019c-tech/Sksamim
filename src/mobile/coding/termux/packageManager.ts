/**
 * DARK MASK AI — Intelligent Termux Package Manager & Pre-Install Inspector
 *
 * Resolves exact official package names (e.g. Node.js -> nodejs), verifies official
 * repository availability & dependencies, checks existing installations, and explains
 * purpose + compatibility cleanly before any installation runs.
 */

import { discoverPackagesFromRegistry } from '../terminalEngine';
import { parsePackageDependencies } from '../zipService';
import type {
  HostToolchainStatus,
  StudioProject,
  TerminalDiscoveryResult,
  TerminalPackageManager,
} from '../types';

export interface PackagePreflightReport {
  requestedName: string;
  officialPkgName: string;
  manager: TerminalPackageManager;
  availableInRepo: boolean;
  repoSource: string;
  version: string;
  description: string;
  dependencies: string[];
  compatibility: string;
  alreadyInstalled: boolean;
  installedVersion: string;
  verifyCommand: string;
  installCommand: string;
  explanation: string;
}

const PKG_ALIAS_MAP: Record<string, { official: string; envKey: string; verifyCmd: string; purpose: string }> = {
  py: { official: 'python', envKey: 'python', verifyCmd: 'python3 --version', purpose: 'Python 3 runtime and standard library' },
  python: { official: 'python', envKey: 'python', verifyCmd: 'python3 --version', purpose: 'Python 3 runtime and pip toolchain' },
  python3: { official: 'python', envKey: 'python3', verifyCmd: 'python3 --version', purpose: 'Python 3 interpreter' },
  node: { official: 'nodejs', envKey: 'node', verifyCmd: 'node -v', purpose: 'Node.js JavaScript runtime and npm CLI' },
  nodejs: { official: 'nodejs', envKey: 'node', verifyCmd: 'node -v', purpose: 'Node.js LTS JavaScript runtime and npm CLI' },
  'node.js': { official: 'nodejs', envKey: 'node', verifyCmd: 'node -v', purpose: 'Node.js runtime' },
  'nodejs-lts': { official: 'nodejs-lts', envKey: 'node', verifyCmd: 'node -v', purpose: 'Node.js LTS runtime' },
  npm: { official: 'nodejs', envKey: 'npm', verifyCmd: 'npm -v', purpose: 'Node Package Manager (bundled with nodejs)' },
  git: { official: 'git', envKey: 'git', verifyCmd: 'git --version', purpose: 'Distributed Git version control CLI' },
  php: { official: 'php', envKey: 'php', verifyCmd: 'php -v', purpose: 'PHP scripting runtime and built-in dev server' },
  java: { official: 'openjdk-17', envKey: 'javac', verifyCmd: 'javac -version', purpose: 'OpenJDK 17 compiler and Java runtime' },
  jdk: { official: 'openjdk-17', envKey: 'javac', verifyCmd: 'javac -version', purpose: 'OpenJDK 17 Development Kit' },
  'openjdk-17': { official: 'openjdk-17', envKey: 'javac', verifyCmd: 'javac -version', purpose: 'OpenJDK 17 Development Kit' },
  gcc: { official: 'clang', envKey: 'gcc', verifyCmd: 'gcc --version', purpose: 'C/C++ compiler toolchain (Clang/LLVM in Termux)' },
  'g++': { official: 'clang', envKey: 'gcc', verifyCmd: 'g++ --version', purpose: 'C++ compiler toolchain' },
  clang: { official: 'clang', envKey: 'gcc', verifyCmd: 'clang --version', purpose: 'LLVM Clang C/C++ compiler' },
  sqlite: { official: 'sqlite', envKey: 'sqlite3', verifyCmd: 'sqlite3 --version', purpose: 'SQLite embedded SQL database CLI' },
  sqlite3: { official: 'sqlite', envKey: 'sqlite3', verifyCmd: 'sqlite3 --version', purpose: 'SQLite embedded SQL database CLI' },
  curl: { official: 'curl', envKey: 'curl', verifyCmd: 'curl --version', purpose: 'Command-line HTTP/HTTPS transfer utility' },
  wget: { official: 'wget', envKey: 'wget', verifyCmd: 'wget --version', purpose: 'Non-interactive HTTP/HTTPS file retriever' },
  zip: { official: 'zip', envKey: 'zip', verifyCmd: 'zip -v', purpose: 'Info-ZIP compression archiver' },
  unzip: { official: 'unzip', envKey: 'unzip', verifyCmd: 'unzip -v', purpose: 'ZIP archive extractor' },
  tar: { official: 'tar', envKey: 'tar', verifyCmd: 'tar --version', purpose: 'GNU tar archive utility' },
  bash: { official: 'bash', envKey: 'bash', verifyCmd: 'bash --version', purpose: 'GNU Bourne-Again SHell' },
  ssh: { official: 'openssh', envKey: 'ssh', verifyCmd: 'ssh -V', purpose: 'OpenSSH client, ssh-keygen, and sshd daemon' },
  openssh: { official: 'openssh', envKey: 'ssh', verifyCmd: 'ssh -V', purpose: 'OpenSSH client and server suite' },
  nano: { official: 'nano', envKey: 'nano', verifyCmd: 'nano --version', purpose: 'Friendly interactive terminal text editor' },
  'termux-api': { official: 'termux-api', envKey: 'termux-api', verifyCmd: 'termux-battery-status', purpose: 'CLI access to Android battery, clipboard, toast, notification & Wi-Fi' },
};

export function resolveOfficialPackageName(rawName: string, manager: TerminalPackageManager): {
  officialName: string;
  envKey: string;
  verifyCmd: string;
  defaultPurpose: string;
} {
  const clean = rawName.trim().toLowerCase().replace(/^@?/, '');
  if (manager === 'pkg' && PKG_ALIAS_MAP[clean]) {
    const hit = PKG_ALIAS_MAP[clean];
    return {
      officialName: hit.official,
      envKey: hit.envKey,
      verifyCmd: hit.verifyCmd,
      defaultPurpose: hit.purpose,
    };
  }
  return {
    officialName: rawName.trim(),
    envKey: clean,
    verifyCmd: manager === 'pip' ? `python3 -m pip show ${clean}` : manager === 'npm' ? `npm ls ${clean}` : `${clean} --version`,
    defaultPurpose: `${rawName.trim()} (${manager} package)`,
  };
}

export async function inspectPackageBeforeInstall(
  requestedName: string,
  manager: TerminalPackageManager,
  hostEnv: HostToolchainStatus | null,
  project?: StudioProject,
): Promise<PackagePreflightReport> {
  const { officialName, envKey, verifyCmd, defaultPurpose } = resolveOfficialPackageName(requestedName, manager);

  // Check if already installed in host environment or workspace manifest
  let alreadyInstalled = false;
  let installedVersion = '';
  if (manager === 'pkg' && hostEnv?.tools?.[envKey]?.available) {
    alreadyInstalled = true;
    installedVersion = hostEnv.tools[envKey].version;
  } else if (manager === 'npm' && project) {
    const deps = parsePackageDependencies(project);
    if (deps[officialName]) {
      alreadyInstalled = true;
      installedVersion = deps[officialName];
    }
  } else if (manager === 'pip' && project) {
    const reqContent = project.nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt')?.content || '';
    const line = reqContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.toLowerCase().startsWith(officialName.toLowerCase()));
    if (line) {
      alreadyInstalled = true;
      installedVersion = line;
    }
  }

  let discovery: TerminalDiscoveryResult | null = null;
  if (manager === 'npm' || manager === 'pip' || manager === 'pkg') {
    discovery = await discoverPackagesFromRegistry(manager, officialName, officialName);
  }
  const item = discovery?.items?.[0];

  const availableInRepo = Boolean(item || (manager === 'pkg' && PKG_ALIAS_MAP[requestedName.trim().toLowerCase()]));
  const version = item?.version || 'latest';
  const description = item?.description || defaultPurpose;
  const dependencies = item?.dependencies || [];
  const compatibility =
    item?.runtimeCompatibility ||
    (manager === 'pkg' ? 'Android Termux aarch64/arm compatible' : 'Cross-platform package');
  const repoSource = discovery?.trustedSource || (manager === 'pkg' ? 'Termux Official Catalog' : manager);
  const installCommand =
    item?.installCommand ||
    (manager === 'pkg' ? `pkg install -y ${officialName}` : `${manager} install ${officialName}`);

  const explanation = alreadyInstalled
    ? `"${officialName}" is already installed (${installedVersion}). You can verify with "${verifyCmd}".`
    : `${officialName} (${version}): ${description}. ${
        dependencies.length ? `Dependencies: ${dependencies.slice(0, 5).join(', ')}. ` : ''
      }Compatibility: ${compatibility}.`;

  return {
    requestedName,
    officialPkgName: officialName,
    manager,
    availableInRepo,
    repoSource,
    version,
    description,
    dependencies,
    compatibility,
    alreadyInstalled,
    installedVersion,
    verifyCommand: verifyCmd,
    installCommand,
    explanation,
  };
}
