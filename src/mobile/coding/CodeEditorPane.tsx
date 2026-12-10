import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Annotation, EditorState, Compartment, type Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  undo,
  redo,
} from '@codemirror/commands';
import {
  defaultHighlightStyle,
  syntaxHighlighting,
  indentOnInput,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentUnit,
  HighlightStyle,
  StreamLanguage,
} from '@codemirror/language';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { searchKeymap, openSearchPanel, highlightSelectionMatches } from '@codemirror/search';
import { linter, lintGutter, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { oneDark } from '@codemirror/theme-one-dark';
import { tags } from '@lezer/highlight';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  Maximize2,
  Minimize2,
  Redo2,
  Save,
  Search,
  Sparkles,
  Undo2,
  Wand2,
  WrapText,
  X,
} from 'lucide-react';
import { analyzeCodeDiagnostics } from './diagnostics';
import { formatCodeForLanguage } from './formatter';
import {
  EDITOR_THEMES,
  SUPPORTED_LANGUAGES,
  type CodeDiagnostic,
  type EditorThemeId,
  type LanguageId,
  type StudioNode,
  type StudioSettings,
} from './types';

const sqlKeywords = new Set([
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'CREATE', 'TABLE', 'IF', 'NOT', 'EXISTS', 'PRIMARY', 'KEY', 'AUTOINCREMENT',
  'INTEGER', 'TEXT', 'VARCHAR', 'BOOLEAN', 'DATETIME', 'TIMESTAMP', 'DEFAULT',
  'NULL', 'UNIQUE', 'CHECK', 'IN', 'AND', 'OR', 'ORDER', 'BY', 'GROUP', 'LIMIT',
  'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'AS', 'ALTER', 'DROP', 'INDEX',
  'CURRENT_TIMESTAMP', 'REFERENCES', 'FOREIGN',
]);

const sqlLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('--')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match(/'(?:\\.|[^'])*'/)) return 'string';
    if (stream.match(/"(?:\\.|[^"])*"/)) return 'string';
    if (stream.match(/^\d+(?:\.\d+)?/)) return 'number';
    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/)) {
      return sqlKeywords.has(stream.current().toUpperCase()) ? 'keyword' : 'variableName';
    }
    stream.next();
    return null;
  },
});

const kotlinKeywords = new Set([
  'package', 'import', 'fun', 'val', 'var', 'class', 'object', 'interface',
  'data', 'sealed', 'enum', 'annotation', 'companion', 'suspend', 'inline',
  'when', 'if', 'else', 'for', 'while', 'do', 'return', 'break', 'continue',
  'try', 'catch', 'finally', 'throw', 'override', 'open', 'abstract', 'final',
  'private', 'protected', 'public', 'internal', 'null', 'true', 'false',
  'this', 'super', 'is', 'in', 'as', 'by', 'typealias', 'init', 'constructor',
]);

const kotlinLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match(/^@[a-zA-Z_][a-zA-Z0-9_]*/)) return 'meta';
    if (stream.match(/"(?:\\.|[^"])*"/)) return 'string';
    if (stream.match(/'(?:\\.|[^'])*'/)) return 'string';
    if (stream.match(/^\d+(?:\.\d+)?[fFLu]?/)) return 'number';
    if (stream.match(/^[A-Z][a-zA-Z0-9_]*/)) return 'typeName';
    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/)) {
      return kotlinKeywords.has(stream.current()) ? 'keyword' : 'variableName';
    }
    stream.next();
    return null;
  },
});

function languageExtension(lang: LanguageId): Extension {
  switch (lang) {
    case 'html':
    case 'xml':
      return html({ autoCloseTags: true, matchClosingTags: true });
    case 'css':
      return css();
    case 'javascript':
      return javascript({ jsx: true, typescript: true });
    case 'kotlin':
      return kotlinLanguage;
    case 'python':
      return python();
    case 'java':
      return java();
    case 'c':
    case 'cpp':
      return cpp();
    case 'sql':
      return sqlLanguage;
    default:
      return [];
  }
}

const midnightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#38bdf8', fontWeight: '600' },
  { tag: tags.string, color: '#34d399' },
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.number, color: '#f59e0b' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: '#a78bfa' },
  { tag: [tags.tagName, tags.typeName], color: '#22d3ee' },
  { tag: tags.attributeName, color: '#fb7185' },
]);

function themeExtension(themeId: EditorThemeId, fontSize: number): Extension {
  const baseSizing = EditorView.theme({
    '&': {
      height: '100%',
      fontSize: `${fontSize}px`,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    },
    '.cm-scroller': {
      overflow: 'auto',
      lineHeight: '1.6',
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    },
    '.cm-content': {
      padding: '10px 0',
    },
    '.cm-gutters': {
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: `${Math.max(11, fontSize - 1)}px`,
      userSelect: 'none',
    },
  });

  if (themeId === 'crisp-daylight') {
    return [
      baseSizing,
      EditorView.theme(
        {
          '&': { backgroundColor: '#ffffff', color: '#0f172a' },
          '.cm-gutters': { backgroundColor: '#f8fafc', color: '#64748b', borderRight: '1px solid #e2e8f0' },
          '.cm-activeLine': { backgroundColor: 'rgba(14, 165, 233, 0.08)' },
          '.cm-activeLineGutter': { backgroundColor: '#e0f2fe', color: '#0369a1' },
        },
        { dark: false },
      ),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    ];
  }

  if (themeId === 'one-dark') {
    return [baseSizing, oneDark];
  }

  if (themeId === 'midnight-neon') {
    return [
      baseSizing,
      EditorView.theme(
        {
          '&': { backgroundColor: '#050814', color: '#e2e8f0' },
          '.cm-gutters': { backgroundColor: '#070c1c', color: '#475569', borderRight: '1px solid rgba(34,211,238,0.12)' },
          '.cm-activeLine': { backgroundColor: 'rgba(34, 211, 238, 0.08)' },
          '.cm-activeLineGutter': { backgroundColor: 'rgba(34, 211, 238, 0.14)', color: '#22d3ee' },
          '.cm-cursor': { borderLeftColor: '#22d3ee' },
        },
        { dark: true },
      ),
      syntaxHighlighting(midnightHighlight, { fallback: true }),
    ];
  }

  // Default Obsidian Pro
  return [
    baseSizing,
    oneDark,
    EditorView.theme(
      {
        '&': { backgroundColor: '#0a0f1a', color: '#e2e8f0' },
        '.cm-gutters': { backgroundColor: '#0a0f1a', color: '#475569', borderRight: '1px solid rgba(255,255,255,0.06)' },
        '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.04)' },
        '.cm-activeLineGutter': { backgroundColor: 'rgba(255, 255, 255, 0.08)', color: '#38bdf8' },
      },
      { dark: true },
    ),
  ];
}

const programmaticAnnotation = Annotation.define<boolean>();

export interface StreamingEditorFile {
  path: string;
  language: LanguageId;
  content: string;
  lineCount: number;
}

interface CodeEditorPaneProps {
  openTabs: StudioNode[];
  activeFile: StudioNode | null;
  settings: StudioSettings;
  isMaximized?: boolean;
  streamingFile?: StreamingEditorFile | null;
  streamingCompletedPaths?: string[];
  onToggleMaximize?: () => void;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, nextContent: string) => void;
  onChangeLanguage: (path: string, lang: LanguageId) => void;
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  onSelectionChange: (selectedText: string) => void;
  onDownloadFile: (node: StudioNode) => void;
  onSaveProject?: () => void;
  onAskAiFix: (diagnostics: CodeDiagnostic[]) => void;
  jumpRequest?: { path: string; line: number; nonce: number } | null;
}

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  openTabs,
  activeFile,
  settings,
  isMaximized,
  streamingFile = null,
  streamingCompletedPaths = [],
  onToggleMaximize,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onChangeLanguage,
  onUpdateSettings,
  onSelectionChange,
  onDownloadFile,
  onSaveProject,
  onAskAiFix,
  jumpRequest,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const codeLinterRef = useRef<Extension>([]);
  const activePathRef = useRef<string | null>(activeFile?.path || null);
  const activeLangRef = useRef<LanguageId>(activeFile?.language || 'javascript');
  const onChangeRef = useRef(onChangeContent);
  const onSelectRef = useRef(onSelectionChange);
  onChangeRef.current = onChangeContent;
  onSelectRef.current = onSelectionChange;

  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const wrapCompartment = useRef(new Compartment());
  const tabCompartment = useRef(new Compartment());
  const lintCompartment = useRef(new Compartment());

  const [copied, setCopied] = useState(false);
  const [savedPulse, setSavedPulse] = useState(false);
  const [showProblems, setShowProblems] = useState(false);

  const isStreamingHere = Boolean(streamingFile && activeFile && streamingFile.path === activeFile.path);
  const completedPathSet = useMemo(() => new Set(streamingCompletedPaths), [streamingCompletedPaths]);

  // Skip whole-file diagnostics recalculation while tokens are actively streaming into this file
  const diagnostics = useMemo(() => {
    if (!activeFile || streamingFile) return [];
    return analyzeCodeDiagnostics(activeFile.content || '', activeFile.language || 'text');
  }, [activeFile, streamingFile]);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  useEffect(() => {
    activePathRef.current = activeFile?.path || null;
    activeLangRef.current = activeFile?.language || 'javascript';
  }, [activeFile?.path, activeFile?.language]);

  // Mount CodeMirror instance once
  useEffect(() => {
    const parent = hostRef.current;
    if (!parent) return;

    const codeLinter = linter((view) => {
      const list = analyzeCodeDiagnostics(view.state.doc.toString(), activeLangRef.current);
      return list.map(
        (d): CmDiagnostic => ({
          from: Math.max(0, Math.min(view.state.doc.length, d.from)),
          to: Math.max(0, Math.min(view.state.doc.length, d.to)),
          severity: d.severity,
          message: d.message,
        }),
      );
    }, { delay: 250 });
    codeLinterRef.current = codeLinter;

    const state = EditorState.create({
      doc: activeFile?.content || '',
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        rectangularSelection(),
        crosshairCursor(),
        highlightSelectionMatches(),
        lintGutter(),
        lintCompartment.current.of(streamingFile ? [] : codeLinter),
        langCompartment.current.of(languageExtension(activeFile?.language || 'javascript')),
        themeCompartment.current.of(themeExtension(settings.editorTheme, settings.fontSize)),
        wrapCompartment.current.of(settings.wordWrap ? EditorView.lineWrapping : []),
        tabCompartment.current.of(indentUnit.of(' '.repeat(Math.max(2, settings.tabSize)))),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          const isProgrammatic = update.transactions.some((tr) => tr.annotation(programmaticAnnotation));
          if (update.docChanged && !isProgrammatic && activePathRef.current) {
            onChangeRef.current(activePathRef.current, update.state.doc.toString());
          }
          if (update.selectionSet && !isProgrammatic) {
            const sel = update.state.selection.main;
            const snippet = sel.empty ? '' : update.state.sliceDoc(sel.from, sel.to);
            onSelectRef.current(snippet);
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Reconfigure syntax grammar ONLY when active file path or language changes (never on every streamed token)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeFile) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(languageExtension(activeFile.language || 'javascript')),
    });
  }, [activeFile?.path, activeFile?.language]);

  // Suspend live linting while AI streams code, then re-enable once stream finishes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: lintCompartment.current.reconfigure(streamingFile ? [] : codeLinterRef.current),
    });
  }, [Boolean(streamingFile)]);

  // Incremental zero-lag sync for both external file switches and live token streaming
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeFile) return;
    const current = view.state.doc.toString();
    const target = isStreamingHere && streamingFile ? streamingFile.content : (activeFile.content || '');
    if (current === target) return;

    if (isStreamingHere && target.startsWith(current)) {
      const delta = target.slice(current.length);
      view.dispatch({
        changes: { from: current.length, to: current.length, insert: delta },
        selection: { anchor: target.length },
        scrollIntoView: true,
        annotations: programmaticAnnotation.of(true),
      });
    } else if (isStreamingHere) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: target },
        selection: { anchor: target.length },
        scrollIntoView: true,
        annotations: programmaticAnnotation.of(true),
      });
    } else {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: target },
        annotations: programmaticAnnotation.of(true),
      });
    }
  }, [activeFile?.path, activeFile?.content, isStreamingHere, streamingFile?.content]);

  // Reconfigure theme / wrap / tab size cleanly
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeCompartment.current.reconfigure(themeExtension(settings.editorTheme, settings.fontSize)),
        wrapCompartment.current.reconfigure(settings.wordWrap ? EditorView.lineWrapping : []),
        tabCompartment.current.reconfigure(indentUnit.of(' '.repeat(Math.max(2, settings.tabSize)))),
      ],
    });
  }, [settings.editorTheme, settings.fontSize, settings.wordWrap, settings.tabSize]);

  // Support external debugger jump-to-line navigation
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeFile || !jumpRequest || jumpRequest.path !== activeFile.path) return;
    const clampedLine = Math.max(1, Math.min(view.state.doc.lines, jumpRequest.line));
    const lineInfo = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      scrollIntoView: true,
    });
    view.focus();
  }, [jumpRequest?.nonce, jumpRequest?.path, jumpRequest?.line, activeFile?.path]);

  const handleFormat = () => {
    if (!activeFile) return;
    const formatted = formatCodeForLanguage(
      activeFile.content || '',
      activeFile.language || 'text',
      settings.tabSize,
    );
    if (formatted !== activeFile.content) {
      onChangeContent(activeFile.path, formatted);
    }
  };

  const handleCopy = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-[#0a0f1a]">
      {/* Multi-file Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-white/10 bg-slate-100/90 dark:bg-[#060911] px-2 pt-1.5 shrink-0">
        {openTabs.length === 0 ? (
          <span className="px-2 py-1.5 text-xs font-sans text-slate-500 dark:text-slate-400">
            No file selected
          </span>
        ) : (
          openTabs.map((tab) => {
            const isActive = tab.path === activeFile?.path;
            const isStreamingTab = streamingFile?.path === tab.path;
            const isDoneInRun = Boolean(streamingFile) && completedPathSet.has(tab.path);
            return (
              <div
                key={tab.path}
                className={`group flex items-center gap-1.5 rounded-t-lg border-x border-t px-2.5 py-1.5 text-xs font-mono transition shrink-0 ${
                  isStreamingTab
                    ? 'border-cyan-400/60 bg-white dark:bg-[#0c1728] text-cyan-700 dark:text-cyan-200 font-semibold'
                    : isActive
                      ? 'border-slate-200 dark:border-cyan-500/35 bg-white dark:bg-[#0a0f1a] text-cyan-700 dark:text-cyan-300 font-semibold'
                      : isDoneInRun
                        ? 'border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                        : 'border-transparent bg-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/5'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab(tab.path)}
                  className="flex items-center gap-1.5 cursor-pointer"
                >
                  {isStreamingTab ? (
                    <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse shrink-0" />
                  ) : isDoneInRun ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-500 shrink-0" />
                  ) : (
                    <FileCode2 size={12} className="shrink-0 opacity-80" />
                  )}
                  <span className="max-w-[130px] truncate">{tab.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCloseTab(tab.path)}
                  aria-label={`Close ${tab.name}`}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-300/60 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })
        )}

        {streamingFile && (
          <span className="ml-auto shrink-0 px-2 py-1 text-[11px] font-sans font-medium text-cyan-700 dark:text-cyan-300 whitespace-nowrap">
            Writing {streamingFile.path.split('/').pop()}, {streamingFile.lineCount} lines
          </span>
        )}
      </div>

      {/* Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 dark:border-cyan-500/20 bg-slate-50/90 dark:bg-[#080c16] px-2.5 py-1.5 text-xs font-sans shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => viewRef.current && undo(viewRef.current)}
            disabled={!activeFile}
            title="Undo"
            aria-label="Undo edit"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && redo(viewRef.current)}
            disabled={!activeFile}
            title="Redo"
            aria-label="Redo edit"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            onClick={handleFormat}
            disabled={!activeFile}
            title="Format code"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer"
          >
            <Wand2 size={13} />
            <span className="hidden sm:inline">Format</span>
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && openSearchPanel(viewRef.current)}
            disabled={!activeFile}
            title="Find & Replace"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer"
          >
            <Search size={13} />
            <span className="hidden sm:inline">Find</span>
          </button>
          <button
            type="button"
            onClick={() => onUpdateSettings({ wordWrap: !settings.wordWrap })}
            title="Toggle Word Wrap"
            aria-pressed={settings.wordWrap}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${
              settings.wordWrap
                ? 'border-cyan-500/55 bg-cyan-500/20 text-cyan-600 dark:text-cyan-300'
                : 'border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-600 dark:text-slate-300'
            }`}
          >
            <WrapText size={14} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeFile && (
            <select
              aria-label="Syntax Language"
              value={activeFile.language || 'text'}
              onChange={(e) => onChangeLanguage(activeFile.path, e.target.value as LanguageId)}
              className="h-8 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1424] px-2 text-xs text-slate-700 dark:text-slate-200 outline-none"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Editor Theme"
            value={settings.editorTheme}
            onChange={(e) => onUpdateSettings({ editorTheme: e.target.value as EditorThemeId })}
            className="h-8 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1424] px-2 text-xs text-slate-700 dark:text-slate-200 outline-none"
          >
            {EDITOR_THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleCopy}
            disabled={!activeFile}
            title="Copy Code"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer"
          >
            {copied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
            <span className="hidden md:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>

          {onSaveProject && (
            <button
              type="button"
              onClick={() => {
                onSaveProject();
                setSavedPulse(true);
                setTimeout(() => setSavedPulse(false), 1400);
              }}
              title="Save Files"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-2.5 text-xs font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
            >
              <Save size={13} />
              <span>{savedPulse ? 'Saved' : 'Save'}</span>
            </button>
          )}

          {activeFile && (
            <button
              type="button"
              onClick={() => onDownloadFile(activeFile)}
              title="Download File"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 cursor-pointer"
            >
              <Download size={13} />
            </button>
          )}

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore editor pane' : 'Maximize editor pane'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#0d1526] text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 cursor-pointer"
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
        </div>
      </div>

      {/* Main CodeMirror Host */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {!activeFile ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-500 dark:text-slate-400">
            <FileCode2 size={32} className="mb-2 opacity-50" />
            <p className="text-sm font-medium">Open a file from Files or describe what to build below</p>
            <p className="mt-1 text-xs font-mono">HTML, CSS, JS, Kotlin, Java, Python, C, C++, SQL</p>
          </div>
        ) : (
          <div ref={hostRef} className="h-full w-full" />
        )}
      </div>

      {/* Diagnostics Status Strip */}
      {activeFile && (
        <div className="border-t border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#060a13] shrink-0">
          <div className="flex items-center justify-between gap-2 px-3 py-1 text-[11px]">
            <button
              type="button"
              onClick={() => setShowProblems((v) => !v)}
              className={`inline-flex items-center gap-1.5 font-sans cursor-pointer ${
                streamingFile
                  ? 'text-cyan-600 dark:text-cyan-300 font-medium'
                  : errorCount > 0
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : warningCount > 0
                      ? 'text-amber-600 dark:text-amber-300'
                      : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              <AlertTriangle size={12} />
              <span>
                {streamingFile
                  ? `${streamingFile.path.split('/').pop()}, ${streamingFile.lineCount} lines`
                  : `${errorCount} errors · ${warningCount} warnings`}
              </span>
            </button>
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
              {!streamingFile && diagnostics.length > 0 && (
                <button
                  type="button"
                  onClick={() => onAskAiFix(diagnostics)}
                  className="inline-flex items-center gap-1 rounded bg-cyan-500/15 border border-cyan-500/40 px-2 py-0.5 text-[11px] font-sans font-medium text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/25 cursor-pointer"
                >
                  <Sparkles size={11} />
                  <span>Fix</span>
                </button>
              )}
              <span className="font-mono">UTF-8 · {activeFile.path}</span>
            </div>
          </div>

          {showProblems && diagnostics.length > 0 && (
            <div className="max-h-28 overflow-y-auto border-t border-slate-200 dark:border-white/10 px-3 py-1.5 space-y-1 text-[11px] font-mono">
              {diagnostics.map((d, i) => (
                <button
                  key={`${d.line}-${i}`}
                  type="button"
                  onClick={() => {
                    const view = viewRef.current;
                    if (!view) return;
                    const pos = Math.max(0, Math.min(view.state.doc.length, d.from));
                    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
                    view.focus();
                  }}
                  className="flex w-full items-start gap-2 rounded px-1.5 py-0.5 text-left hover:bg-slate-200/60 dark:hover:bg-white/5 cursor-pointer"
                >
                  <span className={d.severity === 'error' ? 'text-rose-500' : 'text-amber-400'}>
                    Ln {d.line}
                  </span>
                  <span className="text-slate-700 dark:text-slate-300 truncate">{d.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
