/**
 * DARK MASK AI Coding Studio Undo / Backup Stack
 *
 * Reversible workspace snapshots inspired by MARK LVIII (core/undo.py &
 * .jarvis_backup) by FatihMakes (https://github.com/FatihMakes/Mark-LVIII).
 */

import { makeNodeId } from './storage';
import type { StudioNode, StudioProject } from './types';

export interface ProjectUndoSnapshot {
  id: string;
  projectId: string;
  label: string;
  createdAt: number;
  previousNodes: StudioNode[];
  previousOpenPaths: string[];
  previousActivePath: string | null;
}

const MAX_UNDO_DEPTH_PER_PROJECT = 12;
const undoStacksByProject = new Map<string, ProjectUndoSnapshot[]>();

function cloneNodes(nodes: StudioNode[]): StudioNode[] {
  return nodes.map((n) => ({ ...n }));
}

export function pushUndoSnapshot(project: StudioProject, label: string): void {
  if (!project?.id) return;
  const stack = undoStacksByProject.get(project.id) || [];
  stack.push({
    id: `undo_${makeNodeId()}`,
    projectId: project.id,
    label: String(label || 'Workspace change').slice(0, 120),
    createdAt: Date.now(),
    previousNodes: cloneNodes(project.nodes),
    previousOpenPaths: [...project.openPaths],
    previousActivePath: project.activePath,
  });
  while (stack.length > MAX_UNDO_DEPTH_PER_PROJECT) {
    stack.shift();
  }
  undoStacksByProject.set(project.id, stack);
}

export function canUndoProject(projectId: string): boolean {
  const stack = undoStacksByProject.get(projectId);
  return Boolean(stack && stack.length > 0);
}

export function peekUndoLabel(projectId: string): string {
  const stack = undoStacksByProject.get(projectId);
  if (!stack || stack.length === 0) return '';
  return stack[stack.length - 1].label;
}

export function listUndoHistory(projectId: string): Array<{ id: string; label: string; at: number }> {
  const stack = undoStacksByProject.get(projectId) || [];
  return [...stack]
    .reverse()
    .map((entry) => ({ id: entry.id, label: entry.label, at: entry.createdAt }));
}

export function undoLastSnapshot(
  currentProject: StudioProject,
): { restored: StudioProject; label: string; detail: string } | null {
  const stack = undoStacksByProject.get(currentProject.id);
  if (!stack || stack.length === 0) return null;
  const entry = stack.pop()!;
  undoStacksByProject.set(currentProject.id, stack);

  const prevPaths = new Set(entry.previousNodes.filter((n) => n.kind === 'file').map((n) => n.path));
  const curPaths = new Set(currentProject.nodes.filter((n) => n.kind === 'file').map((n) => n.path));

  let removedCount = 0;
  for (const p of curPaths) {
    if (!prevPaths.has(p)) removedCount += 1;
  }
  let restoredCount = 0;
  for (const p of prevPaths) {
    const oldNode = entry.previousNodes.find((n) => n.path === p);
    const curNode = currentProject.nodes.find((n) => n.path === p);
    if (!curNode || curNode.content !== oldNode?.content) {
      restoredCount += 1;
    }
  }

  const restored: StudioProject = {
    ...currentProject,
    nodes: cloneNodes(entry.previousNodes),
    openPaths: [...entry.previousOpenPaths],
    activePath: entry.previousActivePath,
    updatedAt: Date.now(),
  };

  const parts: string[] = [];
  if (restoredCount > 0) parts.push(`restored ${restoredCount} file(s)`);
  if (removedCount > 0) parts.push(`removed ${removedCount} added file(s)`);
  const detail = parts.length ? parts.join(' and ') : 'restored workspace state';

  return {
    restored,
    label: entry.label,
    detail,
  };
}

export function clearProjectUndo(projectId?: string): void {
  if (projectId) {
    undoStacksByProject.delete(projectId);
  } else {
    undoStacksByProject.clear();
  }
}
