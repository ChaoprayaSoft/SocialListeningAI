"use client";

import { useState, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import { Activity, AlertTriangle, Clock, Search, Save, Database, BarChart2, Download, FileText, Wallet, CheckSquare, Upload } from "lucide-react";
import { parseBulkPosts } from "@/lib/bulkParser";

type Prompt = { id: string; title: string; content: string };
type SavedUrl = { id: string; title: string; url: string };
type Job = { 
  id: string; 
  title: string;
  type: string;
  url?: string | null;
  status: string; 
  resultReport?: string;
  rawScrapeData?: string;
  createdAt: string;
};

export default function Home() {
  const [url, setUrl] = useState("");
  const [savedUrlTitle, setSavedUrlTitle] = useState("");
  const [selectedUrlId, setSelectedUrlId] = useState("");
  const [urls, setUrls] = useState<SavedUrl[]>([]);

  const [promptContent, setPromptContent] = useState("");
  const [promptTitle, setPromptTitle] = useState(""); 
  const [selectedPromptId, setSelectedPromptId] = useState("");
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  
  const [completedScrapes, setCompletedScrapes] = useState<Job[]>([]);
  const [selectedSourceJobs, setSelectedSourceJobs] = useState<string[]>([]);
  const [selectedGroupFilters, setSelectedGroupFilters] = useState<string[]>([]);

  const [activeTab, setActiveTab] = useState<"SCRAPE" | "ANALYZE" | "BOTH" | "IMPORT">("BOTH");
  const [importText, setImportText] = useState("");
  const [useGeminiImport, setUseGeminiImport] = useState(true);

  const [resultsLimit, setResultsLimit] = useState(20);
  const [viewOption, setViewOption] = useState("CHRONOLOGICAL");
  const [aiModel, setAiModel] = useState("gemini-1.5-pro");
  const [availableModels, setAvailableModels] = useState<any[]>([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [previewJob, setPreviewJob] = useState<Job | null>(null);
  const [jobToDelete, setJobToDelete] = useState<Job | null>(null);
  
  const [showSecretModal, setShowSecretModal] = useState(false);
  const [secretKeyInput, setSecretKeyInput] = useState("");
  const [pendingJobType, setPendingJobType] = useState<"SCRAPE" | "ANALYZE" | "SCRAPE_AND_ANALYZE" | "IMPORT" | null>(null);
  
  const [credits, setCredits] = useState<any>(null);

  const fetchCompletedScrapes = () => {
    fetch("/api/jobs").then(res => res.json()).then(data => {
      if (Array.isArray(data)) setCompletedScrapes(data);
    }).catch(console.error);
  };

  useEffect(() => {
    fetch("/api/models").then(res => res.json()).then(data => {
      if (Array.isArray(data)) {
        setAvailableModels(data);
        // Auto select a good default if available
        const proModel = data.find(m => m.name.includes("gemini-1.5-pro"));
        if (proModel) setAiModel(proModel.name.replace("models/", ""));
        else if (data.length > 0) setAiModel(data[0].name.replace("models/", ""));
      }
    }).catch(console.error);

    fetch("/api/prompts").then(res => res.json()).then(data => {
      if (Array.isArray(data)) setPrompts(data);
    }).catch(console.error);

    fetch("/api/urls").then(res => res.json()).then(data => {
      if (Array.isArray(data)) setUrls(data);
    }).catch(console.error);

    fetchCompletedScrapes();

    fetch("/api/credits").then(res => res.json()).then(data => {
      if (data && !data.error) setCredits(data);
    }).catch(console.error);
  }, []);

  const handleExportSelectedJson = () => {
    if (selectedSourceJobs.length === 0) return alert("Please select at least one scrape job to export.");
    
    const selectedData = completedScrapes
      .filter(j => selectedSourceJobs.includes(j.id))
      .filter(j => j.rawScrapeData)
      .map(j => JSON.parse(j.rawScrapeData!))
      .flat();
      
    if (selectedData.length === 0) return alert("No raw data found in the selected jobs.");

    const blob = new Blob([JSON.stringify(selectedData, null, 2)], { type: "application/json" });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = `exported_scrapes_${new Date().getTime()}.json`;
    a.click();
    URL.revokeObjectURL(blobUrl);
  };

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (jobId && job?.status !== "COMPLETED" && job?.status !== "FAILED") {
      interval = setInterval(async () => {
        try {
          const res = await fetch(`/api/job/${jobId}`);
          if (res.ok) {
            const data = await res.json();
            setJob(data);
            if (data.status === "COMPLETED" || data.status === "FAILED") {
              setIsSubmitting(false);
              fetchCompletedScrapes(); // Refresh scrapes list if a scrape finished
            }
          }
        } catch (e) {
          console.error(e);
        }
      }, 5000);
    }
    return () => clearInterval(interval);
  }, [jobId, job?.status]);

  const parsedImportPreview = activeTab === "IMPORT" && importText.trim() ? parseBulkPosts(importText, url) : [];

  const handleImportFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImportText(reader.result);
        if (!savedUrlTitle) {
          setSavedUrlTitle(file.name.replace(/\.(txt|json)$/i, ""));
        }
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleSubmit = async (type: "SCRAPE" | "ANALYZE" | "SCRAPE_AND_ANALYZE" | "IMPORT", secretKey: string) => {
    setError(null);
    if (type === "IMPORT") {
      if (!importText.trim()) return setError("Please paste posts or JSON data to import.");
      if (!useGeminiImport && parsedImportPreview.length === 0) {
        return setError("No valid posts could be parsed from the pasted content.");
      }

      setIsSubmitting(true);
      setJob(null);
      setJobId(null);
      try {
        const res = await fetch("/api/scrape/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: savedUrlTitle,
            sourceUrl: url,
            rawText: importText,
            useGemini: useGeminiImport,
            aiModel,
            secretKey,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Failed to import dataset");
        setJobId(data.jobId);
        setJob(data.job);
        setImportText("");
        fetchCompletedScrapes();
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Failed to import dataset");
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if ((type === "SCRAPE" || type === "SCRAPE_AND_ANALYZE") && !url) return setError("Please enter a valid URL");
    if ((type === "ANALYZE" || type === "SCRAPE_AND_ANALYZE") && !promptContent) return setError("Please enter a prompt");
    if (type === "ANALYZE" && selectedSourceJobs.length === 0) return setError("Please select at least one scrape job to analyze");
    
    setIsSubmitting(true);
    setJob(null);
    setJobId(null);

    try {
      const res = await fetch("/api/scrape/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          type, 
          url, 
          urlTitle: savedUrlTitle,
          promptContent,
          resultsLimit,
          viewOption,
          aiModel,
          sourceJobIds: type === "ANALYZE" ? selectedSourceJobs : undefined,
          secretKey
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start");
      setJobId(data.jobId);
      setJob({ id: data.jobId, title: "Processing...", type, status: type === "ANALYZE" ? "ANALYZING" : "SCRAPING", createdAt: "" });
    } catch (e: any) {
      setError(e.message);
      setIsSubmitting(false);
    }
  };

  const handleSavePrompt = async () => {
    if (!promptTitle || !promptContent) return alert("Title and content required");
    try {
      const res = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: promptTitle, content: promptContent }),
      });
      if (res.ok) {
        const newPrompt = await res.json();
        setPrompts([newPrompt, ...prompts]);
        setSelectedPromptId(newPrompt.id);
        alert("Prompt saved!");
      }
    } catch (e) { console.error(e); }
  };

  const handleUpdatePrompt = async () => {
    if (!selectedPromptId || !promptTitle || !promptContent) return alert("Select a prompt and ensure fields are filled");
    try {
      const res = await fetch(`/api/prompts/${selectedPromptId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: promptTitle, content: promptContent }),
      });
      if (res.ok) {
        const updated = await res.json();
        setPrompts(prompts.map(p => p.id === updated.id ? updated : p));
        alert("Prompt updated!");
      }
    } catch (e) { console.error(e); }
  };

  const handleDeletePrompt = async () => {
    if (!selectedPromptId) return;
    if (!confirm("Delete this prompt?")) return;
    try {
      const res = await fetch(`/api/prompts/${selectedPromptId}`, { method: "DELETE" });
      if (res.ok) {
        setPrompts(prompts.filter(p => p.id !== selectedPromptId));
        setSelectedPromptId("");
        setPromptTitle("");
        setPromptContent("");
      }
    } catch (e) { console.error(e); }
  };

  const handleSaveUrl = async () => {
    if (!savedUrlTitle || !url) return alert("Title and URL required");
    try {
      const res = await fetch("/api/urls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: savedUrlTitle, url: url }),
      });
      if (res.ok) {
        const newUrl = await res.json();
        setUrls([newUrl, ...urls]);
        setSelectedUrlId(newUrl.id);
        alert("URL saved!");
      }
    } catch (e) { console.error(e); }
  };

  const handleUpdateUrl = async () => {
    if (!selectedUrlId || !savedUrlTitle || !url) return alert("Select a URL and ensure fields are filled");
    try {
      const res = await fetch(`/api/urls/${selectedUrlId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: savedUrlTitle, url: url }),
      });
      if (res.ok) {
        const updated = await res.json();
        setUrls(urls.map(u => u.id === updated.id ? updated : u));
        alert("URL updated!");
      }
    } catch (e) { console.error(e); }
  };

  const handleDeleteUrl = async () => {
    if (!selectedUrlId) return;
    if (!confirm("Delete this URL?")) return;
    try {
      const res = await fetch(`/api/urls/${selectedUrlId}`, { method: "DELETE" });
      if (res.ok) {
        setUrls(urls.filter(u => u.id !== selectedUrlId));
        setSelectedUrlId("");
        setSavedUrlTitle("");
        setUrl("");
      }
    } catch (e) { console.error(e); }
  };

  const toggleSourceJob = (id: string) => {
    setSelectedSourceJobs(prev => 
      prev.includes(id) ? prev.filter(j => j !== id) : [...prev, id]
    );
  };

  const getJobGroupLabel = (scrape: Job): string => {
    const titleMatch = scrape.title?.match(/^\[([^\]]+)\]/);
    if (titleMatch?.[1]) return titleMatch[1].trim();
    if (scrape.url) {
      const normalized = scrape.url.replace(/\/+$/, "");
      const matchedUrl = urls.find((u) => u.url.replace(/\/+$/, "") === normalized);
      return matchedUrl ? matchedUrl.title : normalized;
    }
    return "Other / Uncategorized";
  };

  const toggleGroupFilter = (group: string) => {
    setSelectedGroupFilters((prev) =>
      prev.includes(group) ? prev.filter((g) => g !== group) : [...prev, group]
    );
  };

  const rawScrapes = completedScrapes.filter((s) => !!s.rawScrapeData);
  const groupCounts = rawScrapes.reduce<Record<string, number>>((acc, s) => {
    const label = getJobGroupLabel(s);
    acc[label] = (acc[label] || 0) + 1;
    return acc;
  }, {});
  const availableGroupFilters = Object.keys(groupCounts).sort((a, b) => a.localeCompare(b));
  const filteredRawScrapes =
    selectedGroupFilters.length === 0
      ? rawScrapes
      : rawScrapes.filter((s) => selectedGroupFilters.includes(getJobGroupLabel(s)));

  const reportScrapes = completedScrapes.filter((s) => !!s.resultReport);
  const filteredReportScrapes =
    selectedGroupFilters.length === 0
      ? reportScrapes
      : reportScrapes.filter((s) => {
          const label = getJobGroupLabel(s);
          const labels = label.split(",").map((x) => x.trim());
          return (
            selectedGroupFilters.includes(label) ||
            labels.some((l) => selectedGroupFilters.includes(l))
          );
        });

  const handleToggleSelectAllRaw = () => {
    const rawScrapeIds = filteredRawScrapes.map(s => s.id);
    if (rawScrapeIds.length === 0) return;

    const allSelected = rawScrapeIds.every(id => selectedSourceJobs.includes(id));
    if (allSelected) {
      setSelectedSourceJobs(prev => prev.filter(id => !rawScrapeIds.includes(id)));
    } else {
      setSelectedSourceJobs(prev => Array.from(new Set([...prev, ...rawScrapeIds])));
    }
  };

  const confirmDeleteJob = async () => {
    if (!jobToDelete) return;
    try {
      const res = await fetch(`/api/job/${jobToDelete.id}`, { method: "DELETE" });
      if (res.ok) {
        setCompletedScrapes(prev => prev.filter(j => j.id !== jobToDelete.id));
        setSelectedSourceJobs(prev => prev.filter(jId => jId !== jobToDelete.id));
        setJobToDelete(null);
      } else {
        alert("Failed to delete.");
      }
    } catch (err) {
      console.error(err);
      alert("Error deleting data.");
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-8 font-sans text-slate-900 print:bg-white print:p-0">
      <div className="max-w-4xl mx-auto space-y-8 print:space-y-0 print:max-w-none">
        
        <header className="mb-8 border-b pb-4 flex justify-between items-center print:hidden flex-wrap gap-4">
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <Activity className="text-blue-600" />
            AI Satisfaction Management
          </h1>
          
          {credits && (
            <div className="flex gap-4 text-sm bg-white p-2 border rounded-lg shadow-sm">
              <div className="flex items-center gap-2 px-2">
                <Wallet className="text-emerald-500" size={18} />
                <div>
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-wider">Apify Credit</p>
                  <p className="font-semibold text-slate-700">${credits.apify.remaining.toFixed(2)} <span className="text-slate-400 font-normal">/ ${credits.apify.limit.toFixed(2)}</span></p>
                </div>
              </div>
              <div className="border-l pl-4 pr-2 flex items-center gap-2 relative group cursor-help">
                <Activity className="text-purple-500" size={18} />
                <div>
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-wider">Gemini AI</p>
                  <p className="font-semibold text-xs mt-0.5 text-slate-600 max-w-[150px] truncate flex items-center gap-1">
                    Free Tier Info <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 rounded-full">?</span>
                  </p>
                </div>
                
                {/* Tooltip Bubble */}
                <div className="absolute top-full mt-3 right-0 w-64 p-3 bg-slate-800 text-white text-xs leading-relaxed rounded-xl shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50 transform group-hover:translate-y-0 translate-y-1">
                  <div className="absolute -top-1.5 right-6 w-3 h-3 bg-slate-800 rotate-45 rounded-sm"></div>
                  <div className="relative z-10">
                    <p className="font-semibold text-purple-300 mb-1">Gemini API Limits</p>
                    <p>{credits.gemini.message}</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </header>

        {error && (
          <div className="bg-red-50 text-red-600 p-4 rounded-lg flex items-center gap-2 print:hidden">
            <AlertTriangle size={20} /> {error}
          </div>
        )}

        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 print:hidden">
          <div className="flex overflow-x-auto border-b mb-6 scrollbar-hide">
            <button className={`whitespace-nowrap px-4 py-2 font-medium ${activeTab === 'BOTH' ? 'border-b-2 border-blue-600 text-blue-600' : 'text-slate-500'}`} onClick={() => setActiveTab("BOTH")}>Scrape & Analyze</button>
            <button className={`whitespace-nowrap px-4 py-2 font-medium ${activeTab === 'SCRAPE' ? 'border-b-2 border-blue-600 text-blue-600' : 'text-slate-500'}`} onClick={() => setActiveTab("SCRAPE")}>Scrape Only</button>
            <button className={`whitespace-nowrap px-4 py-2 font-medium ${activeTab === 'ANALYZE' ? 'border-b-2 border-blue-600 text-blue-600' : 'text-slate-500'}`} onClick={() => setActiveTab("ANALYZE")}>Analyze Previous</button>
            <button className={`whitespace-nowrap px-4 py-2 font-medium ${activeTab === 'IMPORT' ? 'border-b-2 border-blue-600 text-blue-600' : 'text-slate-500'}`} onClick={() => setActiveTab("IMPORT")}>Bulk Import</button>
          </div>
          
          <div className="space-y-6">
            
            {(activeTab === "SCRAPE" || activeTab === "BOTH" || activeTab === "IMPORT") && (
              <div className="p-4 bg-slate-50 rounded-lg space-y-4">
                <h3 className="font-semibold flex items-center gap-2"><Database size={18} /> Data Source</h3>
                <div>
                  <select 
                    className="w-full p-2 border rounded-md mb-2 bg-white"
                    value={selectedUrlId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedUrlId(id);
                      if (id) {
                        const u = urls.find(x => x.id === id);
                        if (u) { setUrl(u.url); setSavedUrlTitle(u.title); }
                      } else {
                        setUrl(""); setSavedUrlTitle("");
                      }
                    }}
                  >
                    <option value="">-- Create New URL --</option>
                    {urls.map(u => <option key={u.id} value={u.id}>{u.title} ({u.url})</option>)}
                  </select>
                  <input 
                    type="url" value={url} onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://www.facebook.com/groups/..."
                    className="w-full p-2 border rounded-md mb-4"
                  />
                  
                  {(activeTab === "SCRAPE" || activeTab === "BOTH") && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4 bg-white p-3 rounded-md border">
                      <div>
                        <label className="block text-xs font-medium text-slate-500 mb-1">✍️ Number of Posts</label>
                        <input 
                          type="number" min="1" max="100" 
                          value={resultsLimit} onChange={(e) => setResultsLimit(parseInt(e.target.value) || 20)}
                          className="w-full p-2 border rounded-md text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-500 mb-1">📜 Sorting Order</label>
                        <select 
                          value={viewOption} onChange={(e) => setViewOption(e.target.value)}
                          className="w-full p-2 border rounded-md text-sm bg-white"
                        >
                          <option value="CHRONOLOGICAL">New Posts (Chronological)</option>
                          <option value="RECENT_ACTIVITY">Newest Activity (Recent Comments)</option>
                          <option value="TOP_POSTS">Top Posts</option>
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2 items-start sm:items-end w-full">
                    <input type="text" value={savedUrlTitle} onChange={(e) => setSavedUrlTitle(e.target.value)} placeholder="URL Title" className="w-full sm:flex-1 p-2 border rounded-md text-sm" />
                    <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                      {!selectedUrlId ? (
                        <button onClick={handleSaveUrl} className="flex-1 sm:flex-none px-4 py-2 bg-white hover:bg-slate-100 border text-slate-700 rounded-md text-sm font-medium flex justify-center items-center gap-2"><Save size={16} /> Save</button>
                      ) : (
                        <>
                          <button onClick={handleUpdateUrl} className="flex-1 sm:flex-none px-4 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 rounded-md text-sm font-medium">Update</button>
                          <button onClick={handleDeleteUrl} className="flex-1 sm:flex-none px-4 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded-md text-sm font-medium">Delete</button>
                          <button onClick={() => { setSelectedUrlId(""); setUrl(""); setSavedUrlTitle(""); }} className="flex-1 sm:flex-none px-4 py-2 bg-white hover:bg-slate-100 border text-slate-700 rounded-md text-sm font-medium">Cancel</button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "ANALYZE" && (
              <div className="p-4 bg-slate-50 rounded-lg space-y-4">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
                  <div className="flex items-center gap-3">
                    <h3 className="font-semibold flex items-center gap-2"><Database size={18} /> Select Data to Analyze</h3>
                    <span className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${selectedSourceJobs.length > 0 ? "bg-blue-100 text-blue-700" : "bg-slate-200 text-slate-600"}`}>
                      Selected: {selectedSourceJobs.length} item{selectedSourceJobs.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <button 
                    onClick={handleExportSelectedJson}
                    disabled={selectedSourceJobs.length === 0}
                    className="text-sm px-3 py-1 bg-white border rounded-md text-slate-700 hover:bg-slate-100 flex items-center gap-1 disabled:opacity-50 w-fit"
                  >
                    <Download size={14} /> Export Selected to JSON
                  </button>
                </div>
                <div className="space-y-4">
                  <div className="bg-white p-3 rounded-md border space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-600">
                        Filter by Group {selectedGroupFilters.length > 0 ? `(${selectedGroupFilters.length} selected)` : "(All)"}:
                      </span>
                      {selectedGroupFilters.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedGroupFilters([])}
                          className="text-xs text-blue-600 hover:text-blue-800 font-medium cursor-pointer"
                        >
                          Clear Filter
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedGroupFilters([])}
                        className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                          selectedGroupFilters.length === 0
                            ? "bg-blue-600 text-white border-blue-600"
                            : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        All Groups ({rawScrapes.length})
                      </button>
                      {availableGroupFilters.map((group) => {
                        const isActive = selectedGroupFilters.includes(group);
                        return (
                          <button
                            key={group}
                            type="button"
                            onClick={() => toggleGroupFilter(group)}
                            className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors cursor-pointer ${
                              isActive
                                ? "bg-blue-600 text-white border-blue-600"
                                : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                            }`}
                          >
                            {group} ({groupCounts[group]})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-2 px-1">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-semibold text-slate-600">Raw Scraped Data</h4>
                        {rawScrapes.length > 0 && (
                          <span className="text-xs text-slate-500 bg-slate-200/70 px-2 py-0.5 rounded-full font-medium">
                            {selectedGroupFilters.length === 0 ? filteredRawScrapes.length : `${filteredRawScrapes.length} / ${rawScrapes.length}`}
                          </span>
                        )}
                      </div>
                      {filteredRawScrapes.length > 0 && (
                        <button
                          type="button"
                          onClick={handleToggleSelectAllRaw}
                          className="text-xs px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <CheckSquare size={13} className="text-blue-600" />
                          {filteredRawScrapes.map(s => s.id).every(id => selectedSourceJobs.includes(id))
                            ? "Deselect All"
                            : "Select All"}
                        </button>
                      )}
                    </div>
                    <div className="max-h-40 overflow-y-auto border bg-white rounded-md p-2 space-y-1">
                      {filteredRawScrapes.length === 0 ? <p className="text-xs text-slate-400 p-2">No raw data available{selectedGroupFilters.length > 0 ? " for the selected group filter" : ""}.</p> : null}
                      {filteredRawScrapes.map(scrape => (
                        <div key={`raw-${scrape.id}`} className="flex items-center justify-between p-2 hover:bg-slate-50 rounded group border border-transparent hover:border-slate-100">
                          <label className="flex items-center gap-3 cursor-pointer flex-1">
                            <input type="checkbox" checked={selectedSourceJobs.includes(scrape.id)} onChange={() => toggleSourceJob(scrape.id)} />
                            <span className="text-sm font-medium flex items-center gap-2 text-slate-700">
                              <Database size={14} className="text-slate-400" />
                              {scrape.title}
                            </span>
                          </label>
                          <div className="flex items-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity px-2 mt-2 sm:mt-0">
                            <button 
                              onClick={(e) => { e.preventDefault(); setPreviewJob({ ...scrape, resultReport: undefined }); }}
                              className="text-xs px-2 py-1 sm:px-0 sm:py-0 bg-blue-50 sm:bg-transparent rounded text-blue-600 hover:text-blue-800"
                            >
                              👁️ Preview
                            </button>
                            <button 
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setJobToDelete(scrape); }}
                              className="text-xs px-2 py-1 sm:px-0 sm:py-0 bg-red-50 sm:bg-transparent rounded text-red-600 hover:text-red-800"
                            >
                              🗑️ Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-sm font-semibold text-slate-600 mb-2 px-1">Previous Analysis Reports</h4>
                    <div className="max-h-40 overflow-y-auto border bg-white rounded-md p-2 space-y-1">
                      {filteredReportScrapes.length === 0 ? <p className="text-xs text-slate-400 p-2">No reports available{selectedGroupFilters.length > 0 ? " for the selected group filter" : ""}.</p> : null}
                      {filteredReportScrapes.map(scrape => (
                        <div key={`report-${scrape.id}`} className="flex items-center justify-between p-2 hover:bg-slate-50 rounded group border border-transparent hover:border-slate-100">
                          <label className="flex items-center gap-3 cursor-pointer flex-1">
                            <input type="checkbox" checked={selectedSourceJobs.includes(scrape.id)} onChange={() => toggleSourceJob(scrape.id)} />
                            <span className="text-sm font-medium flex items-center gap-2 text-slate-700">
                              <FileText size={14} className="text-purple-400" />
                              {scrape.title}
                            </span>
                          </label>
                          <div className="flex items-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity px-2 mt-2 sm:mt-0">
                            <button 
                              onClick={(e) => { e.preventDefault(); setPreviewJob({ ...scrape, rawScrapeData: undefined }); }}
                              className="text-xs px-2 py-1 sm:px-0 sm:py-0 bg-blue-50 sm:bg-transparent rounded text-blue-600 hover:text-blue-800"
                            >
                              👁️ Preview
                            </button>
                            <button 
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setJobToDelete(scrape); }}
                              className="text-xs px-2 py-1 sm:px-0 sm:py-0 bg-red-50 sm:bg-transparent rounded text-red-600 hover:text-red-800"
                            >
                              🗑️ Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {(activeTab === "ANALYZE" || activeTab === "BOTH") && (
              <div className="p-4 bg-slate-50 rounded-lg space-y-4">
                <h3 className="font-semibold flex items-center gap-2"><BarChart2 size={18} /> Analysis Instructions</h3>
                <div>
                  <select 
                    className="w-full p-2 border rounded-md mb-2 bg-white"
                    value={selectedPromptId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedPromptId(id);
                      if (id) {
                        const p = prompts.find(x => x.id === id);
                        if (p) { setPromptContent(p.content); setPromptTitle(p.title); }
                      } else {
                        setPromptContent(""); setPromptTitle("");
                      }
                    }}
                  >
                    <option value="">-- Create New Prompt --</option>
                    {prompts.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select>
                  <textarea 
                    value={promptContent} onChange={(e) => setPromptContent(e.target.value)} rows={4}
                    className="w-full p-2 border rounded-md mb-2" placeholder="e.g. Summarize the top 3 complaints..."
                  />
                  <div className="flex flex-col sm:flex-row gap-2 items-start sm:items-end w-full">
                    <input type="text" value={promptTitle} onChange={(e) => setPromptTitle(e.target.value)} placeholder="Prompt Title" className="w-full sm:flex-1 p-2 border rounded-md text-sm" />
                    <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                      {!selectedPromptId ? (
                        <button onClick={handleSavePrompt} className="flex-1 sm:flex-none px-4 py-2 bg-white hover:bg-slate-100 border text-slate-700 rounded-md text-sm font-medium flex justify-center items-center gap-2"><Save size={16} /> Save</button>
                      ) : (
                        <>
                          <button onClick={handleUpdatePrompt} className="flex-1 sm:flex-none px-4 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 rounded-md text-sm font-medium">Update</button>
                          <button onClick={handleDeletePrompt} className="flex-1 sm:flex-none px-4 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded-md text-sm font-medium">Delete</button>
                          <button onClick={() => { setSelectedPromptId(""); setPromptContent(""); setPromptTitle(""); }} className="flex-1 sm:flex-none px-4 py-2 bg-white hover:bg-slate-100 border text-slate-700 rounded-md text-sm font-medium">Cancel</button>
                        </>
                      )}
                    </div>
                  </div>
                  
                  <div className="mt-4 bg-white p-3 rounded-md border">
                    <label className="block text-xs font-medium text-slate-500 mb-1">🧠 Select AI Model</label>
                    {availableModels.length > 0 ? (
                      <select 
                        value={aiModel} onChange={(e) => setAiModel(e.target.value)}
                        className="w-full p-2 border rounded-md text-sm bg-white"
                      >
                        {availableModels.map(m => (
                          <option key={m.name} value={m.name.replace('models/', '')}>
                            {m.displayName} ({m.name.replace('models/', '')})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-xs text-slate-500 italic">Loading models from Google...</div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "IMPORT" && (
              <div className="p-4 bg-slate-50 rounded-lg space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="font-semibold flex items-center gap-2"><Upload size={18} /> Bulk Paste / File Import</h3>
                  <label className="text-xs px-3 py-1.5 bg-white hover:bg-slate-100 border rounded-md text-slate-700 font-medium cursor-pointer inline-flex items-center gap-1.5 w-fit">
                    <Upload size={14} /> Upload .txt / .json
                    <input type="file" accept=".txt,.json,text/plain,application/json" onChange={handleImportFileUpload} className="hidden" />
                  </label>
                </div>

                <p className="text-xs text-slate-500">
                  Scroll through your Facebook group in the browser, copy a batch of posts (<code>Ctrl+A</code> / <code>Ctrl+C</code>), or paste a JSON array. Posts can also be separated manually with <code>---</code> on its own line.
                </p>

                <div className="bg-white p-3 rounded-md border space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useGeminiImport}
                      onChange={(e) => setUseGeminiImport(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <span className="text-sm font-medium text-slate-700">✨ Clean &amp; Structure with Gemini</span>
                      <p className="text-xs text-slate-500">
                        Resolves relative timestamps (e.g. &quot;2h&quot;, &quot;Yesterday&quot;) into exact dates, removes post owner &amp; commenter names, and separates comments into the structured JSON format.
                      </p>
                    </div>
                  </label>

                  {useGeminiImport && (
                    <div>
                      <label className="block text-xs font-medium text-slate-500 mb-1">🧠 Select AI Model</label>
                      {availableModels.length > 0 ? (
                        <select
                          value={aiModel}
                          onChange={(e) => setAiModel(e.target.value)}
                          className="w-full p-2 border rounded-md text-sm bg-white"
                        >
                          {availableModels.map(m => (
                            <option key={m.name} value={m.name.replace('models/', '')}>
                              {m.displayName} ({m.name.replace('models/', '')})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="text-xs text-slate-500 italic">Loading models from Google...</div>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-medium text-slate-500">Paste Posts or JSON</label>
                    {importText.trim() && (
                      <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${parsedImportPreview.length > 0 ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
                        Detected {parsedImportPreview.length} post{parsedImportPreview.length === 1 ? "" : "s"}{useGeminiImport ? " (Gemini will refine on save)" : ""}
                      </span>
                    )}
                  </div>
                  <textarea
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    rows={8}
                    placeholder={"Paste copied Facebook posts here...\n\nOr separate posts with ---\n\nOr paste a JSON array: [{\"date\":\"...\",\"postText\":\"...\"}]"}
                    className="w-full p-3 border rounded-md text-sm bg-white font-mono"
                  />
                </div>

                {parsedImportPreview.length > 0 && (
                  <div className="bg-white border rounded-md p-3 space-y-2">
                    <p className="text-xs font-semibold text-slate-600">
                      Preview (showing {Math.min(3, parsedImportPreview.length)} of {parsedImportPreview.length} detected posts{useGeminiImport ? " — Gemini will clean names, dates & comments on save" : ""}):
                    </p>
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {parsedImportPreview.slice(0, 3).map((post, idx) => (
                        <div key={idx} className="text-xs p-2 bg-slate-50 rounded border border-slate-100">
                          <div className="text-slate-400 mb-0.5">{post.date}{post.comments.length > 0 ? ` • ${post.comments.length} comment(s)` : ""}</div>
                          <div className="text-slate-700 line-clamp-2 whitespace-pre-wrap">{post.postText}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button 
              onClick={() => {
                setPendingJobType(activeTab === "BOTH" ? "SCRAPE_AND_ANALYZE" : activeTab);
                setShowSecretModal(true);
                setSecretKeyInput("");
              }}
              disabled={isSubmitting}
              className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium flex justify-center items-center gap-2 disabled:opacity-50"
            >
              {isSubmitting ? <Clock className="animate-spin" /> : <Search />}
              {isSubmitting ? 'Processing...' : activeTab === 'SCRAPE' ? 'Start Scraping' : activeTab === 'ANALYZE' ? `Analyze Selected Data${selectedSourceJobs.length > 0 ? ` (${selectedSourceJobs.length})` : ''}` : activeTab === 'IMPORT' ? 'Save to Dataset' : 'Scrape & Analyze'}
            </button>
          </div>
        </div>

        {job && (
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 relative print:p-0 print:border-none print:shadow-none">
            <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
              {job.title}
              <span className={`text-sm px-2 py-1 rounded-full print:hidden ${
                job.status === 'COMPLETED' ? 'bg-green-100 text-green-700' :
                job.status === 'FAILED' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
              }`}>{job.status}</span>
            </h2>
            
            {job.status === 'COMPLETED' && job.type !== 'SCRAPE' && job.resultReport && (
              <div className="mt-6 border-t pt-6 relative print:border-t-0 print:pt-0">
                <div className="flex justify-end mb-4 print:hidden">
                  <button 
                    onClick={() => window.print()}
                    className="px-4 py-2 bg-slate-800 text-white rounded-md text-sm flex items-center gap-2 hover:bg-slate-700"
                  >
                    <FileText size={16} /> Export as PDF
                  </button>
                </div>
                <div id="printable-report" className="prose prose-slate max-w-none bg-white p-4 print:p-0">
                  <ReactMarkdown>{job.resultReport}</ReactMarkdown>
                </div>
              </div>
            )}

            {job.status === 'FAILED' && job.resultReport && (
              <div className="mt-6 border-t pt-6 text-red-600 bg-red-50 p-4 rounded-md">
                <strong>Error Details:</strong> {job.resultReport}
              </div>
            )}

            {job.status === 'COMPLETED' && job.type === 'SCRAPE' && job.rawScrapeData && (
              <div className="mt-6 border-t pt-6">
                <div className="flex justify-between items-center mb-2">
                  <p className="text-sm font-medium text-slate-600">Raw Data Preview:</p>
                  <button 
                    onClick={() => {
                      const blob = new Blob([job.rawScrapeData!], { type: "application/json" });
                      const blobUrl = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = blobUrl;
                      a.download = `scrape_${job.id}.json`;
                      a.click();
                      URL.revokeObjectURL(blobUrl);
                    }}
                    className="text-sm px-3 py-1 bg-white border rounded-md text-slate-700 hover:bg-slate-100 flex items-center gap-1"
                  >
                    <Download size={14} /> Download JSON
                  </button>
                </div>
                <div className="max-h-96 overflow-y-auto bg-slate-900 text-green-400 p-4 rounded-md text-xs font-mono">
                  <pre>{JSON.stringify(JSON.parse(job.rawScrapeData), null, 2)}</pre>
                </div>
              </div>
            )}
            
            {job.status !== 'COMPLETED' && job.status !== 'FAILED' && (
              <div className="flex items-center gap-3 text-slate-500 py-8 justify-center">
                <Clock className="animate-spin text-blue-500" /> 
                {job.status === 'SCRAPING' ? 'Scraping data from Facebook. This may take several minutes...' : 'AI is analyzing the data...'}
              </div>
            )}
          </div>
        )}
      </div>

      {previewJob && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full max-h-[80vh] flex flex-col">
            <div className="p-4 border-b flex justify-between items-center bg-slate-50 rounded-t-xl">
              <h3 className="font-semibold text-lg flex items-center gap-2">
                👁️ Preview: {previewJob.title}
              </h3>
              <button onClick={() => setPreviewJob(null)} className="text-slate-500 hover:text-slate-700 text-xl font-bold">&times;</button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {previewJob.resultReport ? (
                <div className="prose prose-sm max-w-none">
                  <ReactMarkdown>{previewJob.resultReport}</ReactMarkdown>
                </div>
              ) : previewJob.rawScrapeData ? (
                <div className="bg-slate-900 text-green-400 p-4 rounded-md text-xs font-mono overflow-x-auto">
                  <pre>{JSON.stringify(JSON.parse(previewJob.rawScrapeData), null, 2)}</pre>
                </div>
              ) : (
                <p className="text-slate-500 italic">No content available</p>
              )}
            </div>
            <div className="p-4 border-t bg-slate-50 rounded-b-xl flex justify-end">
              <button onClick={() => setPreviewJob(null)} className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-md text-sm font-medium">Close</button>
            </div>
          </div>
        </div>
      )}

      {jobToDelete && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full flex flex-col overflow-hidden">
            <div className="p-4 border-b bg-red-50 text-red-700 flex items-center gap-2">
              <AlertTriangle size={20} />
              <h3 className="font-semibold text-lg">Confirm Deletion</h3>
            </div>
            <div className="p-6">
              <p className="text-slate-700 mb-2">Are you sure you want to delete this data? This action cannot be undone.</p>
              <p className="text-sm font-medium text-slate-900 bg-slate-100 p-2 rounded truncate">{jobToDelete.title}</p>
            </div>
            <div className="p-4 border-t bg-slate-50 flex justify-end gap-3">
              <button onClick={() => setJobToDelete(null)} className="px-4 py-2 bg-white border hover:bg-slate-50 text-slate-700 rounded-md text-sm font-medium">Cancel</button>
              <button onClick={confirmDeleteJob} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md text-sm font-medium">Delete Forever</button>
            </div>
          </div>
        </div>
      )}

      {showSecretModal && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full flex flex-col overflow-hidden">
            <div className="p-4 border-b bg-slate-50 flex items-center gap-2">
              <h3 className="font-semibold text-lg">Enter Secret Key</h3>
            </div>
            <div className="p-6">
              <p className="text-slate-600 mb-4 text-sm">Please enter the ICIT_SECRET key to proceed.</p>
              <input 
                type="password" 
                value={secretKeyInput}
                onChange={(e) => setSecretKeyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && secretKeyInput) {
                    setShowSecretModal(false);
                    if (pendingJobType) handleSubmit(pendingJobType, secretKeyInput);
                  }
                }}
                className="w-full p-2 border rounded-md text-sm"
                placeholder="Secret Key"
                autoFocus
              />
            </div>
            <div className="p-4 border-t bg-slate-50 flex justify-end gap-3">
              <button onClick={() => setShowSecretModal(false)} className="px-4 py-2 bg-white border hover:bg-slate-50 text-slate-700 rounded-md text-sm font-medium">Cancel</button>
              <button 
                onClick={() => {
                  setShowSecretModal(false);
                  if (pendingJobType) handleSubmit(pendingJobType, secretKeyInput);
                }}
                disabled={!secretKeyInput}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-md text-sm font-medium"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
