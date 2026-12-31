import type {
  CreatorDashboard,
  CreatorParticipant,
  LeaderboardEntry,
  Quiz,
  QuizCategory,
  QuizCoverKey,
  ServerAttemptResult,
} from "../types";

export interface CreateQuizRequestPayload {
  title: string;
  description?: string;
  category: QuizCategory;
  creatorName: string;
  coverKey?: QuizCoverKey;
  locale?: "en" | "hi";
  isPublic?: boolean;
  questions: Array<{
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    note?: string;
  }>;
  turnstileToken?: string;
}

export interface UpdateQuizRequestPayload {
  title?: string;
  description?: string;
  category?: QuizCategory;
  creatorName?: string;
  coverKey?: QuizCoverKey;
  isPublic?: boolean;
  isClosed?: boolean;
  questions?: Array<{
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    note?: string;
  }>;
}

interface ApiQuizSummary {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: QuizCategory;
  creatorName: string;
  coverKey: QuizCoverKey | null;
  isPublic: boolean;
  isClosed: boolean;
  isLocked: boolean;
  questionCount: number;
  submissionCount: number;
  averagePercentage?: number | null;
  createdAt: string;
  updatedAt?: string;
}

interface ApiPublicQuiz extends Omit<ApiQuizSummary, "questionCount"> {
  questions: Array<{
    id: string;
    position: number;
    prompt: string;
    options: string[];
  }>;
  alreadySubmitted: boolean;
}

interface ApiCreatorQuiz extends Omit<ApiQuizSummary, "questionCount"> {
  questions: Array<{
    id: string;
    position: number;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    note: string | null;
  }>;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
  });

  const data = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  if (!response.ok) {
    const message =
      typeof data["error"] === "string"
        ? data["error"]
        : `Request failed (${response.status}).`;
    throw new ApiError(response.status, message);
  }
  return data as T;
}

function mapSummaryToQuiz(row: ApiQuizSummary): Quiz {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: row.category,
    creatorName: row.creatorName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    coverKey: row.coverKey ?? undefined,
    isPublic: row.isPublic,
    isClosed: row.isClosed,
    isLocked: row.isLocked,
    questionCount: row.questionCount,
    submissionCount: row.submissionCount,
    averagePercentage: row.averagePercentage ?? null,
    questions: [],
    isStarter: false,
    source: "backend",
  };
}

function mapPublicQuizToQuiz(row: ApiPublicQuiz): Quiz {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: row.category,
    creatorName: row.creatorName,
    createdAt: row.createdAt,
    coverKey: row.coverKey ?? undefined,
    isPublic: row.isPublic,
    isClosed: row.isClosed,
    isLocked: row.isLocked,
    questionCount: row.questions.length,
    submissionCount: row.submissionCount,
    alreadySubmitted: row.alreadySubmitted,
    questions: row.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
      // Explicitly omitted on public quiz loads
    })),
    isStarter: false,
    source: "backend",
  };
}

function mapCreatorQuizToQuiz(row: ApiCreatorQuiz): Quiz {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: row.category,
    creatorName: row.creatorName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    coverKey: row.coverKey ?? undefined,
    isPublic: row.isPublic,
    isClosed: row.isClosed,
    isLocked: row.isLocked,
    questionCount: row.questions.length,
    submissionCount: row.submissionCount,
    questions: row.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
      correctIndex: q.correctOptionIndex,
      note: q.note ?? undefined,
    })),
    isStarter: false,
    source: "backend",
  };
}

export async function apiListPublicQuizzes(): Promise<Quiz[]> {
  const data = await requestJson<{ quizzes: ApiQuizSummary[] }>("/api/quizzes");
  return data.quizzes.map(mapSummaryToQuiz);
}

export async function apiListMyQuizzes(): Promise<Quiz[]> {
  const data = await requestJson<{ quizzes: ApiQuizSummary[] }>(
    "/api/my-quizzes",
  );
  return data.quizzes.map(mapSummaryToQuiz);
}

export async function apiLogoutAllMyQuizzes(): Promise<void> {
  await requestJson<{ authenticated: boolean }>("/api/my-quizzes/logout", {
    method: "POST",
  });
}

export async function apiGetPublicQuiz(slug: string): Promise<Quiz> {
  const data = await requestJson<{ quiz: ApiPublicQuiz }>(
    `/api/quizzes/${encodeURIComponent(slug)}`,
  );
  return mapPublicQuizToQuiz(data.quiz);
}

export async function apiGetPublicLeaderboard(slug: string): Promise<{
  quiz: {
    id: string;
    slug: string;
    title: string;
    category: QuizCategory;
    creatorName: string;
    submissionCount: number;
  };
  entries: LeaderboardEntry[];
}> {
  return requestJson(`/api/quizzes/${encodeURIComponent(slug)}/leaderboard`);
}

export async function apiStartPlaySession(slug: string): Promise<{
  startedAt: string | null;
  alreadySubmitted: boolean;
  isClosed: boolean;
}> {
  return requestJson(`/api/quizzes/${encodeURIComponent(slug)}/play`, {
    method: "POST",
  });
}

export async function apiGetMyResult(
  slug: string,
): Promise<ServerAttemptResult> {
  const data = await requestJson<{ result: ServerAttemptResult }>(
    `/api/quizzes/${encodeURIComponent(slug)}/my-result`,
  );
  return data.result;
}

export async function apiCreateQuiz(
  payload: CreateQuizRequestPayload,
): Promise<{
  quiz: Quiz;
  shareUrl: string;
  recoveryCode: string;
}> {
  const data = await requestJson<{
    quiz: ApiQuizSummary;
    sharePath: string;
    recoveryCode: string;
  }>("/api/quizzes", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return {
    quiz: mapSummaryToQuiz(data.quiz),
    shareUrl: `${window.location.origin}${data.sharePath}`,
    recoveryCode: data.recoveryCode,
  };
}

export async function apiUnlockCreatorSession(
  slug: string,
  recoveryCode: string,
  turnstileToken?: string,
): Promise<void> {
  await requestJson<{ authenticated: boolean }>(
    `/api/quizzes/${encodeURIComponent(slug)}/creator/session`,
    {
      method: "POST",
      body: JSON.stringify({
        recoveryCode,
        ...(turnstileToken ? { turnstileToken } : {}),
      }),
    },
  );
}

export async function apiRestoreDeletedQuiz(
  slug: string,
  recoveryCode: string,
  turnstileToken?: string,
): Promise<void> {
  await requestJson<{ restored: boolean }>(
    `/api/quizzes/${encodeURIComponent(slug)}/restore`,
    {
      method: "POST",
      body: JSON.stringify({
        recoveryCode,
        ...(turnstileToken ? { turnstileToken } : {}),
      }),
    },
  );
}

export async function apiLogoutCreatorQuiz(slug: string): Promise<void> {
  await requestJson<{ authenticated: boolean }>(
    `/api/quizzes/${encodeURIComponent(slug)}/creator/logout`,
    {
      method: "POST",
    },
  );
}

export async function apiGetCreatorQuiz(slug: string): Promise<Quiz> {
  const data = await requestJson<{ quiz: ApiCreatorQuiz }>(
    `/api/quizzes/${encodeURIComponent(slug)}/creator`,
  );
  return mapCreatorQuizToQuiz(data.quiz);
}

export async function apiGetCreatorDashboard(
  slug: string,
  page = 1,
): Promise<CreatorDashboard> {
  const data = await requestJson<{
    quiz: ApiCreatorQuiz;
    stats: CreatorDashboard["stats"];
    leaderboard: LeaderboardEntry[];
    participants: CreatorParticipant[];
    participantPagination: CreatorDashboard["participantPagination"];
  }>(`/api/quizzes/${encodeURIComponent(slug)}/dashboard?page=${page}`);
  return {
    quiz: mapCreatorQuizToQuiz(data.quiz),
    stats: data.stats,
    leaderboard: data.leaderboard,
    participants: data.participants,
    participantPagination: data.participantPagination,
  };
}

export async function apiUpdateQuiz(
  slug: string,
  payload: UpdateQuizRequestPayload,
): Promise<Quiz> {
  const data = await requestJson<{ quiz: ApiCreatorQuiz }>(
    `/api/quizzes/${encodeURIComponent(slug)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return mapCreatorQuizToQuiz(data.quiz);
}

export async function apiDeleteQuiz(slug: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(
    `/api/quizzes/${encodeURIComponent(slug)}`,
    {
      method: "DELETE",
    },
  );
}

export async function apiSubmitAttempt(
  slug: string,
  payload: {
    playerName?: string;
    answers: Array<{ questionId: string; selectedOptionIndex: number }>;
    turnstileToken?: string;
  },
): Promise<ServerAttemptResult> {
  const data = await requestJson<{ result: ServerAttemptResult }>(
    `/api/quizzes/${encodeURIComponent(slug)}/attempts`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return data.result;
}
