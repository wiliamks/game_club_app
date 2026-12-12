import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { NotificationToast } from './NotificationToast';
import { 
  Search, 
  ArrowUp, 
  ArrowDown, 
  Award, 
  Check, 
  TrendingUp, 
  Hourglass,
  X,
  GripVertical,
  Plus,
  Users,
  Gamepad2,
  Sparkles,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Trash2
} from 'lucide-react';

interface Session {
  id: number;
  name: string;
  max_nominations: number;
  phase: 'nomination' | 'voting' | 'closed';
}

interface Nomination {
  id: number;
  session_id: number;
  user_id: number;
  game_id: number;
  name: string;
  cover_url: string;
  summary: string;
}

interface IGDBGame {
  id: number;
  name: string;
  summary: string;
  cover_url: string;
  time_to_beat: string;
  release_date: string | null;
}

interface CandidateResult {
  rank: number;
  game_id: number;
  name: string;
  cover_url: string;
  points: number;
}

export const VotingView: React.FC = () => {
  const { user, apiFetch } = useAuth();
  const { t } = useLanguage();

  const [session, setSession] = useState<Session | null>(null);
  const [nominations, setNominations] = useState<Nomination[]>([]);
  const [myNominations, setMyNominations] = useState<Nomination[]>([]);
  const [loading, setLoading] = useState(true);
  const [removingNominationId, setRemovingNominationId] = useState<number | null>(null);

  // Search states (Nomination Phase)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<IGDBGame[]>([]);
  const [searching, setSearching] = useState(false);
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 7;

  // Voting preferences state (Voting Phase)
  const [preferences, setPreferences] = useState<Nomination[]>([]);
  const [submittedOrder, setSubmittedOrder] = useState<number[] | null>(null);
  const [submittingVote, setSubmittingVote] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const dragPreviewRef = useRef<HTMLElement | null>(null);
  const dragBlankRef = useRef<HTMLElement | null>(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });

  // Results state (Closed Phase)
  const [results, setResults] = useState<CandidateResult[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadSessionsList = async () => {
    try {
      setLoading(true);
      setError('');
      setSuccess('');
      
      let allSess = null;
      try {
        allSess = await apiFetch('/voting/sessions');
      } catch (e) {
        console.warn('New sessions API not available yet, falling back to active session:', e);
      }

      if (allSess && allSess.length > 0) {
        setSessions(allSess);
        await loadSessionDetails(allSess[0]);
      } else {
        // Fallback to active/latest session
        const sess = await apiFetch('/voting/session');
        if (sess) {
          setSession(sess);
          setSessions([sess]);
          await loadSessionDetails(sess);
        } else {
          setSession(null);
          setLoading(false);
        }
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load voting cycles');
      setLoading(false);
    }
  };

  const loadSessionDetails = async (sess: Session, showLoading = true) => {
    try {
      if (showLoading) setLoading(true);
      setSession(sess);
      setSubmittedOrder(null);

      // Load all nominations for this specific session ID
      const noms = await apiFetch(`/voting/nominations?session_id=${sess.id}`);
      setNominations(noms || []);

      if (sess.phase === 'nomination') {
        // Load my nominations
        const myNoms = await apiFetch(`/voting/nominations/me?session_id=${sess.id}`);
        setMyNominations(myNoms || []);
      } else if (sess.phase === 'voting') {
        // Initialize preferences with nominations list
        setPreferences(noms || []);
        
        // Check if already voted
        const existingVote = await apiFetch(`/voting/vote/me?session_id=${sess.id}`);
        if (existingVote) {
          try {
            const prefIds: number[] = JSON.parse(existingVote.preference);
            const ordered = prefIds.map(id => noms.find((n: Nomination) => n.game_id === id)).filter(Boolean) as Nomination[];
            const remainder = noms.filter((n: Nomination) => !prefIds.includes(n.game_id));
            const orderedPreferences = [...ordered, ...remainder];
            setPreferences(orderedPreferences);
            setSubmittedOrder(orderedPreferences.map((n) => n.game_id));
          } catch (err) {
            console.error('Failed to parse existing vote preferences:', err);
          }
        }
      } else if (sess.phase === 'closed') {
        // Load Borda Count results
        const resultsData = await apiFetch(`/voting/results?session_id=${sess.id}`);
        setResults(resultsData || []);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load details for this voting cycle');
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    loadSessionsList();
  }, []);

  // Keep the custom drag preview following the cursor.
  useEffect(() => {
    if (draggedIndex === null) return;

    const handleDocumentDragOver = (event: DragEvent) => {
      const preview = dragPreviewRef.current;
      if (!preview) return;
      preview.style.left = `${event.clientX - dragOffsetRef.current.x}px`;
      preview.style.top = `${event.clientY - dragOffsetRef.current.y}px`;
    };

    document.addEventListener('dragover', handleDocumentDragOver);
    return () => document.removeEventListener('dragover', handleDocumentDragOver);
  }, [draggedIndex]);

  // Handle live proxy search
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;

    try {
      setSearching(true);
      setError('');
      setCurrentPage(1);
      const data = await apiFetch(`/igdb/search?q=${encodeURIComponent(searchQuery)}`);
      setSearchResults(data || []);
    } catch (err: any) {
      setError(err.message || 'IGDB search failed');
    } finally {
      setSearching(false);
    }
  };

  // Nominate game
  const handleNominate = async (game: IGDBGame) => {
    setError('');
    setSuccess('');

    try {
      await apiFetch('/voting/nominations', {
        method: 'POST',
        body: JSON.stringify({ game_id: game.id }),
      });

      setSuccess(`Successfully nominated "${game.name}"!`);
      // Refresh nomination states without unmounting the search modal
      if (session) {
        await loadSessionDetails(session, false);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to nominate game');
    }
  };

  // Remove a nomination owned by the current user
  const handleRemoveNomination = async (nomination: Nomination) => {
    if (nomination.user_id !== user?.id) return;

    setError('');
    setSuccess('');
    setRemovingNominationId(nomination.id);

    try {
      await apiFetch(`/voting/nominations/${nomination.id}`, {
        method: 'DELETE',
      });

      setNominations((prev) => prev.filter((n) => n.id !== nomination.id));
      setMyNominations((prev) => prev.filter((n) => n.id !== nomination.id));
      setSuccess(t('voting.nominationRemoved'));
    } catch (err: any) {
      setError(err.message || 'Failed to remove nomination');
    } finally {
      setRemovingNominationId(null);
    }
  };

  // Preferential Vote ordering controls (Up/Down)
  const moveUp = (index: number) => {
    if (index === 0) return;
    const copy = [...preferences];
    const temp = copy[index - 1];
    copy[index - 1] = copy[index];
    copy[index] = temp;
    setPreferences(copy);
  };

  const moveDown = (index: number) => {
    if (index === preferences.length - 1) return;
    const copy = [...preferences];
    const temp = copy[index + 1];
    copy[index + 1] = copy[index];
    copy[index] = temp;
    setPreferences(copy);
  };

  const removeDragPreview = () => {
    dragPreviewRef.current?.remove();
    dragBlankRef.current?.remove();
    dragPreviewRef.current = null;
    dragBlankRef.current = null;
  };

  // Native HTML5 Drag and Drop handlers for smooth list reordering
  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', index.toString());

    // Render our own fixed-size preview instead of relying on the browser's
    // native drag image, which can be enlarged (notably in Firefox).
    removeDragPreview();
    const row = e.currentTarget as HTMLElement;
    const rect = row.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    dragOffsetRef.current = { x: offsetX, y: offsetY };

    const preview = row.cloneNode(true) as HTMLElement;
    preview.style.position = 'fixed';
    preview.style.top = `${e.clientY - offsetY}px`;
    preview.style.left = `${e.clientX - offsetX}px`;
    preview.style.width = `${rect.width}px`;
    preview.style.height = `${rect.height}px`;
    preview.style.margin = '0';
    preview.style.zIndex = '9999';
    preview.style.transform = 'none';
    preview.style.pointerEvents = 'none';
    document.body.appendChild(preview);
    dragPreviewRef.current = preview;

    // Hide the browser's native ghost with a transparent image.
    const blank = document.createElement('canvas');
    blank.width = 1;
    blank.height = 1;
    blank.style.position = 'fixed';
    blank.style.top = '-10000px';
    blank.style.left = '-10000px';
    document.body.appendChild(blank);
    dragBlankRef.current = blank;
    e.dataTransfer.setDragImage(blank, 0, 0);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;

    // Shift items dynamically as they are dragged over
    const copy = [...preferences];
    const itemToMove = copy[draggedIndex];
    copy.splice(draggedIndex, 1);
    copy.splice(index, 0, itemToMove);
    setDraggedIndex(index);
    setPreferences(copy);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    removeDragPreview();
  };

  // Submit ranked-choice vote
  const handleSubmitVote = async () => {
    setSubmittingVote(true);
    setError('');

    try {
      const prefIds = preferences.map((p) => p.game_id);
      await apiFetch('/voting/vote', {
        method: 'POST',
        body: JSON.stringify({ preference: prefIds }),
      });

      setSubmittedOrder(prefIds);
      setSuccess(t('voting.voteRecorded'));
    } catch (err: any) {
      setError(err.message || 'Failed to submit vote');
    } finally {
      setSubmittingVote(false);
    }
  };

  const preferenceIds = preferences.map((p) => p.game_id);
  const hasPreferenceChanges =
    submittedOrder === null ||
    submittedOrder.length !== preferenceIds.length ||
    submittedOrder.some((id, index) => id !== preferenceIds[index]);

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-400 font-bold text-sm animate-pulse">
        {t('voting.syncing')}
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <NotificationToast message={error} variant="error" onClose={() => setError('')} />
        <div className="p-8 text-center max-w-lg mx-auto py-16 space-y-4">
          <Hourglass className="w-16 h-16 mx-auto text-slate-300 dark:text-slate-700 animate-spin" />
          <h1 className="text-2xl font-black">{t('voting.noEvent')}</h1>
          <p className="text-slate-400 text-sm">{t('voting.nominationInstruction')}</p>
        </div>
      </>
    );
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6 sm:space-y-8 pb-16">
      <NotificationToast
        message={error || success}
        variant={error ? 'error' : 'success'}
        onClose={() => {
          setError('');
          setSuccess('');
        }}
      />

      {/* Voting Session History Selector */}
      {sessions.length > 1 && (
        <div className="flex items-center space-x-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2 shadow-sm w-fit">
          <span className="text-xs font-bold text-slate-400">{t('voting.selectCycle')}</span>
          <select
            value={session.id}
            onChange={(e) => {
              const selected = sessions.find((s) => s.id === Number(e.target.value));
              if (selected) {
                loadSessionDetails(selected);
              }
            }}
            className="bg-transparent border-none text-xs font-extrabold focus:ring-0 cursor-pointer p-0 pl-1 outline-none dark:bg-slate-900"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({t('voting.' + s.phase)})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Session Title Header (the nomination phase uses the hero banner instead) */}
      {session.phase !== 'nomination' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-6 gap-4">
          <div>
            <h1 className="text-3xl font-black tracking-tight">{session.name}</h1>
            <p className="text-slate-500 mt-1 capitalize">
              {session.phase === 'voting' && t('voting.votingPhase')}
              {session.phase === 'closed' && t('voting.closedPhase')}
            </p>
          </div>

          {/* Phase Indicator Badge */}
          <span className={`px-4 py-1.5 rounded-full text-xs font-black capitalize tracking-wider ${
            session.phase === 'voting' ? 'bg-indigo-500/10 text-indigo-500 border border-indigo-500/20' :
            'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
          }`}>
            {t('voting.' + session.phase)}
          </span>
        </div>
      )}

      {/* --- PHASE 1: NOMINATION PHASE --- */}
      {session.phase === 'nomination' && (
        <div className="space-y-6">
          {/* Nomination hero and progress */}
          <section className="relative overflow-hidden rounded-3xl border border-indigo-400/20 bg-gradient-to-br from-indigo-600 via-indigo-600 to-purple-700 p-6 sm:p-8 text-white shadow-xl shadow-indigo-950/10">
            <div aria-hidden="true" className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
            <div aria-hidden="true" className="absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-purple-300/20 blur-3xl" />

            <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-2xl">
                <div className="inline-flex items-center space-x-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-indigo-50">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t('voting.nominationPhase')}</span>
                </div>
                <h2 className="mt-4 text-2xl sm:text-3xl font-black tracking-tight">{session.name}</h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-indigo-100">{t('voting.nominateDesc')}</p>
              </div>

              <div className="w-full shrink-0 rounded-2xl border border-white/20 bg-white/10 p-4 backdrop-blur-sm lg:max-w-xs">
                <p className="text-xs font-bold text-indigo-50">
                  {t('voting.nominationLimit', { count: myNominations.length, max: session.max_nominations })}
                </p>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-950/20">
                  <div
                    className="h-full rounded-full bg-white transition-all duration-500"
                    style={{ width: `${session.max_nominations > 0 ? Math.min((myNominations.length / session.max_nominations) * 100, 100) : 0}%` }}
                  />
                </div>
                <button
                  onClick={() => {
                    setIsSearchModalOpen(true);
                    setSearchQuery('');
                    setSearchResults([]);
                    setCurrentPage(1);
                  }}
                  disabled={myNominations.length >= session.max_nominations}
                  className="mt-4 inline-flex w-full items-center justify-center space-x-2 rounded-xl bg-white px-5 py-3 text-xs font-black text-indigo-700 shadow-lg shadow-indigo-950/10 transition hover:bg-indigo-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{t('voting.search')}</span>
                  <Search className="h-4 w-4" />
                </button>
              </div>
            </div>
          </section>

          {/* Unified community nominations list */}
          <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-50 dark:bg-purple-950/30 text-purple-600 dark:text-purple-400">
                  <Users className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-black">{t('voting.communityNoms')}</h3>
              </div>
              <span className="rounded-full bg-purple-50 dark:bg-purple-950/30 px-2.5 py-1 text-[11px] font-black text-purple-600 dark:text-purple-400">
                {nominations.length}
              </span>
            </div>

            {nominations.length > 0 ? (
              <div className="mt-5 grid max-h-[36rem] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
                {nominations.map((n) => {
                  const isOwnNomination = n.user_id === user?.id;
                  const isRemoving = removingNominationId === n.id;

                  return (
                    <div
                      key={n.id}
                      className={`group flex min-w-0 items-center space-x-3 rounded-2xl border p-3 transition ${
                        isOwnNomination
                          ? 'border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/20 hover:border-indigo-300 dark:hover:border-indigo-800'
                          : 'border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 hover:border-purple-200 dark:hover:border-purple-900'
                      }`}
                    >
                      <img
                        src={n.cover_url || 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1r3d.jpg'}
                        alt={n.name}
                        className="h-16 w-12 shrink-0 rounded-lg object-cover shadow-sm"
                      />
                      <span className="min-w-0 flex-1 line-clamp-3 text-sm font-bold leading-tight">{n.name}</span>

                      {isOwnNomination && (
                        <button
                          type="button"
                          onClick={() => handleRemoveNomination(n)}
                          disabled={isRemoving}
                          title={t('voting.removeNomination')}
                          aria-label={`${t('voting.removeNomination')}: ${n.name}`}
                          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 opacity-100 transition hover:bg-red-100 dark:hover:bg-red-950/50 disabled:cursor-wait disabled:opacity-50 md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
                        >
                          {isRemoving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mt-5 flex min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 px-6 py-8 text-center">
                <Users className="h-8 w-8 text-slate-300 dark:text-slate-700" />
                <p className="mt-3 max-w-xs text-xs leading-relaxed text-slate-400">{t('voting.noNomsCycle')}</p>
              </div>
            )}
          </section>
        </div>
      )}

      {/* --- PHASE 2: PREFERENTIAL VOTING PHASE --- */}
      {session.phase === 'voting' && (
        <div className="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          <div className="flex items-center space-x-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <TrendingUp className="w-6 h-6 text-indigo-600" />
            <h2 className="text-lg font-bold">{t('voting.rankPreferences')}</h2>
          </div>

          <div className="space-y-6">
            <p className="text-xs text-slate-500 leading-relaxed">{t('voting.rankInstruction')}</p>

            <div className="space-y-2">
              {preferences.map((p, index) => (
                <div
                  key={p.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, index)}
                  onDragOver={(e) => handleDragOver(e, index)}
                  onDragEnd={handleDragEnd}
                  className={`flex select-none items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-950 rounded-xl shadow-sm transition cursor-grab active:cursor-grabbing ${
                    draggedIndex === index ? 'opacity-40 bg-indigo-50/10' : ''
                  }`}
                >
                  <div className="flex items-center space-x-3 min-w-0">
                    <div className="relative flex h-14 w-5 flex-shrink-0 items-center justify-center">
                      <span className="absolute top-0 text-[10px] font-black leading-none text-indigo-500">{index + 1}.</span>
                      <GripVertical className="h-4 w-4 text-slate-350 dark:text-slate-600 cursor-grab" />
                    </div>
                    <div
                      role="img"
                      aria-label={p.name}
                      style={{ backgroundImage: `url(${p.cover_url || 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1r3d.jpg'})` }}
                      className="h-14 w-10 flex-shrink-0 rounded bg-cover bg-center"
                    />
                    <span className="text-sm font-bold truncate">{p.name}</span>
                  </div>

                  <div className="flex items-center space-x-1 flex-shrink-0">
                    <button
                      onClick={() => moveUp(index)}
                      disabled={index === 0}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 text-slate-500"
                      title="Move Up"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => moveDown(index)}
                      disabled={index === preferences.length - 1}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 text-slate-500"
                      title="Move Down"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
              {preferences.length === 0 && (
                <p className="text-xs text-slate-400 italic text-center py-8">{t('voting.noNomsCycle')}</p>
              )}
            </div>

            {preferences.length > 0 && (
              <button
                onClick={handleSubmitVote}
                disabled={submittingVote || !hasPreferenceChanges}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl shadow-md transition disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submittingVote ? '...' : hasPreferenceChanges ? t('voting.submitVote') : t('voting.voteRegistered')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* --- PHASE 3: CLOSED RESULTS PHASE --- */}
      {session.phase === 'closed' && (
        <div className="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          <div className="flex items-center space-x-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <Award className="w-6 h-6 text-amber-500" />
            <h2 className="text-lg font-bold">{t('voting.resultsTitle')}</h2>
          </div>

          <div className="space-y-4">
            {results.map((r, index) => {
              const isWinner = index === 0;
              return (
                <div 
                  key={r.game_id} 
                  className={`flex items-center justify-between p-4 rounded-xl border transition shadow-sm ${
                    isWinner 
                      ? 'bg-amber-500/10 border-amber-500/20 ring-1 ring-amber-500/20' 
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-100 dark:border-slate-850'
                  }`}
                >
                  <div className="flex items-center space-x-4 min-w-0">
                    <span className={`text-base font-black w-6 text-center ${
                      index === 0 ? 'text-amber-500 text-xl' :
                      index === 1 ? 'text-slate-400' :
                      index === 2 ? 'text-amber-700' : 'text-slate-500'
                    }`}>
                      #{r.rank}
                    </span>
                    <img
                      src={r.cover_url || 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1r3d.jpg'}
                      alt={r.name}
                      className="w-10 h-14 rounded-lg object-cover shadow-sm flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <h4 className="text-sm font-black truncate">{r.name}</h4>
                      {isWinner && (
                        <span className="inline-flex items-center text-[9px] font-black tracking-wider text-amber-600 bg-amber-500/15 px-2 py-0.5 rounded mt-1.5 uppercase">
                          {t('voting.winner')} 🏆
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-right flex-shrink-0">
                    <span className="text-sm font-black text-indigo-600 dark:text-indigo-400">{r.points}</span>
                    <span className="text-[10px] text-slate-400 font-bold block mt-0.5">{t('voting.points')}</span>
                  </div>
                </div>
              );
            })}
            {results.length === 0 && (
              <p className="text-xs text-slate-400 italic text-center py-8">{t('voting.noVotesSubmitted')}</p>
            )}
          </div>
        </div>
      )}

      {/* --- GAME SEARCH MODAL --- */}
      {isSearchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-2 backdrop-blur-sm sm:p-6">
          <div className="flex h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl transition-colors sm:h-[85vh] sm:rounded-3xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 p-4 sm:px-6 sm:py-5">
              <div className="flex min-w-0 items-center space-x-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/20">
                  <Gamepad2 className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-base sm:text-lg font-black">{t('voting.nominateTitle')}</h2>
                  <p className="mt-0.5 truncate text-[10px] sm:text-[11px] font-bold text-slate-400">
                    {t('voting.nominationLimit', { count: myNominations.length, max: session.max_nominations })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setIsSearchModalOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Search Bar */}
            <form onSubmit={handleSearch} className="flex flex-col gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/40 p-4 sm:flex-row sm:px-6">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={t('voting.search')}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-3 pl-11 pr-4 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="inline-flex min-w-28 items-center justify-center space-x-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-bold text-white shadow-md shadow-indigo-500/20 transition hover:bg-indigo-700 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
              >
                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                <span>{t('voting.search')}</span>
              </button>
            </form>

            {/* Modal Results Body (Scrollable, 7 items per page) */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {searching || searchResults.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center px-6 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500">
                    {searching ? <Loader2 className="h-7 w-7 animate-spin text-indigo-500" /> : <Search className="h-7 w-7" />}
                  </div>
                  <p className="mt-4 max-w-sm text-sm font-bold leading-relaxed text-slate-500 dark:text-slate-400">
                    {searching ? t('voting.searchingDb') : searchQuery ? t('voting.noGamesFound') : t('voting.searchPrompt')}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {searchResults.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((game) => {
                    const isAlreadyNominated = nominations.some((n) => n.game_id === game.id);
                    return (
                      <article
                        key={game.id}
                        className={`flex flex-col gap-4 rounded-2xl border p-4 transition hover:shadow-md sm:flex-row sm:items-center ${
                          isAlreadyNominated
                            ? 'border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/20'
                            : 'border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 hover:border-indigo-200 dark:hover:border-indigo-900'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-start space-x-4">
                          <img
                            src={game.cover_url || 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1r3d.jpg'}
                            alt={game.name}
                            className="h-20 w-14 shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 object-cover shadow-sm"
                          />
                          <div className="min-w-0 flex-1">
                            <h4 className="truncate text-sm sm:text-base font-black text-slate-900 dark:text-white">{game.name}</h4>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-bold uppercase text-slate-400">
                              {game.release_date && (
                                <span>
                                  {t('games.released')}: {new Date(game.release_date).toLocaleDateString()}
                                </span>
                              )}
                              {game.time_to_beat && (
                                <>
                                  {game.release_date && <span>•</span>}
                                  <span className="flex items-center font-bold text-indigo-600 dark:text-indigo-400">
                                    🕒 {t('games.hours', { count: game.time_to_beat.replace(/ hours/i, '').trim() })}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{game.summary || 'No summary available.'}</p>
                          </div>
                        </div>
                        {isAlreadyNominated ? (
                          <span className="inline-flex w-full shrink-0 items-center justify-center space-x-2 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-100/70 dark:bg-indigo-900/30 px-4 py-2.5 text-xs font-black text-indigo-700 dark:text-indigo-300 sm:w-auto">
                            <Check className="h-4 w-4" />
                            <span>{t('voting.alreadyNominated')}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleNominate(game)}
                            disabled={myNominations.length >= session.max_nominations}
                            className="inline-flex w-full shrink-0 items-center justify-center space-x-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-black text-white shadow-md shadow-indigo-500/20 transition hover:bg-indigo-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
                          >
                            <Plus className="h-4 w-4" />
                            <span>{t('voting.nominateBtn')}</span>
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Pagination Footer */}
            {!searching && searchResults.length > 0 && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/40 p-4 sm:px-6">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                  className="inline-flex items-center space-x-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 sm:px-4 py-2 text-xs font-bold transition hover:border-indigo-300 hover:text-indigo-600 dark:hover:border-indigo-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>{t('voting.previous')}</span>
                </button>
                <span className="text-center text-[11px] sm:text-xs font-bold text-slate-400">
                  {t('voting.pageOf', { current: currentPage, total: Math.ceil(searchResults.length / pageSize) })}
                </span>
                <button
                  type="button"
                  disabled={currentPage === Math.ceil(searchResults.length / pageSize)}
                  onClick={() => setCurrentPage((p) => Math.min(p + 1, Math.ceil(searchResults.length / pageSize)))}
                  className="inline-flex items-center space-x-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 sm:px-4 py-2 text-xs font-bold transition hover:border-indigo-300 hover:text-indigo-600 dark:hover:border-indigo-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>{t('voting.next')}</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
};
