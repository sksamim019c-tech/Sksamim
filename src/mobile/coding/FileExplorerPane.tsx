import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Info,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { analyzeCodeDiagnostics, inspectFileMetadata } from './diagnostics';
import type { ProjectTemplateId, StudioNode, StudioProject } from './types';

interface FileExplorerPaneProps {
  projects: StudioProject[];
  recentProjectIds: string[];
  activeProject: StudioProject;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (name: string, template: ProjectTemplateId) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onOpenFile: (path: string) => void;
  onCreateNode: (path: string, kind: 'file' | 'folder') => void;
  onRenameNode: (oldPath: string, newPath: string) => void;
  onCopyNode?: (srcPath: string, dstPath: string) => void;
  onDeleteNode: (path: string) => void;
  onImportZip: (file: File) => void;
  onImportFiles: (files: FileList) => void;
  onExportZip: () => void;
  onDownloadNode?: (node: StudioNode) => void;
}

export const FileExplorerPane: React.FC<FileExplorerPaneProps> = ({
  projects,
  recentProjectIds,
  activeProject,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onOpenFile,
  onCreateNode,
  onRenameNode,
  onCopyNode,
  onDeleteNode,
  onImportZip,
  onImportFiles,
  onExportZip,
  onDownloadNode,
}) => {
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [creatingKind, setCreatingKind] = useState<'file' | 'folder' | null>(null);
  const [newPathInput, setNewPathInput] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [copyingPath, setCopyingPath] = useState<string | null>(null);
  const [copyValue, setCopyValue] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [infoNodePath, setInfoNodePath] = useState<string | null>(null);

  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjTemplate, setNewProjTemplate] = useState<ProjectTemplateId>('web-app');
  const [renamingProject, setRenamingProject] = useState(false);
  const [projectRenameValue, setProjectRenameValue] = useState('');
  const [confirmDeleteProj, setConfirmDeleteProj] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const visibleNodes = useMemo(() => {
    return activeProject.nodes.filter((node) => {
      const segments = node.path.split('/');
      for (let i = 1; i < segments.length; i++) {
        const parent = segments.slice(0, i).join('/');
        if (collapsedFolders.has(parent)) return false;
      }
      return true;
    });
  }, [activeProject.nodes, collapsedFolders]);

  const recentProjects = useMemo(() => {
    const map = new Map(projects.map((p) => [p.id, p]));
    return recentProjectIds.map((id) => map.get(id)).filter((p): p is StudioProject => Boolean(p));
  }, [projects, recentProjectIds]);

  const infoNode = useMemo(
    () => activeProject.nodes.find((n) => n.path === infoNodePath) || null,
    [activeProject.nodes, infoNodePath],
  );

  const infoStats = useMemo(() => {
    if (!infoNode) return null;
    if (infoNode.kind === 'folder') {
      const prefix = `${infoNode.path}/`;
      const children = activeProject.nodes.filter((n) => n.path.startsWith(prefix));
      return {
        bytes: 0,
        lines: 0,
        words: 0,
        encoding: 'Directory',
        lineEnding: 'None',
        errors: 0,
        warnings: 0,
        childCount: children.length,
      };
    }
    const text = infoNode.content || '';
    const meta = inspectFileMetadata(text);
    const diags = analyzeCodeDiagnostics(text, infoNode.language || 'text');
    return {
      bytes: meta.byteCount,
      lines: meta.lineCount,
      words: meta.wordCount,
      encoding: meta.encoding,
      lineEnding: meta.lineEnding,
      errors: diags.filter((d) => d.severity === 'error').length,
      warnings: diags.filter((d) => d.severity === 'warning').length,
      childCount: 0,
    };
  }, [infoNode, activeProject.nodes]);

  const toggleFolder = (path: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingKind || !newPathInput.trim()) return;
    try {
      setErrorMsg(null);
      onCreateNode(newPathInput.trim(), creatingKind);
      setCreatingKind(null);
      setNewPathInput('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not create path.');
    }
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingPath || !renameValue.trim()) return;
    try {
      setErrorMsg(null);
      onRenameNode(renamingPath, renameValue.trim());
      setRenamingPath(null);
      setRenameValue('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not rename or move.');
    }
  };

  const handleCopySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!copyingPath || !copyValue.trim() || !onCopyNode) return;
    try {
      setErrorMsg(null);
      onCopyNode(copyingPath, copyValue.trim());
      setCopyingPath(null);
      setCopyValue('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not copy path.');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100 font-sans select-none">
      {/* Project Switcher */}
      <div className="border-b border-slate-200 dark:border-white/10 p-3 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            Workspace project
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowNewProject((v) => !v)}
              title="New Project"
              className="cyber-3d-btn cyber-3d-cyan-active inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/12 px-2 py-1 text-[10px] font-mono font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
            >
              <Plus size={12} />
              <span>New</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Active workspace project"
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0d1424] px-2.5 py-1.5 text-xs font-medium outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.nodes.filter((n) => n.kind === 'file').length} files)
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setProjectRenameValue(activeProject.name);
              setRenamingProject((v) => !v);
            }}
            title="Rename Project"
            aria-label="Rename Project"
            className="cyber-3d-btn rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 p-1.5 text-slate-600 dark:text-slate-300 hover:border-cyan-500/40 cursor-pointer"
          >
            <Pencil size={13} />
          </button>
          {projects.length > 1 && (
            <button
              type="button"
              onClick={() => setConfirmDeleteProj(true)}
              title="Delete Project"
              aria-label="Delete Project"
              className="cyber-3d-btn rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 p-1.5 text-rose-600 dark:text-rose-400 hover:border-rose-500/40 cursor-pointer"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>

        {renamingProject && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (projectRenameValue.trim()) {
                onRenameProject(activeProject.id, projectRenameValue.trim());
                setRenamingProject(false);
              }
            }}
            className="cyber-panel-enter flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-white dark:bg-[#0d1424] p-1.5"
          >
            <input
              autoFocus
              value={projectRenameValue}
              onChange={(e) => setProjectRenameValue(e.target.value)}
              placeholder="Project name..."
              className="min-w-0 flex-1 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/30 px-2 py-1 text-xs outline-none"
            />
            <button
              type="submit"
              className="cyber-3d-btn cyber-3d-cyan-active rounded border border-cyan-500/45 bg-cyan-500/20 px-2 py-1 text-[10px] font-semibold text-cyan-700 dark:text-cyan-200 cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setRenamingProject(false)}
              className="cyber-3d-btn rounded px-1.5 py-1 text-[10px] text-slate-500 cursor-pointer"
            >
              Cancel
            </button>
          </form>
        )}

        {showNewProject && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onCreateProject(newProjName.trim() || 'Untitled Project', newProjTemplate);
              setNewProjName('');
              setShowNewProject(false);
            }}
            className="cyber-panel-enter rounded-lg border border-cyan-500/35 bg-white dark:bg-[#0d1424] p-2.5 space-y-2"
          >
            <input
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="Project name..."
              className="w-full rounded-md border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/30 px-2.5 py-1.5 text-xs outline-none"
            />
            <select
              value={newProjTemplate}
              onChange={(e) => setNewProjTemplate(e.target.value as ProjectTemplateId)}
              aria-label="Project template"
              className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/30 px-2.5 py-1.5 text-xs outline-none"
            >
              <option value="web-app">HTML / CSS / JS Web App</option>
              <option value="landing-page">Modern Landing Page</option>
              <option value="portfolio-site">Personal Website (Portfolio)</option>
              <option value="admin-dashboard">Operations Admin Dashboard</option>
              <option value="pwa-app">Installable PWA App</option>
              <option value="game-app">Interactive HTML5 Game</option>
              <option value="api-app">REST API Explorer App</option>
              <option value="management-system">Inventory &amp; Ops Management</option>
              <option value="login-system">Secure Auth &amp; Login System</option>
              <option value="kotlin-android">Kotlin Android Module</option>
              <option value="python-cli">Python Script</option>
              <option value="java-cli">Java Console App</option>
              <option value="c-app">C Program</option>
              <option value="cpp-app">C++ Program</option>
            </select>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowNewProject(false)}
                className="cyber-3d-btn rounded px-2.5 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cyber-3d-btn cyber-3d-cyan-active rounded bg-cyan-500/20 border border-cyan-500/50 px-2.5 py-1 text-[11px] font-semibold text-cyan-800 dark:text-cyan-200 cursor-pointer"
              >
                Create
              </button>
            </div>
          </form>
        )}

        {confirmDeleteProj && (
          <div className="cyber-panel-enter rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs space-y-2">
            <p className="text-rose-700 dark:text-rose-200">
              Delete project &ldquo;{activeProject.name}&rdquo;?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteProj(false)}
                className="cyber-3d-btn rounded px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteProj(false);
                  onDeleteProject(activeProject.id);
                }}
                className="cyber-3d-btn cyber-3d-rose-active rounded bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </div>

      {/* File Operations Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 px-3 py-1.5 shrink-0">
        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Files
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setCreatingKind('file');
              setNewPathInput('');
            }}
            title="New File (supports .xml, .txt, .kt, .html, .js, .py...)"
            aria-label="New File"
            className="cyber-3d-btn rounded p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
          >
            <FilePlus2 size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingKind('folder');
              setNewPathInput('');
            }}
            title="New Folder"
            aria-label="New Folder"
            className="cyber-3d-btn rounded p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            onClick={() => filesInputRef.current?.click()}
            title="Upload Files"
            aria-label="Import Files"
            className="cyber-3d-btn rounded p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
          >
            <Upload size={14} />
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            title="Upload Folder"
            aria-label="Import Folder"
            className="cyber-3d-btn rounded p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 cursor-pointer"
          >
            <FolderUp size={14} />
          </button>
          <button
            type="button"
            onClick={() => zipInputRef.current?.click()}
            title="Import & Extract ZIP Archive"
            className="cyber-3d-btn rounded px-1.5 py-1 text-[10px] font-mono border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-cyan-500/40 cursor-pointer"
          >
            +ZIP
          </button>
          <button
            type="button"
            onClick={onExportZip}
            title="Export Project ZIP (SAF)"
            aria-label="Export Project ZIP"
            className="cyber-3d-btn cyber-3d-cyan-active rounded p-1.5 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15 cursor-pointer"
          >
            <Download size={14} />
          </button>
        </div>
      </div>

      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportZip(f);
          e.target.value = '';
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept="image/*,.xml,.txt,.html,.htm,.css,.js,.mjs,.jsx,.ts,.tsx,.java,.kt,.kts,.py,.sql,.json,.md,.zip"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onImportFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onImportFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {errorMsg && (
        <div className="mx-2 mt-2 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {creatingKind && (
        <form onSubmit={handleCreateSubmit} className="mx-2 mt-2 flex items-center gap-1">
          <input
            autoFocus
            value={newPathInput}
            onChange={(e) => setNewPathInput(e.target.value)}
            placeholder={creatingKind === 'folder' ? 'src/utils' : 'src/helper.js or config.xml'}
            className="min-w-0 flex-1 rounded-md border border-cyan-500/50 bg-white dark:bg-[#0d1424] px-2 py-1 text-xs font-mono outline-none"
          />
          <button
            type="submit"
            className="cyber-3d-btn cyber-3d-cyan-active rounded bg-cyan-500/20 px-2 py-1 text-[11px] font-mono text-cyan-700 dark:text-cyan-200 cursor-pointer"
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => setCreatingKind(null)}
            className="cyber-3d-btn rounded px-1.5 py-1 text-[11px] text-slate-500 cursor-pointer"
          >
            Esc
          </button>
        </form>
      )}

      {/* Tree Listing */}
      <div className="flex-1 min-h-0 overflow-y-auto px-1.5 py-1.5 space-y-0.5">
        {visibleNodes.map((node: StudioNode) => {
          const depth = node.path.split('/').length - 1;
          const isFolder = node.kind === 'folder';
          const isCollapsed = collapsedFolders.has(node.path);
          const isSelected = activeProject.activePath === node.path;

          if (renamingPath === node.path) {
            return (
              <form
                key={node.id}
                onSubmit={handleRenameSubmit}
                style={{ paddingLeft: `${8 + depth * 12}px` }}
                className="flex items-center gap-1 py-1 pr-1"
              >
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  className="min-w-0 flex-1 rounded border border-cyan-500/50 bg-white dark:bg-[#0d1424] px-1.5 py-0.5 text-xs font-mono outline-none"
                />
                <button type="submit" className="cyber-3d-btn text-[10px] font-mono text-cyan-500 cursor-pointer px-1.5 py-0.5">
                  OK
                </button>
              </form>
            );
          }

          if (copyingPath === node.path) {
            return (
              <form
                key={`${node.id}-copy`}
                onSubmit={handleCopySubmit}
                style={{ paddingLeft: `${8 + depth * 12}px` }}
                className="flex items-center gap-1 py-1 pr-1"
              >
                <input
                  autoFocus
                  value={copyValue}
                  onChange={(e) => setCopyValue(e.target.value)}
                  placeholder="Copy to path (e.g. backup/app.js)"
                  className="min-w-0 flex-1 rounded border border-cyan-500/50 bg-white dark:bg-[#0d1424] px-1.5 py-0.5 text-xs font-mono outline-none"
                />
                <button type="submit" className="cyber-3d-btn text-[10px] font-mono text-cyan-500 cursor-pointer px-1.5 py-0.5">
                  Copy
                </button>
                <button type="button" onClick={() => setCopyingPath(null)} className="text-[10px] text-slate-400 cursor-pointer px-1">
                  Esc
                </button>
              </form>
            );
          }

          return (
            <div key={node.id}>
              <div
                style={{ paddingLeft: `${8 + depth * 12}px` }}
                className={`group flex items-center justify-between gap-1 rounded-lg py-1 pr-1.5 text-xs font-mono transition ${
                  isSelected
                    ? 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/5'
                }`}
              >
                <button
                  type="button"
                  onClick={() => (isFolder ? toggleFolder(node.path) : onOpenFile(node.path))}
                  className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left cursor-pointer"
                >
                  {isFolder ? (
                    <>
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      {isCollapsed ? (
                        <Folder size={13} className="text-amber-500 shrink-0" />
                      ) : (
                        <FolderOpen size={13} className="text-amber-500 shrink-0" />
                      )}
                    </>
                  ) : (
                    <FileCode2 size={13} className="text-cyan-600 dark:text-cyan-400 shrink-0 ml-3.5" />
                  )}
                  <span className="truncate">{node.name}</span>
                </button>

                <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition">
                  <button
                    type="button"
                    onClick={() => setInfoNodePath((curr) => (curr === node.path ? null : node.path))}
                    title="File Info"
                    aria-label={`Info for ${node.name}`}
                    className="rounded p-1 text-slate-500 hover:text-cyan-500 cursor-pointer"
                  >
                    <Info size={11} />
                  </button>
                  {onCopyNode && (
                    <button
                      type="button"
                      onClick={() => {
                        setCopyingPath(node.path);
                        setCopyValue(`${node.path}.copy`);
                      }}
                      title="Copy"
                      aria-label={`Copy ${node.name}`}
                      className="rounded p-1 text-slate-500 hover:text-cyan-500 cursor-pointer"
                    >
                      <Copy size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingPath(node.path);
                      setRenameValue(node.path);
                    }}
                    title="Rename or Move"
                    aria-label={`Rename or Move ${node.name}`}
                    className="rounded p-1 text-slate-500 hover:text-cyan-500 cursor-pointer"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePath(node.path)}
                    title="Delete"
                    aria-label={`Delete ${node.name}`}
                    className="rounded p-1 text-slate-500 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>

              {confirmDeletePath === node.path && (
                <div className="mx-2 my-1 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px]">
                  <span className="truncate text-rose-700 dark:text-rose-200">
                    Delete &ldquo;{node.name}&rdquo;? This cannot be undone easily.
                  </span>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePath(null)}
                      className="rounded px-1.5 py-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeletePath(null);
                        onDeleteNode(node.path);
                      }}
                      className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* File / Folder Info Inspector Drawer */}
      {infoNode && infoStats && (
        <div className="cyber-panel-enter border-t border-cyan-500/30 bg-white dark:bg-[#0a1222] p-2.5 text-[11px] font-mono space-y-1.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-cyan-700 dark:text-cyan-300 truncate flex items-center gap-1">
              <Info size={12} />
              <span>File Info · {infoNode.name}</span>
            </span>
            <button
              type="button"
              onClick={() => setInfoNodePath(null)}
              aria-label="Close File Info"
              className="rounded p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X size={12} />
            </button>
          </div>
          <div className="space-y-0.5 text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
            <div className="truncate">Path: /{infoNode.path}</div>
            {infoNode.kind === 'folder' ? (
              <div>Contains: {infoStats.childCount} item(s)</div>
            ) : (
              <>
                <div>
                  Lang: {(infoNode.language || 'text').toUpperCase()} · {infoStats.lines} lines · {infoStats.words} words · {infoStats.bytes} B ({(infoStats.bytes / 1024).toFixed(2)} KB)
                </div>
                <div>
                  Encoding: {infoStats.encoding} · Line endings: {infoStats.lineEnding}
                </div>
                <div>
                  Diagnostics: {infoStats.errors} error(s) · {infoStats.warnings} warning(s)
                </div>
              </>
            )}
            <div>Modified: {new Date(infoNode.updatedAt).toLocaleString()}</div>
          </div>
          {infoNode.kind === 'file' && (
            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => onOpenFile(infoNode.path)}
                className="cyber-3d-btn cyber-3d-cyan-active rounded border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-800 dark:text-cyan-200 cursor-pointer"
              >
                Open
              </button>
              {onDownloadNode && (
                <button
                  type="button"
                  onClick={() => onDownloadNode(infoNode)}
                  className="cyber-3d-btn inline-flex items-center gap-1 rounded border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/5 px-2 py-0.5 text-[10px] cursor-pointer"
                >
                  <Download size={10} />
                  <span>Download</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Recent Projects History */}
      {recentProjects.length > 1 && (
        <div className="border-t border-slate-200 dark:border-white/10 p-2.5 shrink-0">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
            Recent projects
          </div>
          <div className="flex flex-wrap gap-1">
            {recentProjects.slice(0, 4).map((rp) => (
              <button
                key={rp.id}
                type="button"
                onClick={() => onSelectProject(rp.id)}
                className={`cyber-3d-btn rounded-md border px-2 py-0.5 text-[10px] font-mono truncate max-w-[140px] cursor-pointer ${
                  rp.id === activeProject.id
                    ? 'cyber-3d-cyan-active border-cyan-500/45 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400'
                }`}
              >
                {rp.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
