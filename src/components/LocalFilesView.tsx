import React, { useState } from "react";
import { Check, Copy, Download, FileCode2, FolderArchive } from "lucide-react";
import { LOCAL_PROJECT_FILES } from "../data/projectBundle";
import { downloadTextFile } from "../utils/zipBuilder";

interface LocalFilesViewProps {
  onDownloadZip: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const LocalFilesView: React.FC<LocalFilesViewProps> = ({ onDownloadZip }) => {
  const [selectedId, setSelectedId] = useState(LOCAL_PROJECT_FILES[0].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeFile =
    LOCAL_PROJECT_FILES.find((file) => file.id === selectedId) ?? LOCAL_PROJECT_FILES[0];

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedId(activeFile.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-6 border-b border-white/8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-[#8b9bb4]">
            <span>4 Exact Deliverables</span>
            <span aria-hidden="true">·</span>
            <span>Zero Cloud Dependencies</span>
            <span aria-hidden="true">·</span>
            <span>Python 3.13 macOS arm64</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#F4F6FA]">
            Local Mac Project Files
          </h1>
          <p className="text-sm text-[#A3B1C6] max-w-2xl">
            Every file below is complete with zero placeholders or external API keys. Download the
            ready-to-run ZIP bundle or copy individual files directly onto your Apple Silicon Mac.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
        >
          <FolderArchive className="w-4 h-4" />
          Download Complete ZIP
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-6 items-start">
        {/* File List Sidebar */}
        <aside className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/8 text-xs font-medium text-[#8b9bb4]">
            Project Folder Contents
          </div>
          <nav className="divide-y divide-white/[0.05]" aria-label="Local project files">
            {LOCAL_PROJECT_FILES.map((file) => {
              const selected = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setSelectedId(file.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors flex flex-col gap-1 ${
                    selected
                      ? "bg-blue-500/12 text-white"
                      : "text-[#CBD5E1] hover:bg-white/[0.03]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-mono-tabular text-xs font-medium truncate">
                      <FileCode2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          selected ? "text-blue-400" : "text-[#6E7C91]"
                        }`}
                      />
                      {file.path}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#6E7C91] shrink-0">
                      {formatBytes(file.bytes)}
                    </span>
                  </div>
                  <span className="text-xs text-[#6E7C91] line-clamp-2 leading-relaxed">
                    {file.role}
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Code Viewer Pane */}
        <div className="rounded-xl border border-white/8 bg-[#11151C] overflow-hidden min-w-0">
          <div className="px-5 py-3.5 border-b border-white/8 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="font-mono-tabular text-sm font-medium text-[#F4F6FA]">
                {activeFile.path}
              </span>
              <span className="text-xs text-[#6E7C91]" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-[#8b9bb4]">{activeFile.language}</span>
              <span className="text-xs text-[#6E7C91]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono-tabular text-xs text-[#6E7C91]">
                {activeFile.lines} lines
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyFile}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-white hover:border-white/20 transition-colors whitespace-nowrap"
              >
                {copiedId === activeFile.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy File
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(activeFile.downloadName, activeFile.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-white/10 text-[#A3B1C6] hover:text-white hover:border-white/20 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[620px] overflow-y-auto bg-[#0C0F14]">
            <pre className="p-5 text-xs leading-relaxed font-mono-tabular text-[#D8E1EE]">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
