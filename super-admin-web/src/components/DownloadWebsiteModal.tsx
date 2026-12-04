import React, { useState } from 'react';
import { Download, ExternalLink, FolderArchive, Globe, Rocket, X } from 'lucide-react';
import { downloadWebsiteArchive } from '../services/adminApi';

interface DownloadWebsiteModalProps {
  onClose: () => void;
}

export const DownloadWebsiteModal: React.FC<DownloadWebsiteModalProps> = ({ onClose }) => {
  const [downloading, setDownloading] = useState<'netlify' | 'source' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDownload = async (kind: 'netlify' | 'source') => {
    setDownloading(kind);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const file = await downloadWebsiteArchive(kind);
      setStatusMsg(`Downloaded ${file} cleanly.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-xl border border-white/15 bg-[#080d17] text-slate-100 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6 border-b border-white/10 bg-[#0c121e]">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderArchive size={18} className="text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h3 id="download-modal-title" className="text-base sm:text-lg font-semibold text-white truncate">
                Download & Publish Super Admin Website
              </h3>
              <p className="text-xs text-slate-400 truncate">
                Ready for Netlify Drop, Vercel, Render, or your own cloud server
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close download modal"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {statusMsg && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-amber-500/30 bg-[#0c121e] p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Rocket size={16} className="text-amber-400" />
                  Netlify Drop Production ZIP
                </div>
                <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                  Contains the compiled <code className="font-mono text-amber-300">dist/</code> website (
                  <code className="font-mono">index.html</code>, assets, <code className="font-mono">_redirects</code>,{' '}
                  <code className="font-mono">_headers</code>) at archive root. Upload directly without unzipping.
                </p>
              </div>
              <button
                type="button"
                disabled={downloading !== null}
                onClick={() => void handleDownload('netlify')}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-xs px-4 cursor-pointer"
              >
                <Download size={15} />
                {downloading === 'netlify' ? 'Building ZIP...' : 'Download Netlify-Ready ZIP'}
              </button>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0c121e] p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Globe size={16} className="text-cyan-400" />
                  Complete Project + Server ZIP
                </div>
                <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                  Includes frontend source (<code className="font-mono">src/</code>), Node.js SQLite server (
                  <code className="font-mono">server/</code>), tests, <code className="font-mono">dist/</code> build,
                  and step-by-step <code className="font-mono">README.md</code>.
                </p>
              </div>
              <button
                type="button"
                disabled={downloading !== null}
                onClick={() => void handleDownload('source')}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 hover:border-amber-400/50 bg-[#060911] disabled:opacity-60 text-white font-semibold text-xs px-4 cursor-pointer"
              >
                <Download size={15} />
                {downloading === 'source' ? 'Packaging Project...' : 'Download Complete Website ZIP'}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0c121e] p-4 space-y-3">
            <h4 className="text-sm font-semibold text-white">Publish Online in 3 Simple Steps (No Coding Required)</h4>
            <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300 leading-relaxed">
              <li>
                Tap <strong className="text-white">Download Netlify-Ready ZIP</strong> above to save{' '}
                <code className="font-mono text-amber-300">super-admin-web-netlify-drop.zip</code> to your phone or PC.
              </li>
              <li>
                Open{' '}
                <a
                  href="https://app.netlify.com/drop"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-amber-300 hover:underline font-medium"
                >
                  https://app.netlify.com/drop
                  <ExternalLink size={11} />
                </a>{' '}
                in your browser.
              </li>
              <li>
                Drag and drop (or select) that ZIP file. Netlify immediately gives you a live HTTPS website link you can
                open on any phone or computer.
              </li>
            </ol>
            <p className="text-[11px] text-slate-400 pt-2 border-t border-white/10">
              For full cloud database authentication across multiple devices, deploy the Complete Project ZIP on Render,
              Railway, or Fly.io with <code className="font-mono">npm install && npm run build && npm start</code>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
