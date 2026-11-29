import { useState } from "react";
import { Download } from "lucide-react";
import { LiveConsoleView } from "./components/LiveConsoleView";
import { LocalFilesView } from "./components/LocalFilesView";
import { MacSetupView } from "./components/MacSetupView";
import { LOCAL_PROJECT_FILES } from "./data/projectBundle";
import { buildZipBlob, triggerBlobDownload } from "./utils/zipBuilder";

type ActiveTab = "console" | "files" | "setup";

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("console");
  const [justDownloaded, setJustDownloaded] = useState(false);

  const handleDownloadProjectZip = () => {
    const entries = LOCAL_PROJECT_FILES.map((file) => ({
      path: `untertitel-studio/${file.path}`,
      content: file.content,
    }));
    const blob = buildZipBlob(entries);
    triggerBlobDownload(blob, "untertitel-studio-local-mac.zip");
    setJustDownloaded(true);
    window.setTimeout(() => setJustDownloaded(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#0A0C10] text-[#F4F6FA] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-white/8 bg-[#0A0C10]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab("console")}
            className="font-display text-lg font-semibold tracking-tight text-[#F4F6FA] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Untertitel Studio
          </button>

          {/* Zone 2: Clean Single-Line Text Navigation Links */}
          <nav className="flex items-center gap-6 sm:gap-8 text-sm font-medium" aria-label="Primary navigation">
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
              Local Files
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
              onClick={handleDownloadProjectZip}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#3B82F6] text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Download className="w-3.5 h-3.5" />
              {justDownloaded ? "ZIP Downloaded" : "Download Project"}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8">
        {activeTab === "console" && <LiveConsoleView />}
        {activeTab === "files" && <LocalFilesView onDownloadZip={handleDownloadProjectZip} />}
        {activeTab === "setup" && <MacSetupView onDownloadZip={handleDownloadProjectZip} />}
      </main>

      {/* Minimal Quiet Footer */}
      <footer className="border-t border-white/6 mt-auto">
        <div className="max-w-6xl mx-auto px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-[#6E7C91]">
          <span>Untertitel Studio · Phase 1 Local macOS Subtitle Suite</span>
          <span>100% Local Inference · No Cloud APIs or Keys</span>
        </div>
      </footer>
    </div>
  );
}
