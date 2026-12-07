/**
 * DARK MASK AI — Termux Multi-Session & Tab-Completion Manager
 *
 * Manages persistent Termux sessions, shell prompt formatting, command history navigation,
 * and genuine Linux/workspace path Tab-completion.
 */

import { makeNodeId } from '../storage';
import type { StudioProject, TermuxSession } from '../types';

export const TERMUX_COMMANDS_CATALOG = [
  'pkg',
  'apt',
  'apt-get',
  'ls',
  'cd',
  'pwd',
  'mkdir',
  'touch',
  'cat',
  'nano',
  'cp',
  'mv',
  'rm',
  'find',
  'grep',
  'chmod',
  'python',
  'python3',
  'pip',
  'pip3',
  'git',
  'node',
  'npm',
  'php',
  'ssh',
  'curl',
  'wget',
  'bash',
  'sh',
  'zip',
  'unzip',
  'tar',
  'which',
  'whoami',
  'uname',
  'jobs',
  'kill',
  'env',
  'export',
  'undo',
  'clear',
  'help',
  'termux-battery-status',
  'termux-device-info',
  'termux-wifi-connectioninfo',
  'termux-clipboard-get',
  'termux-toast',
  'termux-notification',
];

export function createTermuxSession(
  index: number,
  initialCwd = '',
  commandHistory: string[] = [],
  aiMode: 'natural' | 'shell' = 'natural',
): TermuxSession {
  return {
    id: `termux_${makeNodeId()}`,
    title: `bash ${index}`,
    cwd: initialCwd,
    entries: [],
    commandHistory: [...commandHistory],
    running: false,
    planning: false,
    pendingPlan: null,
    aiMode,
    createdAt: Date.now(),
  };
}

export function formatTermuxPromptPath(projectSlug: string, cwd: string): string {
  const cleanCwd = cwd.replace(/^\/+|\/+$/g, '');
  return cleanCwd ? `~/${projectSlug}/${cleanCwd}` : `~/${projectSlug}`;
}

export function autocompleteTerminalInput(
  rawInput: string,
  project: StudioProject,
  cwd: string,
): { completed: string; suggestions: string[] } {
  const value = rawInput;
  if (!value.trim()) {
    return { completed: value, suggestions: ['ls', 'pwd', 'pkg search ', 'python3 --version', 'git status'] };
  }

  const parts = value.split(/\s+/);
  const endsWithSpace = /\s$/.test(value);

  // Completing first token (command word)
  if (parts.length === 1 && !endsWithSpace) {
    const prefix = parts[0].toLowerCase();
    const matches = TERMUX_COMMANDS_CATALOG.filter((cmd) => cmd.startsWith(prefix));
    if (matches.length === 1) {
      return { completed: `${matches[0]} `, suggestions: [] };
    }
    return { completed: value, suggestions: matches.slice(0, 8) };
  }

  // Completing path argument inside current workspace directory
  const argPrefix = endsWithSpace ? '' : parts[parts.length - 1];
  const basePrefix = cwd ? `${cwd}/` : '';
  const candidates = project.nodes
    .filter((n) => !n.path.startsWith('dist/'))
    .map((n) => (basePrefix && n.path.startsWith(basePrefix) ? n.path.slice(basePrefix.length) : n.path))
    .filter((rel) => rel && rel.startsWith(argPrefix));

  const unique = Array.from(new Set(candidates)).sort();
  if (unique.length === 1) {
    const beforeLast = endsWithSpace ? value : value.slice(0, value.length - argPrefix.length);
    return { completed: `${beforeLast}${unique[0]}`, suggestions: [] };
  }
  return { completed: value, suggestions: unique.slice(0, 8) };
}
