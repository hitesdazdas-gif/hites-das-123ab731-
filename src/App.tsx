import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  Briefcase,
  FileBarChart2,
  FolderOpen,
  Globe,
  LayoutTemplate,
  LogOut,
  Menu,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, getMemoryToken, setMemoryToken } from './api';
import { AuthView } from './components/AuthView';
import { CasesView, WebSourcesView } from './components/CasesAndWebViews';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { ResearchView } from './components/ResearchView';
import { SourceViewer } from './components/SourceViewer';
import {
  ReportsView,
  SavedAnswersView,
  SettingsView,
  TemplatesView,
} from './components/ToolsAndSettingsViews';
import type {
  ActiveNav,
  ChatMessage,
  Citation,
  Conversation,
  DocumentRecord,
  GeminiStatusResponse,
  IngestionJob,
  LanguageOption,
  Matter,
  ResearchMode,
  ResearchTemplate,
  SavedAnswer,
  UserProfile,
  WebSource,
} from './types';

const NAV_ITEMS: Array<{ id: ActiveNav; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'research', label: 'Research', icon: MessageSquarePlus },
  { id: 'knowledge', label: 'Knowledge Base', icon: FolderOpen },
  { id: 'cases', label: 'Cases', icon: Briefcase },
  { id: 'web', label: 'Web Sources', icon: Globe },
  { id: 'saved', label: 'Saved Answers', icon: Bookmark },
  { id: 'reports', label: 'Reports', icon: FileBarChart2 },
  { id: 'templates', label: 'Templates', icon: LayoutTemplate },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeNav, setActiveNav] = useState<ActiveNav>('research');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);

  const [matters, setMatters] = useState<Matter[]>([]);
  const [activeMatterId, setActiveMatterId] = useState('');
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [webSources, setWebSources] = useState<WebSource[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState('');
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);
  const [historySearch, setHistorySearch] = useState('');

  const [geminiStatus, setGeminiStatus] = useState<GeminiStatusResponse | null>(null);
  const [mode, setMode] = useState<ResearchMode>('gemini');
  const [language, setLanguage] = useState<LanguageOption>('auto');
  const [sending, setSending] = useState(false);

  const [viewerDoc, setViewerDoc] = useState<DocumentRecord | null>(null);
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);

  const activeMatter = matters.find((m) => m.id === activeMatterId) || matters[0] || null;
  const activeConversation = conversations.find((c) => c.id === activeConvId) || conversations[0] || null;

  // Check active session on boot
  useEffect(() => {
    apiFetch<{ user: UserProfile | null }>('/api/auth/me')
      .then((res) => {
        if (res.user) {
          setUser(res.user);
          setLanguage(res.user.preferredLanguage || 'auto');
        }
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
  }, []);

  const refreshGeminiStatus = useCallback(async () => {
    try {
      const status = await apiFetch<GeminiStatusResponse>('/api/settings/models');
      setGeminiStatus(status);
      if (!status.available) {
        setMode('local_search');
      }
    } catch {
      // ignore if unauthenticated
    }
  }, []);

  const refreshMatters = useCallback(async () => {
    const res = await apiFetch<{ matters: Matter[] }>('/api/matters');
    setMatters(res.matters);
    setActiveMatterId((prev) =>
      prev && res.matters.some((m) => m.id === prev) ? prev : res.matters[0]?.id || ''
    );
  }, []);

  const refreshTemplates = useCallback(async () => {
    const res = await apiFetch<{ templates: ResearchTemplate[] }>('/api/templates');
    setTemplates(res.templates);
  }, []);

  const refreshMatterData = useCallback(async (matterId: string, q?: string) => {
    if (!matterId) return;
    const [docsRes, jobsRes, webRes, convRes, savedRes] = await Promise.all([
      apiFetch<{ documents: DocumentRecord[] }>(`/api/matters/${matterId}/documents`),
      apiFetch<{ jobs: IngestionJob[] }>(`/api/matters/${matterId}/jobs`),
      apiFetch<{ webSources: WebSource[] }>(`/api/matters/${matterId}/web-sources`),
      apiFetch<{ conversations: Conversation[] }>(
        `/api/matters/${matterId}/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`
      ),
      apiFetch<{ savedAnswers: SavedAnswer[] }>(`/api/matters/${matterId}/saved-answers`),
    ]);
    setDocuments(docsRes.documents);
    setJobs(jobsRes.jobs);
    setWebSources(webRes.webSources);
    setConversations(convRes.conversations);
    setSavedAnswers(savedRes.savedAnswers);
    setActiveConvId((prev) =>
      prev && convRes.conversations.some((c) => c.id === prev) ? prev : convRes.conversations[0]?.id || ''
    );
    setViewerDoc((prev) =>
      prev ? docsRes.documents.find((d) => d.id === prev.id) || null : null
    );
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshGeminiStatus();
    refreshMatters();
    refreshTemplates();
  }, [user, refreshGeminiStatus, refreshMatters, refreshTemplates]);

  useEffect(() => {
    if (!user || !activeMatterId) return;
    refreshMatterData(activeMatterId, historySearch);
  }, [user, activeMatterId, historySearch, refreshMatterData]);

  const handleAuthenticated = (authedUser: UserProfile) => {
    setUser(authedUser);
    setLanguage(authedUser.preferredLanguage || 'auto');
    setActiveNav('research');
  };

  const handleSignOut = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setMemoryToken(null);
    setUser(null);
    setMatters([]);
    setDocuments([]);
    setConversations([]);
    setViewerDoc(null);
    setViewerOpen(false);
  };

  const handleNewResearch = async () => {
    if (!activeMatter) return;
    const res = await apiFetch<{ conversation: Conversation }>(`/api/matters/${activeMatter.id}/conversations`, {
      method: 'POST',
      body: JSON.stringify({ title: 'New Research' }),
    });
    setConversations((prev) => [res.conversation, ...prev]);
    setActiveConvId(res.conversation.id);
    setActiveNav('research');
    setMobileMenuOpen(false);
  };

  const handleAsk = async (question: string, replaceFromMessageId?: string) => {
    if (!activeMatter) return;
    setSending(true);
    try {
      let targetConvId = activeConversation?.id;
      if (!targetConvId) {
        const created = await apiFetch<{ conversation: Conversation }>(
          `/api/matters/${activeMatter.id}/conversations`,
          { method: 'POST', body: JSON.stringify({ title: question.slice(0, 60) }) }
        );
        targetConvId = created.conversation.id;
        setConversations((prev) => [created.conversation, ...prev]);
        setActiveConvId(targetConvId);
      }

      const selectedDocIds = documents.filter((d) => d.selected).map((d) => d.id);
      const token = getMemoryToken();
      const res = await fetch(`/api/conversations/${targetConvId}/ask`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CaseleafAI',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          question,
          mode,
          language,
          modelId: user?.preferredModel,
          selectedDocIds,
          replaceFromMessageId,
        }),
      });
      const data = await res.json();
      if (data.conversation) {
        setConversations((prev) => {
          const exists = prev.some((c) => c.id === data.conversation.id);
          return exists
            ? prev.map((c) => (c.id === data.conversation.id ? data.conversation : c))
            : [data.conversation, ...prev];
        });
        setActiveConvId(data.conversation.id);
      }
    } finally {
      setSending(false);
    }
  };

  const handleCitationClick = (cit: Citation) => {
    const doc = documents.find((d) => d.id === cit.documentId) || null;
    setActiveCitation(cit);
    setViewerDoc(doc);
    setViewerOpen(true);
  };

  const handleInspectDocument = (doc: DocumentRecord) => {
    setActiveCitation(null);
    setViewerDoc(doc);
    setViewerOpen(true);
  };

  const handleSaveAnswer = async (question: string, message: ChatMessage) => {
    if (!activeMatter) return;
    await apiFetch(`/api/matters/${activeMatter.id}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        question,
        answer: message.content,
        citations: message.citations,
      }),
    });
    await refreshMatterData(activeMatter.id, historySearch);
  };

  const handleDeleteMessage = async (messageId: string) => {
    const res = await apiFetch<{ conversation: Conversation }>(`/api/messages/${messageId}`, {
      method: 'DELETE',
    });
    setConversations((prev) => prev.map((c) => (c.id === res.conversation.id ? res.conversation : c)));
  };

  const handleDeleteConversation = async (convId: string) => {
    await apiFetch(`/api/conversations/${convId}`, { method: 'DELETE' });
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== convId);
      if (activeConvId === convId) setActiveConvId(next[0]?.id || '');
      return next;
    });
  };

  const handleUpdateProfile = async (
    patch: Partial<Pick<UserProfile, 'preferredLanguage' | 'preferredModel' | 'fullName'>>
  ) => {
    const res = await apiFetch<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    setUser(res.user);
    if (patch.preferredLanguage) setLanguage(patch.preferredLanguage);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#fafbf9] text-[#143528] font-display text-xl">
        Caseleaf AI
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  const sidebarContent = (
    <div className="h-full flex flex-col bg-[#143528] text-[#e6ede8]">
      {/* Brand & collapse */}
      <div className="px-4 py-3.5 flex items-center justify-between border-b border-white/10">
        {!sidebarCollapsed && (
          <div className="font-display text-xl font-semibold tracking-tight text-white whitespace-nowrap">
            Caseleaf AI
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            if (mobileMenuOpen) setMobileMenuOpen(false);
            else setSidebarCollapsed((c) => !c);
          }}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="p-1.5 text-[#c7d6ce] hover:text-white hover:bg-white/10 rounded"
        >
          {mobileMenuOpen ? (
            <X className="w-4 h-4" />
          ) : sidebarCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Matter Switcher */}
      {!sidebarCollapsed && (
        <div className="px-3 py-3 border-b border-white/10 space-y-1.5">
          <div className="text-[11px] text-[#a7bdb1] px-1">Active matter</div>
          <select
            aria-label="Active case"
            value={activeMatterId}
            onChange={(e) => {
              setActiveMatterId(e.target.value);
              setActiveConvId('');
              setViewerDoc(null);
              setActiveCitation(null);
            }}
            className="w-full px-2.5 py-2 text-xs bg-[#0d241b] border border-white/15 text-white truncate"
          >
            {matters.length === 0 ? (
              <option value="">No matters yet</option>
            ) : (
              matters.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))
            )}
          </select>
        </div>
      )}

      {/* Primary Nav */}
      <nav className="px-2 py-3 space-y-0.5 border-b border-white/10">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveNav(item.id);
                setMobileMenuOpen(false);
              }}
              title={item.label}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#1f5741] text-white'
                  : 'text-[#cad8d0] hover:bg-white/10 hover:text-white'
              } ${sidebarCollapsed ? 'justify-center' : ''}`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Searchable Conversation History */}
      {!sidebarCollapsed && (
        <div className="flex-1 min-h-0 flex flex-col px-3 py-3 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] text-[#a7bdb1]">History</span>
            <button
              type="button"
              onClick={handleNewResearch}
              className="text-[11px] text-[#dfd2b0] hover:text-white font-medium"
            >
              + New
            </button>
          </div>
          <div className="relative">
            <Search className="w-3 h-3 text-[#91ab9d] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search chats…"
              className="w-full pl-7 pr-2 py-1.5 text-xs bg-[#0d241b] border border-white/15 text-white placeholder-[#8ca597]"
            />
          </div>
          <div className="flex-1 overflow-y-auto space-y-0.5 pr-1">
            {conversations.length === 0 ? (
              <div className="text-xs text-[#8ca597] px-1 py-2">No saved chats in this case.</div>
            ) : (
              conversations.map((conv) => (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded text-xs cursor-pointer ${
                    activeConvId === conv.id && activeNav === 'research'
                      ? 'bg-white/15 text-white'
                      : 'text-[#c7d6ce] hover:bg-white/10'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveConvId(conv.id);
                      setActiveNav('research');
                      setMobileMenuOpen(false);
                    }}
                    className="flex-1 text-left truncate"
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteConversation(conv.id)}
                    title="Delete chat"
                    className="opacity-0 group-hover:opacity-100 text-[#b0c5b9] hover:text-white shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* User & Sign out */}
      <div className="px-3 py-3 border-t border-white/10 flex items-center justify-between gap-2">
        {!sidebarCollapsed && (
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
            <div className="text-[11px] text-[#a7bdb1] truncate">{user.isDemo ? 'Sample workspace' : user.email}</div>
          </div>
        )}
        <button
          type="button"
          onClick={handleSignOut}
          title="Sign out"
          className="p-2 text-[#c7d6ce] hover:text-white hover:bg-white/10 rounded shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#fafbf9]">
      {/* Desktop Sidebar */}
      <aside className={`hidden md:block shrink-0 h-full transition-none ${sidebarCollapsed ? 'w-16' : 'w-64'}`}>
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-64 h-full shrink-0">{sidebarContent}</div>
          <div className="flex-1 bg-[#0d241b]/45" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content + Right Source Viewer */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Contextual Workspace Header */}
        <header className="h-13 shrink-0 px-4 sm:px-6 bg-white border-b border-[#dde4df] flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 text-[#143528] hover:bg-[#f2f6f3] rounded"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-[#1c2722] truncate">
              {activeMatter ? activeMatter.title : 'No active case'}
            </div>
            <span className="hidden sm:inline text-xs text-[#66756d] whitespace-nowrap">
              · {NAV_ITEMS.find((n) => n.id === activeNav)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleNewResearch}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#184533] text-white hover:bg-[#113325] whitespace-nowrap"
            >
              New research
            </button>
            <button
              type="button"
              onClick={() => setViewerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-[#c8d2cb] text-[#1c2722] hover:bg-[#f2f6f3] whitespace-nowrap"
            >
              {viewerOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Source viewer</span>
            </button>
          </div>
        </header>

        {/* Active View Split */}
        <div className="flex-1 min-h-0 flex">
          <main className="flex-1 min-w-0 flex flex-col">
            {!activeMatter && activeNav !== 'cases' && activeNav !== 'settings' && activeNav !== 'templates' ? (
              <CasesView
                matters={matters}
                activeMatterId={activeMatterId}
                onSelectMatter={(id) => {
                  setActiveMatterId(id);
                  setActiveNav('research');
                }}
                onRefreshMatters={refreshMatters}
              />
            ) : activeNav === 'research' && activeMatter ? (
              <ResearchView
                matter={activeMatter}
                documents={documents}
                conversation={activeConversation}
                sending={sending}
                mode={mode}
                language={language}
                geminiAvailable={Boolean(geminiStatus?.available)}
                onModeChange={setMode}
                onLanguageChange={(l) => {
                  setLanguage(l);
                  handleUpdateProfile({ preferredLanguage: l });
                }}
                onAsk={handleAsk}
                onCitationClick={handleCitationClick}
                onSaveAnswer={handleSaveAnswer}
                onDeleteMessage={handleDeleteMessage}
                onOpenKnowledgeBase={() => setActiveNav('knowledge')}
              />
            ) : activeNav === 'knowledge' && activeMatter ? (
              <KnowledgeBaseView
                matter={activeMatter}
                documents={documents}
                jobs={jobs}
                onRefresh={() => refreshMatterData(activeMatter.id, historySearch)}
                onInspectDocument={handleInspectDocument}
              />
            ) : activeNav === 'cases' ? (
              <CasesView
                matters={matters}
                activeMatterId={activeMatterId}
                onSelectMatter={(id) => {
                  setActiveMatterId(id);
                  setActiveNav('research');
                }}
                onRefreshMatters={refreshMatters}
              />
            ) : activeNav === 'web' && activeMatter ? (
              <WebSourcesView
                matter={activeMatter}
                webSources={webSources}
                onRefreshAll={() => refreshMatterData(activeMatter.id, historySearch)}
              />
            ) : activeNav === 'saved' && activeMatter ? (
              <SavedAnswersView
                matter={activeMatter}
                savedAnswers={savedAnswers}
                onRefresh={() => refreshMatterData(activeMatter.id, historySearch)}
                onCitationClick={handleCitationClick}
              />
            ) : activeNav === 'reports' && activeMatter ? (
              <ReportsView
                matter={activeMatter}
                documents={documents}
                templates={templates}
                language={language}
                selectedModel={user.preferredModel}
                onCitationClick={handleCitationClick}
              />
            ) : activeNav === 'templates' ? (
              <TemplatesView
                templates={templates}
                onRefresh={refreshTemplates}
                onRunInResearch={(prompt) => {
                  setActiveNav('research');
                  handleAsk(prompt);
                }}
              />
            ) : (
              <SettingsView
                user={user}
                geminiStatus={geminiStatus}
                onRefreshGemini={refreshGeminiStatus}
                onUpdateProfile={handleUpdateProfile}
              />
            )}
          </main>

          {/* Right-hand Source Viewer */}
          {viewerOpen && (
            <aside className="hidden lg:block w-[420px] xl:w-[460px] shrink-0 h-full no-print">
              <SourceViewer
                document={viewerDoc}
                activeCitation={activeCitation}
                onClose={() => setViewerOpen(false)}
              />
            </aside>
          )}
        </div>
      </div>

      {/* Mobile / Tablet Source Viewer Overlay */}
      {viewerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex justify-end no-print">
          <div className="flex-1 bg-[#0d241b]/45" onClick={() => setViewerOpen(false)} />
          <div className="w-full max-w-md h-full bg-white shadow-xl">
            <SourceViewer
              document={viewerDoc}
              activeCitation={activeCitation}
              onClose={() => setViewerOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
