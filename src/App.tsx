import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AppView,
  CreatorDashboard,
  CreatorSpaceSummary,
  Quiz,
  QuizAttempt,
} from "./types";
import { STARTER_QUIZZES } from "./data/starterQuizzes";
import {
  ApiError,
  apiGetAdminSession,
  apiCreateQuiz,
  apiDeleteQuiz,
  apiGetCreatorDashboard,
  apiGetCreatorSpace,
  apiGetPublicQuiz,
  apiListMyQuizzes,
  apiListPublicQuizzes,
  apiListPersonalAttempts,
  apiSyncPersonalAttempts,
  apiUpdateSpacePreferences,
  apiLogoutAllMyQuizzes,
  apiLogoutCreatorQuiz,
  apiRestoreDeletedQuiz,
  apiUnlockCreatorSession,
  apiUpdateQuiz,
  type CreateQuizRequestPayload,
  type UpdateQuizRequestPayload,
} from "./utils/api";
import {
  buildShareUrl,
  getManageFlagFromUrl,
  getQuizSlugFromUrl,
} from "./utils/share";
import {
  enqueuePersonalAttempts,
  loadAttempts,
  loadPersonalAttemptOutbox,
  loadPersonalHistorySyncCursor,
  loadSavedPlayerName,
  loadSpaceDisplayNameSyncState,
  removePersonalAttemptsFromOutbox,
  saveAttempts,
  savePlayerName,
  savePersonalHistorySyncCursor,
  saveSpaceDisplayNameSyncState,
} from "./utils/storage";
import { EN_COPY } from "./i18n/en";
import { Header } from "./components/Header";
import { DiscoverView } from "./components/DiscoverView";
import { CreateQuizView } from "./components/CreateQuizView";
import { PlayQuizView } from "./components/PlayQuizView";
import { LibraryView } from "./components/LibraryView";
import { CreatorSpaceView } from "./components/CreatorSpaceView";
import { CreatorDashboardView } from "./components/CreatorDashboardView";
import { LeaderboardView } from "./components/LeaderboardView";
import { RecoveryCodePanel } from "./components/RecoveryCodePanel";
import { Toast } from "./components/Toast";
import { SupportView } from "./components/SupportView";
import { AdminView } from "./components/AdminView";
import { FEATURE_AVAILABILITY } from "./shared/featureAvailability";

interface CreatedReceipt {
  quiz: Quiz;
  shareUrl: string;
  recoveryCode: string;
}

export function App() {
  const [publicQuizzes, setPublicQuizzes] = useState<Quiz[]>([]);
  const [myQuizzes, setMyQuizzes] = useState<Quiz[]>([]);
  const [isLoadingMyQuizzes, setIsLoadingMyQuizzes] = useState(false);
  const [myQuizzesError, setMyQuizzesError] = useState<string | null>(null);
  const [creatorSpace, setCreatorSpace] = useState<CreatorSpaceSummary | null>(
    null,
  );
  const [isLoadingSpace, setIsLoadingSpace] = useState(false);
  const [conflictQuiz, setConflictQuiz] = useState<Quiz | null>(null);

  const [attempts, setAttempts] = useState<QuizAttempt[]>(() => loadAttempts());
  const knownAttemptIdsRef = useRef(
    new Set(loadAttempts().map((attempt) => attempt.id)),
  );
  const attemptsRef = useRef<QuizAttempt[]>(loadAttempts());
  const [playerName, setPlayerName] = useState<string>(() =>
    loadSavedPlayerName(),
  );
  const [activeView, setActiveView] = useState<AppView>("discover");
  const [isAdminRoute, setIsAdminRoute] = useState(
    () =>
      window.location.pathname === "/admin" ||
      window.location.pathname.startsWith("/admin/"),
  );
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);
  const [isCheckingAdminSession, setIsCheckingAdminSession] = useState(true);
  const [isAdminConfigured, setIsAdminConfigured] = useState(false);
  const creatorSpaceEnabled =
    FEATURE_AVAILABILITY.creatorSpace.enabled || isAdminAuthenticated;
  const googleDriveEnabled =
    FEATURE_AVAILABILITY.googleDrive.enabled || isAdminAuthenticated;
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null);
  const [activeDashboard, setActiveDashboard] =
    useState<CreatorDashboard | null>(null);
  const [editingQuiz, setEditingQuiz] = useState<Quiz | null>(null);
  const [createdReceipt, setCreatedReceipt] = useState<CreatedReceipt | null>(
    null,
  );
  const [isSavingQuiz, setIsSavingQuiz] = useState(false);
  const [isDashboardBusy, setIsDashboardBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [isLoadingQuiz, setIsLoadingQuiz] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [leaderboardFilter, setLeaderboardFilter] = useState<string>("all");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2600);
  }, []);

  useEffect(() => {
    if (!isAdminRoute) {
      setIsCheckingAdminSession(false);
      return;
    }
    let active = true;
    setIsCheckingAdminSession(true);
    void apiGetAdminSession()
      .then((session) => {
        if (!active) return;
        setIsAdminAuthenticated(session.authenticated);
        setIsAdminConfigured(session.configured);
      })
      .catch(() => {
        if (!active) return;
        setIsAdminAuthenticated(false);
        setIsAdminConfigured(false);
      })
      .finally(() => {
        if (active) setIsCheckingAdminSession(false);
      });
    return () => {
      active = false;
    };
  }, [isAdminRoute]);

  useEffect(() => {
    const syncAdminRoute = () => {
      setIsAdminRoute(
        window.location.pathname === "/admin" ||
          window.location.pathname.startsWith("/admin/"),
      );
    };
    window.addEventListener("popstate", syncAdminRoute);
    return () => window.removeEventListener("popstate", syncAdminRoute);
  }, []);

  useEffect(() => {
    attemptsRef.current = attempts;
    saveAttempts(attempts);
  }, [attempts]);

  useEffect(() => {
    const handleOtherTabAttempts = (event: StorageEvent) => {
      if (event.key !== "friendcheck_attempts_v1" || !event.newValue) return;
      try {
        const parsed: unknown = JSON.parse(event.newValue);
        if (!Array.isArray(parsed)) return;
        const merged = new Map<string, QuizAttempt>();
        for (const attempt of attemptsRef.current) {
          merged.set(attempt.id, attempt);
        }
        let changed = false;
        for (const attempt of parsed as QuizAttempt[]) {
          if (!merged.has(attempt.id)) {
            merged.set(attempt.id, attempt);
            changed = true;
          }
        }
        if (changed) {
          const next = Array.from(merged.values()).sort(
            (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
          );
          attemptsRef.current = next;
          setAttempts(next);
          saveAttempts(next);
        }
      } catch {
        // Ignore malformed cross-tab storage events; the server remains authoritative.
      }
    };
    window.addEventListener("storage", handleOtherTabAttempts);
    return () => window.removeEventListener("storage", handleOtherTabAttempts);
  }, []);

  useEffect(() => {
    if (!creatorSpace) return;
    const remoteName = creatorSpace.preferences.defaultCreatorName;
    const marker = loadSpaceDisplayNameSyncState();
    if (!marker || marker.spaceId !== creatorSpace.id) {
      if (remoteName !== null) {
        setPlayerName(remoteName);
        savePlayerName(remoteName);
      }
      saveSpaceDisplayNameSyncState({
        spaceId: creatorSpace.id,
        value: remoteName,
      });
      return;
    }
    if (marker.value !== remoteName) {
      const nextName = remoteName ?? "";
      setPlayerName(nextName);
      savePlayerName(nextName);
      saveSpaceDisplayNameSyncState({
        spaceId: creatorSpace.id,
        value: remoteName,
      });
    }
  }, [creatorSpace?.id, creatorSpace?.preferences.defaultCreatorName]);

  const activeSpaceId = creatorSpace?.id;
  const personalHistorySyncEnabled =
    creatorSpace?.preferences.syncPersonalHistory ?? false;

  const syncPersonalHistory = useCallback(async () => {
    if (!activeSpaceId || !personalHistorySyncEnabled) return;
    try {
      let outbox = loadPersonalAttemptOutbox();
      while (outbox.length > 0) {
        const batch = outbox.slice(0, 25);
        await apiSyncPersonalAttempts(batch);
        removePersonalAttemptsFromOutbox(batch.map((attempt) => attempt.id));
        outbox = loadPersonalAttemptOutbox();
      }

      let cursor = loadPersonalHistorySyncCursor(activeSpaceId);
      let hasMore = true;
      while (hasMore) {
        const result = await apiListPersonalAttempts(cursor);
        if (result.attempts.length > 0) {
          const merged = new Map<string, QuizAttempt>();
          for (const attempt of attemptsRef.current) {
            merged.set(attempt.id, attempt);
          }
          for (const attempt of result.attempts) {
            merged.set(attempt.id, attempt);
            knownAttemptIdsRef.current.add(attempt.id);
          }
          const mergedAttempts = Array.from(merged.values()).sort(
            (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
          );
          if (!saveAttempts(mergedAttempts)) {
            throw new Error(
              "Could not persist synced personal history locally.",
            );
          }
          attemptsRef.current = mergedAttempts;
          setAttempts(mergedAttempts);
        }
        if (result.nextCursor > cursor) {
          cursor = result.nextCursor;
          savePersonalHistorySyncCursor(activeSpaceId, cursor);
        } else if (result.hasMore) {
          throw new Error("Personal history sync cursor did not advance.");
        }
        hasMore = result.hasMore;
      }
    } catch {
      // Keep local attempts and the outbox intact; retry on the next app activity.
    }
  }, [activeSpaceId, personalHistorySyncEnabled]);

  useEffect(() => {
    if (!creatorSpace) return;
    const newAttempts = attempts.filter(
      (attempt) => !knownAttemptIdsRef.current.has(attempt.id),
    );
    for (const attempt of newAttempts) {
      knownAttemptIdsRef.current.add(attempt.id);
    }
    if (
      newAttempts.length > 0 &&
      creatorSpace.preferences.syncPersonalHistory
    ) {
      enqueuePersonalAttempts(newAttempts);
      void syncPersonalHistory();
    }
  }, [attempts, creatorSpace, syncPersonalHistory]);

  useEffect(() => {
    if (!creatorSpace?.preferences.syncPersonalHistory) return;
    void syncPersonalHistory();
    const refreshWhenActive = () => {
      if (document.visibilityState === "visible") {
        void syncPersonalHistory();
      }
    };
    window.addEventListener("online", refreshWhenActive);
    document.addEventListener("visibilitychange", refreshWhenActive);
    return () => {
      window.removeEventListener("online", refreshWhenActive);
      document.removeEventListener("visibilitychange", refreshWhenActive);
    };
  }, [
    creatorSpace?.id,
    creatorSpace?.preferences.syncPersonalHistory,
    syncPersonalHistory,
  ]);

  const refreshPublicQuizzes = useCallback(async () => {
    try {
      const list = await apiListPublicQuizzes();
      setPublicQuizzes(list);
    } catch {
      // Keep starter packs visible if backend is temporarily unreachable
    }
  }, []);

  const refreshMyQuizzes = useCallback(async () => {
    setIsLoadingMyQuizzes(true);
    setMyQuizzesError(null);
    try {
      const list = await apiListMyQuizzes();
      setMyQuizzes(list);
    } catch (err) {
      setMyQuizzesError(
        err instanceof ApiError
          ? err.message
          : "Could not load your quizzes right now.",
      );
    } finally {
      setIsLoadingMyQuizzes(false);
    }
  }, []);

  const refreshCreatorSpace = useCallback(async () => {
    setIsLoadingSpace(true);
    try {
      const res = await apiGetCreatorSpace();
      setCreatorSpace(res.authenticated ? res.space : null);
    } catch {
      // Keep the non-Space quiz journey usable if Creator Space is unavailable.
      setCreatorSpace(null);
    } finally {
      setIsLoadingSpace(false);
    }
  }, []);

  useEffect(() => {
    void refreshPublicQuizzes();
    void refreshMyQuizzes();
    if (creatorSpaceEnabled) {
      void refreshCreatorSpace();
    }
  }, [
    refreshPublicQuizzes,
    refreshMyQuizzes,
    refreshCreatorSpace,
    creatorSpaceEnabled,
  ]);

  useEffect(() => {
    if (!creatorSpaceEnabled) return;
    const refreshSpaceWhenActive = () => {
      if (document.visibilityState === "visible") {
        // D1 is the shared authoritative store. Refresh the owned-quiz list as
        // well as the Space session so either linked device sees newer records.
        void refreshCreatorSpace();
        void refreshMyQuizzes();
      }
    };
    window.addEventListener("online", refreshSpaceWhenActive);
    document.addEventListener("visibilitychange", refreshSpaceWhenActive);
    return () => {
      window.removeEventListener("online", refreshSpaceWhenActive);
      document.removeEventListener("visibilitychange", refreshSpaceWhenActive);
    };
  }, [refreshCreatorSpace, refreshMyQuizzes, creatorSpaceEnabled]);

  const openQuizBySlug = useCallback(
    async (slugOrId: string, openManage = false) => {
      const starter = STARTER_QUIZZES.find((q) => q.id === slugOrId);
      if (starter) {
        setActiveQuiz(starter);
        setActiveView("play");
        return;
      }

      setIsLoadingQuiz(true);
      setLoadError(null);
      try {
        if (openManage) {
          try {
            const dashboard = await apiGetCreatorDashboard(slugOrId);
            setActiveDashboard(dashboard);
            setActiveView("dashboard");
            return;
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              setActiveView("library");
              showToast(
                "Enter your recovery code to open that quiz dashboard.",
              );
              return;
            }
            throw err;
          }
        }

        const quiz = await apiGetPublicQuiz(slugOrId);
        setActiveQuiz(quiz);
        setActiveView("play");
      } catch (err) {
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Could not load that quiz link.",
        );
      } finally {
        setIsLoadingQuiz(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    const slugOrId = getQuizSlugFromUrl();
    if (!slugOrId) return;
    void openQuizBySlug(slugOrId, getManageFlagFromUrl());
  }, [openQuizBySlug]);

  // Legacy /?quiz= links bypass Pages Functions to preserve Workers Free quota.
  // Inject a client-side noindex tag so crawlers prefer canonical /quizzes/:slug/.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const hasLegacyQuizParam = Boolean(getQuizSlugFromUrl());
    if (!hasLegacyQuizParam) return;
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="robots"][data-friendcheck-legacy]',
    );
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "robots";
      meta.content = "noindex, nofollow";
      meta.setAttribute("data-friendcheck-legacy", "true");
      document.head.appendChild(meta);
    }
    return () => {
      meta?.remove();
    };
  }, []);

  const discoverQuizzes = useMemo(
    () => [...publicQuizzes, ...STARTER_QUIZZES],
    [publicQuizzes],
  );

  // Include private owned quizzes and active played backend quiz in leaderboard filter
  const leaderboardQuizzes = useMemo(() => {
    const byId = new Map<string, Quiz>();
    for (const q of publicQuizzes) byId.set(q.id, q);
    for (const q of myQuizzes) byId.set(q.id, q);
    if (activeQuiz && activeQuiz.source === "backend") {
      byId.set(activeQuiz.id, activeQuiz);
    }
    for (const q of STARTER_QUIZZES) byId.set(q.id, q);
    return Array.from(byId.values());
  }, [publicQuizzes, myQuizzes, activeQuiz]);

  const handleNavigate = (view: AppView) => {
    if (view === "space" && !creatorSpaceEnabled) {
      showToast(FEATURE_AVAILABILITY.creatorSpace.reason);
      return;
    }
    setCreatedReceipt(null);
    setCreateError(null);
    setConflictQuiz(null);
    setLoadError(null);
    setActiveView(view);
    if (view !== "create") {
      setEditingQuiz(null);
    }
    if (view === "library") {
      void refreshMyQuizzes();
      if (creatorSpaceEnabled) {
        void refreshCreatorSpace();
      }
    }
    if (view === "space" && creatorSpaceEnabled) {
      void refreshCreatorSpace();
    }
    if (view === "discover") {
      void refreshPublicQuizzes();
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleStartCreate = () => {
    setCreatedReceipt(null);
    setCreateError(null);
    setEditingQuiz(null);
    setActiveView("create");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handlePlayQuiz = async (quiz: Quiz) => {
    setLoadError(null);
    setCreatedReceipt(null);

    if (quiz.source === "backend" && quiz.slug) {
      setIsLoadingQuiz(true);
      try {
        const freshPublic = await apiGetPublicQuiz(quiz.slug);
        setActiveQuiz(freshPublic);
        setActiveView("play");
      } catch (err) {
        showToast(
          err instanceof ApiError ? err.message : "Could not open quiz.",
        );
      } finally {
        setIsLoadingQuiz(false);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setActiveQuiz(quiz);
    setActiveView("play");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCopyLink = useCallback(
    (quiz: Quiz) => {
      const url = buildShareUrl(quiz);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(url)
          .then(() => showToast("Shareable link copied to clipboard"))
          .catch(() => showToast("Link ready — copy it from the address bar"));
      } else {
        showToast("Link ready — copy it from the address bar");
      }
    },
    [showToast],
  );

  const handleCreateQuiz = async (payload: CreateQuizRequestPayload) => {
    setIsSavingQuiz(true);
    setCreateError(null);
    try {
      const created = await apiCreateQuiz(payload);
      if (created.quiz.isPublic) {
        setPublicQuizzes((prev) => [created.quiz, ...prev]);
      }
      setMyQuizzes((prev) => [created.quiz, ...prev]);
      if (payload.creatorName && payload.creatorName !== "Anonymous") {
        setPlayerName(payload.creatorName);
        savePlayerName(payload.creatorName);
      }
      setCreatedReceipt(created);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setCreateError(
        err instanceof ApiError
          ? err.message
          : "Could not publish quiz. Please try again.",
      );
    } finally {
      setIsSavingQuiz(false);
    }
  };

  const handleOpenDashboard = async (quiz: Quiz) => {
    if (!quiz.slug) return;
    setIsLoadingQuiz(true);
    setLoadError(null);
    try {
      const dashboard = await apiGetCreatorDashboard(quiz.slug);
      setActiveDashboard(dashboard);
      setActiveView("dashboard");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        showToast(
          "Creator session expired. Unlock it below with your recovery code.",
        );
        void refreshMyQuizzes();
      } else {
        showToast(
          err instanceof ApiError ? err.message : "Could not load dashboard.",
        );
      }
    } finally {
      setIsLoadingQuiz(false);
    }
  };

  const handleUnlockAndManage = async (
    slug: string,
    recoveryCode: string,
    turnstileToken?: string,
  ) => {
    await apiUnlockCreatorSession(slug, recoveryCode, turnstileToken);
    const dashboard = await apiGetCreatorDashboard(slug);
    await refreshMyQuizzes();
    setActiveDashboard(dashboard);
    setActiveView("dashboard");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleRestoreDeletedQuiz = async (
    slug: string,
    recoveryCode: string,
    turnstileToken?: string,
  ) => {
    await apiRestoreDeletedQuiz(slug, recoveryCode, turnstileToken);
    await refreshMyQuizzes();
    void refreshPublicQuizzes();
    try {
      const dashboard = await apiGetCreatorDashboard(slug);
      setActiveDashboard(dashboard);
      setActiveView("dashboard");
      showToast("Quiz restored privately and closed. Reopen it when ready.");
    } catch {
      setActiveView("library");
      showToast(
        "Quiz restored. Open it from My Quizzes; it remains private and closed.",
      );
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleUpdateQuiz = async (
    slug: string,
    payload: UpdateQuizRequestPayload,
  ) => {
    setIsSavingQuiz(true);
    setCreateError(null);
    setConflictQuiz(null);
    try {
      await apiUpdateQuiz(slug, payload);
      const dashboard = await apiGetCreatorDashboard(slug);
      setActiveDashboard(dashboard);
      setEditingQuiz(null);
      void refreshPublicQuizzes();
      void refreshMyQuizzes();
      showToast("Quiz updated");
      setActiveView("dashboard");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === "REVISION_CONFLICT" &&
        err.data?.["serverQuiz"]
      ) {
        const raw = err.data["serverQuiz"] as {
          id: string;
          slug: string;
          title: string;
          description: string;
          category: Quiz["category"];
          creatorName: string;
          coverKey: Quiz["coverKey"] | null;
          isPublic: boolean;
          isClosed: boolean;
          isLocked: boolean;
          revision?: number;
          submissionCount: number;
          createdAt: string;
          updatedAt?: string;
          questions: Array<{
            id: string;
            prompt: string;
            options: string[];
            correctOptionIndex: number;
            note: string | null;
          }>;
        };
        setConflictQuiz({
          id: raw.id,
          slug: raw.slug,
          title: raw.title,
          description: raw.description,
          category: raw.category,
          creatorName: raw.creatorName,
          coverKey: raw.coverKey ?? undefined,
          isPublic: raw.isPublic,
          isClosed: raw.isClosed,
          isLocked: raw.isLocked,
          revision: raw.revision,
          submissionCount: raw.submissionCount,
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt,
          source: "backend",
          questions: raw.questions.map((q) => ({
            id: q.id,
            prompt: q.prompt,
            options: q.options,
            correctIndex: q.correctOptionIndex,
            note: q.note ?? undefined,
          })),
        });
      }
      setCreateError(
        err instanceof ApiError
          ? err.message
          : "Could not update quiz. Please try again.",
      );
    } finally {
      setIsSavingQuiz(false);
    }
  };

  const handleEditFromDashboard = (quiz: Quiz) => {
    setEditingQuiz(quiz);
    setCreateError(null);
    setActiveView("create");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleToggleClosed = async (quiz: Quiz) => {
    if (!quiz.slug) return;
    setIsDashboardBusy(true);
    try {
      const expectedRevision = quiz.revision;
      if (
        typeof expectedRevision !== "number" ||
        !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 1
      ) {
        const latest = await apiGetCreatorDashboard(quiz.slug);
        setActiveDashboard(latest);
        showToast("Quiz data refreshed. Try the change again.");
        return;
      }
      const nextClosed = !quiz.isClosed;
      await apiUpdateQuiz(quiz.slug, {
        isClosed: nextClosed,
        expectedRevision,
      });
      const dashboard = await apiGetCreatorDashboard(quiz.slug);
      setActiveDashboard(dashboard);
      void refreshMyQuizzes();
      void refreshPublicQuizzes();
      showToast(nextClosed ? "Quiz closed to new answers" : "Quiz reopened");
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "Could not update quiz status.",
      );
    } finally {
      setIsDashboardBusy(false);
    }
  };

  const handleTogglePublic = async (quiz: Quiz) => {
    if (!quiz.slug) return;
    setIsDashboardBusy(true);
    try {
      const expectedRevision = quiz.revision;
      if (
        typeof expectedRevision !== "number" ||
        !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 1
      ) {
        const latest = await apiGetCreatorDashboard(quiz.slug);
        setActiveDashboard(latest);
        showToast("Quiz data refreshed. Try the change again.");
        return;
      }
      const nextPublic = !quiz.isPublic;
      await apiUpdateQuiz(quiz.slug, {
        isPublic: nextPublic,
        expectedRevision,
      });
      const dashboard = await apiGetCreatorDashboard(quiz.slug);
      setActiveDashboard(dashboard);
      void refreshMyQuizzes();
      void refreshPublicQuizzes();
      showToast(
        nextPublic
          ? "Listed publicly on Discover"
          : "Switched to private link only",
      );
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "Could not change visibility.",
      );
    } finally {
      setIsDashboardBusy(false);
    }
  };

  const handleDeleteQuiz = async (quiz: Quiz) => {
    if (!quiz.slug) return;
    setIsDashboardBusy(true);
    try {
      await apiDeleteQuiz(quiz.slug);
      setActiveDashboard(null);
      setMyQuizzes((prev) => prev.filter((item) => item.slug !== quiz.slug));
      setPublicQuizzes((prev) =>
        prev.filter((item) => item.slug !== quiz.slug),
      );
      setActiveView("library");
      showToast(
        "Quiz deleted. It can be restored with its recovery code for 30 days.",
      );
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "Could not delete quiz.",
      );
    } finally {
      setIsDashboardBusy(false);
    }
  };

  const handleParticipantPageChange = async (page: number) => {
    const slug = activeDashboard?.quiz.slug;
    if (!slug) return;

    setIsDashboardBusy(true);
    try {
      const dashboard = await apiGetCreatorDashboard(slug, page);
      setActiveDashboard(dashboard);
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "Could not load participants.",
      );
    } finally {
      setIsDashboardBusy(false);
    }
  };

  const handleLogoutQuiz = async (quiz: Quiz) => {
    if (!quiz.slug) return;
    setIsDashboardBusy(true);
    try {
      await apiLogoutCreatorQuiz(quiz.slug);
      setActiveDashboard(null);
      await refreshMyQuizzes();
      setActiveView("library");
      showToast("Signed out from that quiz");
    } catch {
      showToast("Could not sign out right now.");
    } finally {
      setIsDashboardBusy(false);
    }
  };

  const handleSignOutAll = async () => {
    try {
      await apiLogoutAllMyQuizzes();
      setMyQuizzes([]);
      setActiveDashboard(null);
      showToast("Signed out of all quizzes in this browser");
    } catch {
      showToast("Could not sign out right now.");
    }
  };

  const handleSaveAttempt = useCallback(
    (attempt: QuizAttempt) => {
      const nextAttempts = [
        attempt,
        ...attemptsRef.current.filter((item) => item.id !== attempt.id),
      ];
      attemptsRef.current = nextAttempts;
      setAttempts(nextAttempts);
      const isGeneratedGuestName = /^Guest [0-9]{3}$/.test(attempt.playerName);
      if (!isGeneratedGuestName) {
        setPlayerName(attempt.playerName);
        savePlayerName(attempt.playerName);
      }
      if (
        creatorSpace &&
        !isGeneratedGuestName &&
        creatorSpace.preferences.defaultCreatorName !== attempt.playerName
      ) {
        void apiUpdateSpacePreferences({
          expectedRevision: creatorSpace.revision,
          defaultCreatorName: attempt.playerName,
        })
          .then(setCreatorSpace)
          .catch(() => {
            // A concurrent preference change wins; reload it rather than overwriting it.
            void refreshCreatorSpace();
          });
      }
      void refreshPublicQuizzes();
      void refreshMyQuizzes();
    },
    [creatorSpace, refreshCreatorSpace, refreshPublicQuizzes, refreshMyQuizzes],
  );

  const handleViewLeaderboard = (quiz: Quiz) => {
    setLeaderboardFilter(quiz.id);
    setActiveView("leaderboard");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (isAdminRoute) {
    return (
      <AdminView
        authenticated={isAdminAuthenticated}
        checkingSession={isCheckingAdminSession}
        configured={isAdminConfigured}
        onAuthenticatedChange={setIsAdminAuthenticated}
        onOpenCreatorSpace={() => {
          window.history.pushState({}, "", "/");
          setIsAdminRoute(false);
          handleNavigate("space");
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-paper)] text-[var(--color-ink)]">
      <Header
        creatorSpaceEnabled={creatorSpaceEnabled}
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
              if (action === "play") {
                void handlePlayQuiz(createdQuiz);
              } else {
                void handleOpenDashboard(createdQuiz);
              }
            }}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === "support" && (
          <SupportView />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === "discover" && (
          <DiscoverView
            quizzes={discoverQuizzes}
            attempts={attempts}
            onPlayQuiz={(q) => void handlePlayQuiz(q)}
            onOpenBySlug={(slug) => void openQuizBySlug(slug)}
            onCreateQuiz={handleStartCreate}
            onCopyLink={handleCopyLink}
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === "create" && (
          <CreateQuizView
            defaultCreatorName={
              creatorSpace?.preferences.defaultCreatorName || playerName
            }
            defaultIsPublic={creatorSpace?.preferences.defaultIsPublic ?? false}
            defaultLocale={creatorSpace?.preferences.locale ?? "en"}
            editingQuiz={editingQuiz}
            isSaving={isSavingQuiz}
            serverError={createError}
            conflictQuiz={conflictQuiz}
            onReloadConflictQuiz={(latest) => {
              setEditingQuiz(latest);
              setConflictQuiz(null);
              setCreateError(null);
            }}
            onCreateQuiz={(payload) => void handleCreateQuiz(payload)}
            onUpdateQuiz={(slug, payload) =>
              void handleUpdateQuiz(slug, payload)
            }
            onCancel={() =>
              handleNavigate(
                editingQuiz && activeDashboard
                  ? "dashboard"
                  : editingQuiz
                    ? "library"
                    : "discover",
              )
            }
          />
        )}

        {!isLoadingQuiz && !createdReceipt && activeView === "library" && (
          <LibraryView
            myQuizzes={myQuizzes}
            isLoading={isLoadingMyQuizzes}
            loadError={myQuizzesError}
            attempts={attempts}
            onCreate={handleStartCreate}
            onManage={(q) => void handleOpenDashboard(q)}
            onPlay={(q) => void handlePlayQuiz(q)}
            onUnlockAndManage={handleUnlockAndManage}
            onRestoreDeleted={handleRestoreDeletedQuiz}
            onSignOutAll={() => void handleSignOutAll()}
            onCopyLink={handleCopyLink}
            onOpenSpace={() => handleNavigate("space")}
            creatorSpaceUnavailableReason={
              creatorSpaceEnabled
                ? undefined
                : FEATURE_AVAILABILITY.creatorSpace.reason
            }
          />
        )}

        {!isLoadingQuiz &&
          !createdReceipt &&
          activeView === "space" &&
          (creatorSpaceEnabled ? (
            <CreatorSpaceView
              space={creatorSpace}
              isLoading={isLoadingSpace}
              onSpaceChanged={setCreatorSpace}
              onRefreshQuizzes={refreshMyQuizzes}
              onManageQuiz={(q) => void handleOpenDashboard(q)}
              onPlayQuiz={(q) => void handlePlayQuiz(q)}
              onCopyLink={handleCopyLink}
              onCreateQuiz={handleStartCreate}
              onToast={showToast}
              googleDriveAvailable={googleDriveEnabled}
              googleDriveUnavailableReason={
                FEATURE_AVAILABILITY.googleDrive.reason
              }
            />
          ) : (
            <section
              role="status"
              className="mx-auto my-10 max-w-2xl rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6"
            >
              <h1 className="font-display text-2xl font-bold">
                Creator Space is temporarily paused
              </h1>
              <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
                {FEATURE_AVAILABILITY.creatorSpace.reason}
              </p>
              <button
                type="button"
                onClick={() => handleNavigate("discover")}
                className="mt-5 rounded-lg bg-[var(--color-cobalt)] px-4 py-2 text-sm font-semibold text-[var(--color-on-cobalt)]"
              >
                Back to quizzes
              </button>
            </section>
          ))}

        {!isLoadingQuiz &&
          !createdReceipt &&
          activeView === "dashboard" &&
          activeDashboard && (
            <CreatorDashboardView
              dashboard={activeDashboard}
              isBusy={isDashboardBusy}
              onBack={() => handleNavigate("library")}
              onCopyLink={handleCopyLink}
              onEdit={handleEditFromDashboard}
              onToggleClosed={(q) => void handleToggleClosed(q)}
              onTogglePublic={(q) => void handleTogglePublic(q)}
              onDelete={(q) => void handleDeleteQuiz(q)}
              onLogout={(q) => void handleLogoutQuiz(q)}
              onParticipantPageChange={(page) =>
                void handleParticipantPageChange(page)
              }
            />
          )}

        {!isLoadingQuiz && !createdReceipt && activeView === "leaderboard" && (
          <LeaderboardView
            quizzes={leaderboardQuizzes}
            attempts={attempts}
            selectedQuizId={leaderboardFilter}
            onSelectQuizId={setLeaderboardFilter}
            onPlayQuiz={(q) => void handlePlayQuiz(q)}
          />
        )}

        {!isLoadingQuiz &&
          !createdReceipt &&
          activeView === "play" &&
          activeQuiz && (
            <PlayQuizView
              quiz={activeQuiz}
              defaultPlayerName={playerName}
              existingAttempts={attempts}
              onSaveAttempt={handleSaveAttempt}
              onExit={() => handleNavigate("discover")}
              onViewLeaderboard={handleViewLeaderboard}
              onCopyLink={handleCopyLink}
              onCreateQuiz={handleStartCreate}
            />
          )}
      </main>

      <footer className="border-t border-[var(--color-hairline)] bg-[var(--color-paper)]">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-3 px-4 py-6 text-xs text-[var(--color-muted)] sm:px-6">
          <div className="flex w-full flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <span>{EN_COPY.footer.tagline}</span>
            <div className="flex flex-wrap items-center gap-4">
              {isAdminAuthenticated && (
                <a
                  href="/admin"
                  className="font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
                >
                  Admin control centre
                </a>
              )}
              <a
                href="/admin"
                className="sr-only focus:not-sr-only focus:rounded-lg focus:bg-[var(--color-surface)] focus:px-3 focus:py-2 focus:font-semibold focus:text-[var(--color-cobalt)] focus:outline-2 focus:outline-offset-2 focus:outline-[var(--color-cobalt)]"
              >
                Site administration
              </a>
              <button
                type="button"
                onClick={() => handleNavigate("support")}
                className="font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
              >
                Help & Support
              </button>
              <a
                href="/privacy/"
                className="font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
              >
                Privacy Policy
              </a>
              <span>{EN_COPY.footer.note}</span>
            </div>
          </div>
          <details className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-3">
            <summary className="cursor-pointer font-semibold text-[var(--color-ink)]">
              Privacy and data retention
            </summary>
            <div className="mt-3 max-w-4xl space-y-3 text-xs leading-relaxed">
              <p>
                FriendCheck runs on Cloudflare Pages, Pages Functions, and a
                Cloudflare D1 (SQLite) database, and uses Cloudflare Turnstile
                to deter automated abuse when enabled. Quiz data includes
                titles, descriptions, creator display names, questions, answer
                choices, and private answer keys. Participant data can include a
                nickname or generated guest name, selected answers, score,
                completion time, and server-measured quiz duration. Anyone with
                a private quiz link can open that quiz and see its leaderboard,
                including participant names and scores. Individual answer picks,
                answer reviews, private notes, and answer keys are not exposed
                to private-link holders.
              </p>
              <p>
                Legacy per-quiz creator recovery codes are shown once and stored
                as salted PBKDF2-HMAC-SHA256 hashes (100,000 iterations). Legacy
                creator cookies last up to 7 days; participant cookies last up
                to 1 year. Creator Space is temporarily unavailable during
                launch while its production database setup and verification are
                completed. If enabled later, it will use separate HttpOnly
                device sessions and store device summaries, preferences, quiz
                ownership links, and recovery-key verifiers. Raw session tokens
                and recovery keys will not be stored in the database.
                FriendCheck processes Cloudflare edge-provided IP addresses
                (CF-Connecting-IP) and quiz identifiers in temporary rate-limit
                records to protect quiz creation, submissions, and recovery.
              </p>
              <p>
                This app does not require accounts, email addresses, or phone
                numbers. Your browser stores your chosen player name and local
                attempt history in local storage until you clear the site's
                browser data. Creator Space personal-history synchronization is
                not currently available. If enabled later, it will be optional
                and OFF by default. Turning it off will stop future transfers
                but will not erase history already synchronized. The app
                currently has no self-service control to erase synchronized
                personal history or close/delete a Creator Space.
              </p>
              <p>
                Active quizzes and their results remain stored until the creator
                deletes them. Deletion immediately hides the quiz and closes
                submissions. The creator can restore it using the quiz link or
                ID and original recovery code for 30 days; restored quizzes
                always return private and closed. If the original recovery code
                is lost, restoration is not possible. After 30 days, the
                recovery deadline is enforced strictly and expired quizzes plus
                linked records are permanently purged from the live D1 database
                in bounded background cleanup runs (opportunistically at most
                every 5 minutes during active API traffic).
              </p>
              <p>
                Support report submission and the support inbox are temporarily
                unavailable while the production database is prepared. If
                restored, reports will be stored in the app's database and
                accessible only through protected support administration.
              </p>
              <p>
                Deleting data from the live D1 database does not immediately
                erase historical snapshots in Cloudflare D1 Time Travel (7 days
                on the Free plan) or any manual SQL exports kept by the
                operator. Do not include passwords, financial details, or other
                sensitive personal information in quiz content.
              </p>
            </div>
          </details>
        </div>
      </footer>

      <Toast message={toastMessage} />
    </div>
  );
}

export default App;
