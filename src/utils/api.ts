import type {
  Quiz,
  QuizCategory,
  QuizCoverKey,
  ServerAttemptResult,
} from '../types';

export interface CreateQuizRequestPayload {
  title: string;
  description?: string;
  category: QuizCategory;
  creatorName: string;
  coverKey?: QuizCoverKey;
  locale?: 'en' | 'hi';
  questions: Array<{
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    note?: string;
  }>;
}

export interface UpdateQuizRequestPayload {
  title?: string;
  description?: string;
  category?: QuizCategory;
  creatorName?: string;
  coverKey?: QuizCoverKey;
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
  isLocked: boolean;
  questionCount: number;
  submissionCount: number;
  createdAt: string;
}

interface ApiPublicQuiz extends Omit<ApiQuizSummary, 'questionCount'> {
  questions: Array<{
    id: string;
    position: number;
    prompt: string;
    options: string[];
  }>;
  alreadySubmitted: boolean;
}

interface ApiCreatorQuiz extends Omit<ApiQuizSummary, 'questionCount'> {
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
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message =
      typeof data['error'] === 'string'
        ? data['error']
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
    coverKey: row.coverKey ?? undefined,
    isLocked: row.isLocked,
    questionCount: row.questionCount,
    submissionCount: row.submissionCount,
    questions: [],
    isStarter: false,
    source: 'backend',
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
    source: 'backend',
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
    coverKey: row.coverKey ?? undefined,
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
    source: 'backend',
  };
}

export async function apiListPublicQuizzes(): Promise<Quiz[]> {
  const data = await requestJson<{ quizzes: ApiQuizSummary[] }>('/api/quizzes');
  return data.quizzes.map(mapSummaryToQuiz);
}

export async function apiGetPublicQuiz(slug: string): Promise<Quiz> {
  const data = await requestJson<{ quiz: ApiPublicQuiz }>(
    `/api/quizzes/${encodeURIComponent(slug)}`,
  );
  return mapPublicQuizToQuiz(data.quiz);
}

export async function apiCreateQuiz(payload: CreateQuizRequestPayload): Promise<{
  quiz: Quiz;
  shareUrl: string;
  recoveryCode: string;
}> {
  const data = await requestJson<{
    quiz: ApiQuizSummary;
    sharePath: string;
    recoveryCode: string;
  }>('/api/quizzes', {
    method: 'POST',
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
): Promise<void> {
  await requestJson<{ authenticated: boolean }>(
    `/api/quizzes/${encodeURIComponent(slug)}/creator/session`,
    {
      method: 'POST',
      body: JSON.stringify({ recoveryCode }),
    },
  );
}

export async function apiGetCreatorQuiz(slug: string): Promise<Quiz> {
  const data = await requestJson<{ quiz: ApiCreatorQuiz }>(
    `/api/quizzes/${encodeURIComponent(slug)}/creator`,
  );
  return mapCreatorQuizToQuiz(data.quiz);
}

export async function apiUpdateQuiz(
  slug: string,
  payload: UpdateQuizRequestPayload,
): Promise<Quiz> {
  const data = await requestJson<{ quiz: ApiCreatorQuiz }>(
    `/api/quizzes/${encodeURIComponent(slug)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
  return mapCreatorQuizToQuiz(data.quiz);
}

export async function apiSubmitAttempt(
  slug: string,
  payload: {
    playerName?: string;
    durationSeconds: number;
    answers: Array<{ questionId: string; selectedOptionIndex: number }>;
  },
): Promise<ServerAttemptResult> {
  const data = await requestJson<{ result: ServerAttemptResult }>(
    `/api/quizzes/${encodeURIComponent(slug)}/attempts`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return data.result;
}
