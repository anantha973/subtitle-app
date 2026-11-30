import { useState } from "react";
import { Download } from "lucide-react";
import { ExtensionStudioView } from "./components/ExtensionStudioView";
import { LiveConsoleView } from "./components/LiveConsoleView";
import { LocalFilesView } from "./components/LocalFilesView";
import { MacSetupView } from "./components/MacSetupView";
import { downloadChromeExtensionZip } from "./data/extensionBundle";
import { LOCAL_PROJECT_FILES } from "./data/projectBundle";
import { buildZipBlob, triggerBlobDownload } from "./utils/zipBuilder";

type ActiveTab = "extension" | "console" | "files" | "setup";

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("extension");
  const [justDownloaded, setJustDownloaded] = useState(false);

  const handleDownloadServerZip = () => {
    const entries = LOCAL_PROJECT_FILES.map((file) => ({
      path: `untertitel-studio/${file.path}`,
      content: file.content,
    }));
    const blob = buildZipBlob(entries);
    triggerBlobDownload(blob, "untertitel-studio-local-mac.zip");
    setJustDownloaded(true);
    window.setTimeout(() => setJustDownloaded(false), 1800);
  };

  const handleDownloadExtensionZip = () => {
    downloadChromeExtensionZip();
    setJustDownloaded(true);
    window.setTimeout(() => setJustDownloaded(false), 1800);
  };

  const handlePrimaryDownload = () => {
    if (activeTab === "extension") {
      handleDownloadExtensionZip();
    } else {
      handleDownloadServerZip();
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0C10] text-[#F4F6FA] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-white/8 bg-[#0A0C10]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab("extension")}
            className="font-display text-lg font-semibold tracking-tight text-[#F4F6FA] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Untertitel Studio
          </button>

          {/* Zone 2: Clean Single-Line Text Navigation Links */}
          <nav
            className="flex items-center gap-6 sm:gap-8 text-sm font-medium overflow-x-auto"
            aria-label="Primary navigation"
          >
            <button
              type="button"
              onClick={() => setActiveTab("extension")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "extension"
                  ? "text-[#F4F6FA] border-[#3B82F6]"
                  : "text-[#8b9bb4] border-transparent hover:text-[#F4F6FA]"
              }`}
            >
              Chrome Extension
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("console")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "console"
                  ? "text-[#F4F6FA] border-[#3B82F6]"
                  : "text-[#8b9bb4] border-transparent hover:text-[#F4F6FA]"
              }`}
            >
              Live Console
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("files")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "files"
                  ? "text-[#F4F6FA] border-[#3B82F6]"
                  : "text-[#8b9bb4] border-transparent hover:text-[#F4F6FA]"
              }`}
            >
              Server Files
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("setup")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "setup"
                  ? "text-[#F4F6FA] border-[#3B82F6]"
                  : "text-[#8b9bb4] border-transparent hover:text-[#F4F6FA]"
              }`}
            >
              Mac Setup
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handlePrimaryDownload}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Download className="w-3.5 h-3.5" />
              {justDownloaded
                ? "ZIP Downloaded"
                : activeTab === "extension"
                  ? "Download Extension"
                  : "Download Server"}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8">
        {activeTab === "extension" && (
          <ExtensionStudioView onDownloadExtensionZip={handleDownloadExtensionZip} />
        )}
        {activeTab === "console" && <LiveConsoleView />}
        {activeTab === "files" && <LocalFilesView onDownloadZip={handleDownloadServerZip} />}
        {activeTab === "setup" && <MacSetupView onDownloadZip={handleDownloadServerZip} />}
      </main>

      {/* Minimal Quiet Footer */}
      <footer className="border-t border-white/6 mt-auto">
        <div className="max-w-6xl mx-auto px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-[#6E7C91]">
          <span>Untertitel Studio · Phase 3 Multi-Engine Local Server &amp; MV3 Chrome Extension</span>
          <span>100% Local Inference · No Cloud APIs or CDNs</span>
        </div>
      </footer>
    </div>
  );
}
