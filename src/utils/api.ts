import type {
  CreatorDashboard,
  CreatorDevice,
  CreatorParticipant,
  CreatorSpaceSummary,
  LeaderboardEntry,
  LocalImportSummary,
  PairingInspectResult,
  PairingStartResult,
  PairingStatusResult,
  Quiz,
  QuizCategory,
  QuizCoverKey,
  ServerAttemptResult,
  QuizAttempt,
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
  expectedRevision?: number;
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
  locale: "en" | "hi";
  isPublic: boolean;
  isClosed: boolean;
  isLocked: boolean;
  revision?: number;
  spaceOwned?: boolean;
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
  revision?: number;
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
  code?: string;
  data?: Record<string, unknown>;
  retryAfterSeconds?: number;
  constructor(
    status: number,
    message: string,
    code?: string,
    data?: Record<string, unknown>,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
    this.retryAfterSeconds = retryAfterSeconds;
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
    const code = typeof data["code"] === "string" ? data["code"] : undefined;
    const retryAfterHeader = response.headers.get("Retry-After");
    const retryAfterSeconds =
      retryAfterHeader && /^\d+$/.test(retryAfterHeader)
        ? Number(retryAfterHeader)
        : undefined;
    throw new ApiError(response.status, message, code, data, retryAfterSeconds);
  }
  return data as T;
}

async function requestJsonWithRateLimitRetry<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await requestJson<T>(url, init);
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        (error.status !== 429 && error.status !== 503) ||
        error.retryAfterSeconds === undefined ||
        attempt >= 4 ||
        error.retryAfterSeconds > 60
      ) {
        throw error;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(1, error.retryAfterSeconds!) * 1000),
      );
    }
  }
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
    locale: row.locale,
    isPublic: row.isPublic,
    isClosed: row.isClosed,
    isLocked: row.isLocked,
    revision: row.revision,
    spaceOwned: row.spaceOwned,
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
    locale: row.locale,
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
    locale: row.locale,
    isPublic: row.isPublic,
    isClosed: row.isClosed,
    isLocked: row.isLocked,
    revision: row.revision,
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

// --- Accountless Creator Space API ---

export async function apiGetCreatorSpace(): Promise<{
  authenticated: boolean;
  space: CreatorSpaceSummary | null;
}> {
  return requestJson("/api/creator-space");
}

export async function apiCreateCreatorSpace(payload: {
  deviceLabel?: string;
  defaultCreatorName?: string;
  locale?: "en" | "hi";
  defaultIsPublic?: boolean;
  turnstileToken?: string;
}): Promise<{ space: CreatorSpaceSummary; recoveryKey: string }> {
  return requestJson("/api/creator-space", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function apiUpdateSpacePreferences(payload: {
  expectedRevision: number;
  defaultCreatorName?: string | null;
  locale?: "en" | "hi";
  defaultIsPublic?: boolean;
  syncPersonalHistory?: boolean;
}): Promise<CreatorSpaceSummary> {
  const data = await requestJson<{ space: CreatorSpaceSummary }>(
    "/api/creator-space/preferences",
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return data.space;
}

export async function apiListSpaceQuizzes(): Promise<Quiz[]> {
  const data = await requestJson<{ quizzes: ApiQuizSummary[] }>(
    "/api/creator-space/quizzes",
  );
  return data.quizzes.map((q) => ({
    ...mapSummaryToQuiz(q),
    spaceOwned: true,
  }));
}

export async function apiListSpaceDevices(): Promise<CreatorDevice[]> {
  const data = await requestJson<{ devices: CreatorDevice[] }>(
    "/api/creator-space/devices",
  );
  return data.devices;
}

export async function apiRenameSpaceDevice(
  deviceId: string,
  label: string,
): Promise<CreatorDevice> {
  const data = await requestJson<{ device: CreatorDevice }>(
    `/api/creator-space/devices/${encodeURIComponent(deviceId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ label }),
    },
  );
  return data.device;
}

export async function apiRevokeSpaceDevice(
  deviceId: string,
): Promise<{ revoked: boolean; revokedSelf: boolean }> {
  return requestJson(
    `/api/creator-space/devices/${encodeURIComponent(deviceId)}/revoke`,
    { method: "POST" },
  );
}

export async function apiRevokeOtherSpaceDevices(): Promise<{
  revokedCount: number;
}> {
  return requestJson("/api/creator-space/devices/revoke-others", {
    method: "POST",
  });
}

export async function apiRevokeAllSpaceDevices(): Promise<{
  revokedCount: number;
}> {
  return requestJson("/api/creator-space/devices/revoke-all", {
    method: "POST",
    body: JSON.stringify({ confirm: true }),
  });
}

export async function apiStartDevicePairing(
  deviceLabel?: string,
): Promise<PairingStartResult> {
  return requestJson("/api/creator-space/pairings", {
    method: "POST",
    body: JSON.stringify(deviceLabel ? { deviceLabel } : {}),
  });
}

export async function apiPollDevicePairingStatus(
  pairingSecret: string,
): Promise<PairingStatusResult> {
  return requestJson("/api/creator-space/pairings/status", {
    method: "POST",
    body: JSON.stringify({ pairingSecret }),
  });
}

export async function apiInspectDevicePairing(payload: {
  qrPayload?: string;
  confirmationCode?: string;
}): Promise<PairingInspectResult> {
  const data = await requestJson<{ pairing: PairingInspectResult }>(
    "/api/creator-space/pairings/inspect",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return data.pairing;
}

export async function apiDecideDevicePairing(payload: {
  pairingId: string;
  confirmationCode: string;
  decision: "approve" | "reject";
}): Promise<{ status: "approved" | "rejected"; pairingId: string }> {
  return requestJson("/api/creator-space/pairings/decide", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function apiCompleteDevicePairing(
  pairingSecret: string,
): Promise<{ space: CreatorSpaceSummary; idempotentReplay: boolean }> {
  return requestJson("/api/creator-space/pairings/complete", {
    method: "POST",
    body: JSON.stringify({ pairingSecret }),
  });
}

export async function apiRotateSpaceRecoveryKey(): Promise<{
  recoveryKey: string;
  keyVersion: number;
}> {
  return requestJson("/api/creator-space/recovery/rotate", {
    method: "POST",
  });
}

export async function apiRecoverCreatorSpace(payload: {
  recoveryKey: string;
  deviceLabel?: string;
  turnstileToken?: string;
}): Promise<{ space: CreatorSpaceSummary }> {
  return requestJson("/api/creator-space/recovery/recover", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function apiClaimLegacyQuiz(payload: {
  slug: string;
  recoveryCode?: string;
  confirm: true;
}): Promise<{
  status: "claimed" | "already_claimed";
  quizId: string;
  slug: string;
  title: string;
  claimMethod: string;
}> {
  return requestJson("/api/creator-space/legacy-claims", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function apiImportLocalData(payload: {
  sourceKey: string;
  items: Array<{
    dedupKey: string;
    recordType:
      "creator_preference" | "legacy_quiz_claim_ref" | "participant_attempt";
    updatedAt?: string;
    payload: Record<string, unknown>;
  }>;
}): Promise<LocalImportSummary> {
  return requestJson("/api/creator-space/imports/local", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function apiSyncPersonalAttempts(
  attempts: QuizAttempt[],
): Promise<{ inserted: number; skipped: number }> {
  return requestJson("/api/creator-space/personal-history", {
    method: "POST",
    body: JSON.stringify({ attempts }),
  });
}

export async function apiListPersonalAttempts(
  afterSequence = 0,
  throughSequence?: number,
): Promise<{
  attempts: QuizAttempt[];
  nextCursor: number;
  hasMore: boolean;
  snapshotCursor: number;
}> {
  const params = new URLSearchParams({ after: String(afterSequence) });
  if (throughSequence !== undefined) {
    params.set("through", String(throughSequence));
  }
  return requestJsonWithRateLimitRetry(
    `/api/creator-space/personal-history?${params.toString()}`,
  );
}

export async function apiCreatorSpaceRestore<T>(
  payload: Record<string, unknown>,
): Promise<T> {
  return requestJsonWithRateLimitRetry<T>("/api/creator-space/restore", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface SupportReportInput {
  category:
    | "bug"
    | "creator_space"
    | "quiz_results"
    | "privacy_safety"
    | "suggestion"
    | "other";
  description: string;
  email?: string;
  turnstileToken?: string;
}

export interface SupportReportRecord {
  id: string;
  category: SupportReportInput["category"];
  description: string;
  email: string | null;
  status: "new" | "investigating" | "resolved" | "closed";
  createdAt: number;
  updatedAt: number;
}

export async function apiGetAdminSession(): Promise<{
  authenticated: boolean;
  configured: boolean;
}> {
  return requestJson<{ authenticated: boolean; configured: boolean }>(
    "/api/admin/session",
  );
}

export async function apiLoginAdmin(key: string): Promise<void> {
  await requestJson<{ authenticated: boolean }>("/api/admin/session", {
    method: "POST",
    body: JSON.stringify({ key }),
  });
}

export async function apiLogoutAdmin(): Promise<void> {
  await requestJson<{ authenticated: boolean }>("/api/admin/session", {
    method: "DELETE",
  });
}

export async function apiSubmitSupportReport(
  payload: SupportReportInput,
): Promise<{ reference: string }> {
  return requestJson<{ reference: string }>("/api/support/reports", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function apiListSupportReports(
  adminKey = "",
): Promise<SupportReportRecord[]> {
  const data = await requestJson<{ reports: SupportReportRecord[] }>(
    "/api/support/admin/reports",
    {
      ...(adminKey ? { headers: { Authorization: `Bearer ${adminKey}` } } : {}),
    },
  );
  return data.reports;
}

export async function apiUpdateSupportReport(
  adminKey: string,
  id: string,
  status: SupportReportRecord["status"],
): Promise<void> {
  await requestJson(`/api/support/admin/reports/${encodeURIComponent(id)}`, {
    method: "PATCH",
    ...(adminKey ? { headers: { Authorization: `Bearer ${adminKey}` } } : {}),
    body: JSON.stringify({ status }),
  });
}

export async function apiDeleteSupportReport(
  adminKey: string,
  id: string,
): Promise<void> {
  await requestJson(`/api/support/admin/reports/${encodeURIComponent(id)}`, {
    method: "DELETE",
    ...(adminKey ? { headers: { Authorization: `Bearer ${adminKey}` } } : {}),
  });
}
