import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppView, Quiz, QuizAttempt } from './types';
import { STARTER_QUIZZES } from './data/starterQuizzes';
import {
  ApiError,
  apiCreateQuiz,
  apiGetCreatorQuiz,
  apiGetPublicQuiz,
  apiListPublicQuizzes,
  apiUnlockCreatorSession,
  apiUpdateQuiz,
  type CreateQuizRequestPayload,
  type UpdateQuizRequestPayload,
} from './utils/api';
import { buildShareUrl, getQuizSlugFromUrl } from './utils/share';
import {
  loadAttempts,
  loadSavedPlayerName,
  saveAttempts,
  savePlayerName,
} from './utils/storage';
import { Header } from './components/Header';
import { DiscoverView } from './components/DiscoverView';
import { CreateQuizView } from './components/CreateQuizView';
import { PlayQuizView } from './components/PlayQuizView';
import { LibraryView } from './components/LibraryView';
import { LeaderboardView } from './components/LeaderboardView';
import { RecoveryCodePanel } from './components/RecoveryCodePanel';
import { Toast } from './components/Toast';

interface CreatedReceipt {
  quiz: Quiz;
  shareUrl: string;
  recoveryCode: string;
}

export function App() {
  const [backendQuizzes, setBackendQuizzes] = useState<Quiz[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>(() => loadAttempts());
  const [playerName, setPlayerName] = useState<string>(() => loadSavedPlayerName());
  const [activeView, setActiveView] = useState<AppView>('discover');
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null);
  const [editingQuiz, setEditingQuiz] = useState<Quiz | null>(null);
  const [createdReceipt, setCreatedReceipt] = useState<CreatedReceipt | null>(null);
  const [isSavingQuiz, setIsSavingQuiz] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isLoadingQuiz, setIsLoadingQuiz] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [leaderboardFilter, setLeaderboardFilter] = useState<string>('all');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2400);
  }, []);

  useEffect(() => {
    saveAttempts(attempts);
  }, [attempts]);

  const refreshBackendQuizzes = useCallback(async () => {
    try {
      const list = await apiListPublicQuizzes();
      setBackendQuizzes(list);
    } catch {
      // Keep starter quizzes visible if backend is temporarily unreachable
    }
  }, []);

  useEffect(() => {
    void refreshBackendQuizzes();
  }, [refreshBackendQuizzes]);

  useEffect(() => {
    const slugOrId = getQuizSlugFromUrl();
    if (!slugOrId) return;

    const starter = STARTER_QUIZZES.find((q) => q.id === slugOrId);
    if (starter) {
      setActiveQuiz(starter);
      setActiveView('play');
      return;
    }

    setIsLoadingQuiz(true);
    setLoadError(null);
    apiGetPublicQuiz(slugOrId)
      .then((quiz) => {
        setActiveQuiz(quiz);
        setActiveView('play');
      })
      .catch((err) => {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : 'Could not load that quiz link.',
        );
      })
      .finally(() => {
        setIsLoadingQuiz(false);
      });
  }, []);

  const allQuizzes = useMemo(
    () => [...backendQuizzes, ...STARTER_QUIZZES],
    [backendQuizzes],
  );

  const handleNavigate = (view: AppView) => {
    setCreatedReceipt(null);
    setCreateError(null);
    setLoadError(null);
    setActiveView(view);
    if (view !== 'create') {
      setEditingQuiz(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartCreate = () => {
    setCreatedReceipt(null);
    setCreateError(null);
    setEditingQuiz(null);
    setActiveView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePlayQuiz = async (quiz: Quiz) => {
    setLoadError(null);
    setCreatedReceipt(null);

    if (quiz.source === 'backend' && quiz.slug) {
      setIsLoadingQuiz(true);
      try {
        const freshPublic = await apiGetPublicQuiz(quiz.slug);
        setActiveQuiz(freshPublic);
        setActiveView('play');
      } catch (err) {
        showToast(err instanceof ApiError ? err.message : 'Could not open quiz.');
      } finally {
        setIsLoadingQuiz(false);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setActiveQuiz(quiz);
    setActiveView('play');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCopyLink = useCallback(
    (quiz: Quiz) => {
      const url = buildShareUrl(quiz);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(url)
          .then(() => showToast('Shareable link copied to clipboard'))
          .catch(() => showToast('Link ready — copy it from the address bar'));
      } else {
        showToast('Link ready — copy it from the address bar');
      }
    },
    [showToast],
  );

  const handleCreateQuiz = async (payload: CreateQuizRequestPayload) => {
    setIsSavingQuiz(true);
    setCreateError(null);
    try {
      const created = await apiCreateQuiz(payload);
      setBackendQuizzes((prev) => [created.quiz, ...prev]);
      if (payload.creatorName && payload.creatorName !== 'Anonymous') {
        setPlayerName(payload.creatorName);
        savePlayerName(payload.creatorName);
      }
      setCreatedReceipt(created);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setCreateError(
        err instanceof ApiError ? err.message : 'Could not publish quiz. Please try again.',
      );
    } finally {
      setIsSavingQuiz(false);
    }
  };

  const handleUpdateQuiz = async (slug: string, payload: UpdateQuizRequestPayload) => {
    setIsSavingQuiz(true);
    setCreateError(null);
    try {
      const updated = await apiUpdateQuiz(slug, payload);
      setBackendQuizzes((prev) =>
        prev.map((q) => (q.slug === slug ? { ...q, ...updated, questions: [] } : q)),
      );
      setEditingQuiz(null);
      showToast('Quiz updated');
      setActiveView('library');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setCreateError(
        err instanceof ApiError ? err.message : 'Could not update quiz. Please try again.',
      );
    } finally {
      setIsSavingQuiz(false);
    }
  };

  const handleEditQuiz = async (quiz: Quiz) => {
    if (quiz.source !== 'backend' || !quiz.slug) {
      setEditingQuiz(quiz);
      setActiveView('create');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    try {
      const creatorQuiz = await apiGetCreatorQuiz(quiz.slug);
      setEditingQuiz(creatorQuiz);
      setCreateError(null);
      setActiveView('create');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        showToast('Enter your recovery code below to unlock editing for this quiz.');
      } else {
        showToast(err instanceof ApiError ? err.message : 'Could not load quiz for editing.');
      }
    }
  };

  const handleUnlockAndEdit = async (slug: string, recoveryCode: string) => {
    await apiUnlockCreatorSession(slug, recoveryCode);
    const creatorQuiz = await apiGetCreatorQuiz(slug);
    setEditingQuiz(creatorQuiz);
    setCreateError(null);
    setActiveView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteLocalQuiz = (quizId: string) => {
    setAttempts((prev) => prev.filter((item) => item.quizId !== quizId));
    showToast('Removed local quiz history');
  };

  const handleSaveAttempt = useCallback(
    (attempt: QuizAttempt) => {
      setAttempts((prev) => [attempt, ...prev]);
      setPlayerName(attempt.playerName);
      savePlayerName(attempt.playerName);
      void refreshBackendQuizzes();
    },
    [refreshBackendQuizzes],
  );

  const handleViewLeaderboard = (quizId: string) => {
    setLeaderboardFilter(quizId);
    setActiveView('leaderboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-paper)] text-[var(--color-ink)]">
      <Header
        activeView={activeView}
        onNavigate={handleNavigate}
        onStartCreate={handleStartCreate}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6">
        {loadError && (
          <div
            role="alert"
            className="mt-6 rounded-xl border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-3 text-sm font-medium text-[var(--color-crimson-ink)]"
          >
            {loadError}
          </div>
        )}

        {isLoadingQuiz && (
          <div className="py-12 text-center text-sm text-[var(--color-muted)]">
            Loading quiz...
          </div>
        )}

        {!isLoadingQuiz && createdReceipt && (
          <RecoveryCodePanel
            quiz={createdReceipt.quiz}
            shareUrl={createdReceipt.shareUrl}
            recoveryCode={createdReceipt.recoveryCode}
            onDone={(action) => {
              const createdQuiz = createdReceipt.quiz;
              setCreatedReceipt(null);
              if (action === 'play') {
                void handlePlayQuiz(createdQuiz);
              } else {
                setActiveView('library');
              }
            }}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === 'discover' && (
          <DiscoverView
            quizzes={allQuizzes}
            attempts={attempts}
            onPlayQuiz={(q) => void handlePlayQuiz(q)}
            onCreateQuiz={handleStartCreate}
            onCopyLink={handleCopyLink}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === 'create' && (
          <CreateQuizView
            defaultCreatorName={playerName}
            editingQuiz={editingQuiz}
            isSaving={isSavingQuiz}
            serverError={createError}
            onCreateQuiz={(payload) => void handleCreateQuiz(payload)}
            onUpdateQuiz={(slug, payload) => void handleUpdateQuiz(slug, payload)}
            onCancel={() => handleNavigate(editingQuiz ? 'library' : 'discover')}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === 'library' && (
          <LibraryView
            customQuizzes={backendQuizzes}
            attempts={attempts}
            onCreate={handleStartCreate}
            onPlay={(q) => void handlePlayQuiz(q)}
            onEdit={(q) => void handleEditQuiz(q)}
            onUnlockAndEdit={handleUnlockAndEdit}
            onDelete={handleDeleteLocalQuiz}
            onCopyLink={handleCopyLink}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === 'leaderboard' && (
          <LeaderboardView
            quizzes={allQuizzes}
            attempts={attempts}
            selectedQuizId={leaderboardFilter}
            onSelectQuizId={setLeaderboardFilter}
            onPlayQuiz={(q) => void handlePlayQuiz(q)}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === 'play' && activeQuiz && (
          <PlayQuizView
            quiz={activeQuiz}
            defaultPlayerName={playerName}
            existingAttempts={attempts}
            onSaveAttempt={handleSaveAttempt}
            onExit={() => handleNavigate('discover')}
            onViewLeaderboard={handleViewLeaderboard}
            onCopyLink={handleCopyLink}
          />
        )}
      </main>

      <footer className="border-t border-[var(--color-hairline)] bg-[var(--color-paper)]">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 py-6 text-xs text-[var(--color-muted)] sm:flex-row sm:items-center sm:px-6">
          <span>FriendCheck — Social quiz website</span>
          <span>Published quizzes are stored in PostgreSQL; starter packs run locally.</span>
        </div>
      </footer>

      <Toast message={toastMessage} />
    </div>
  );
}

export default App;
