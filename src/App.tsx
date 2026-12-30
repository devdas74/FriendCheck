import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppView, Quiz, QuizAttempt } from './types';
import { STARTER_QUIZZES } from './data/starterQuizzes';
import {
  buildShareUrl,
  decodeSharedQuizFromUrl,
  getStarterQuizIdFromUrl,
} from './utils/share';
import {
  loadAttempts,
  loadCustomQuizzes,
  loadSavedPlayerName,
  saveAttempts,
  saveCustomQuizzes,
  savePlayerName,
} from './utils/storage';
import { Header } from './components/Header';
import { DiscoverView } from './components/DiscoverView';
import { CreateQuizView } from './components/CreateQuizView';
import { PlayQuizView } from './components/PlayQuizView';
import { LibraryView } from './components/LibraryView';
import { LeaderboardView } from './components/LeaderboardView';
import { Toast } from './components/Toast';

export function App() {
  const [customQuizzes, setCustomQuizzes] = useState<Quiz[]>(() => loadCustomQuizzes());
  const [attempts, setAttempts] = useState<QuizAttempt[]>(() => loadAttempts());
  const [playerName, setPlayerName] = useState<string>(() => loadSavedPlayerName());
  const [activeView, setActiveView] = useState<AppView>('discover');
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null);
  const [editingQuiz, setEditingQuiz] = useState<Quiz | null>(null);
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
    saveCustomQuizzes(customQuizzes);
  }, [customQuizzes]);

  useEffect(() => {
    saveAttempts(attempts);
  }, [attempts]);

  useEffect(() => {
    const sharedQuiz = decodeSharedQuizFromUrl();
    if (sharedQuiz) {
      setCustomQuizzes((prev) => {
        if (prev.some((q) => q.id === sharedQuiz.id)) return prev;
        return [sharedQuiz, ...prev];
      });
      setActiveQuiz(sharedQuiz);
      setActiveView('play');
      return;
    }

    const starterId = getStarterQuizIdFromUrl();
    if (starterId) {
      const found =
        STARTER_QUIZZES.find((q) => q.id === starterId) ??
        loadCustomQuizzes().find((q) => q.id === starterId);
      if (found) {
        setActiveQuiz(found);
        setActiveView('play');
      }
    }
  }, []);

  const allQuizzes = useMemo(
    () => [...customQuizzes, ...STARTER_QUIZZES],
    [customQuizzes],
  );

  const handleNavigate = (view: AppView) => {
    setActiveView(view);
    if (view !== 'create') {
      setEditingQuiz(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartCreate = () => {
    setEditingQuiz(null);
    setActiveView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePlayQuiz = (quiz: Quiz) => {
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

  const handleSaveQuiz = (quiz: Quiz, openImmediately: boolean) => {
    setCustomQuizzes((prev) => {
      const exists = prev.some((item) => item.id === quiz.id);
      if (exists) {
        return prev.map((item) => (item.id === quiz.id ? quiz : item));
      }
      return [quiz, ...prev];
    });
    if (quiz.creatorName && quiz.creatorName !== 'Anonymous') {
      setPlayerName(quiz.creatorName);
      savePlayerName(quiz.creatorName);
    }
    setEditingQuiz(null);

    if (openImmediately) {
      handleCopyLink(quiz);
      setActiveQuiz(quiz);
      setActiveView('play');
    } else {
      showToast('Quiz saved to My Quizzes');
      setActiveView('library');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteQuiz = (quizId: string) => {
    setCustomQuizzes((prev) => prev.filter((item) => item.id !== quizId));
    setAttempts((prev) => prev.filter((item) => item.quizId !== quizId));
    showToast('Quiz deleted');
  };

  const handleEditQuiz = (quiz: Quiz) => {
    setEditingQuiz(quiz);
    setActiveView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveAttempt = useCallback((attempt: QuizAttempt) => {
    setAttempts((prev) => [attempt, ...prev]);
    setPlayerName(attempt.playerName);
    savePlayerName(attempt.playerName);
  }, []);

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
        {activeView === 'discover' && (
          <DiscoverView
            quizzes={allQuizzes}
            attempts={attempts}
            onPlayQuiz={handlePlayQuiz}
            onCreateQuiz={handleStartCreate}
            onCopyLink={handleCopyLink}
          />
        )}

        {activeView === 'create' && (
          <CreateQuizView
            defaultCreatorName={playerName}
            editingQuiz={editingQuiz}
            onSaveQuiz={handleSaveQuiz}
            onCancel={() => handleNavigate(editingQuiz ? 'library' : 'discover')}
          />
        )}

        {activeView === 'library' && (
          <LibraryView
            customQuizzes={customQuizzes}
            attempts={attempts}
            onCreate={handleStartCreate}
            onPlay={handlePlayQuiz}
            onEdit={handleEditQuiz}
            onDelete={handleDeleteQuiz}
            onCopyLink={handleCopyLink}
          />
        )}

        {activeView === 'leaderboard' && (
          <LeaderboardView
            quizzes={allQuizzes}
            attempts={attempts}
            selectedQuizId={leaderboardFilter}
            onSelectQuizId={setLeaderboardFilter}
            onPlayQuiz={handlePlayQuiz}
          />
        )}

        {activeView === 'play' && activeQuiz && (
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
          <span>Quizzes and scores are saved locally in your browser.</span>
        </div>
      </footer>

      <Toast message={toastMessage} />
    </div>
  );
}

export default App;
