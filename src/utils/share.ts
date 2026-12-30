import type { Quiz } from '../types';

const MAX_SHARED_PAYLOAD_BYTES = 16000;

interface CompactQuiz {
  i: string;
  t: string;
  d: string;
  c: Quiz['category'];
  a: string;
  ts: string;
  k?: Quiz['coverKey'];
  q: Array<{
    p: string;
    o: string[];
    r: number;
    n?: string;
  }>;
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLength));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildShareUrl(quiz: Quiz): string {
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  if (quiz.isStarter) {
    return `${baseUrl}?quiz=${encodeURIComponent(quiz.id)}`;
  }

  const compact: CompactQuiz = {
    i: quiz.id,
    t: quiz.title,
    d: quiz.description,
    c: quiz.category,
    a: quiz.creatorName,
    ts: quiz.createdAt,
    k: quiz.coverKey,
    q: quiz.questions.map((item) => ({
      p: item.prompt,
      o: item.options,
      r: item.correctIndex,
      ...(item.note ? { n: item.note } : {}),
    })),
  };

  const json = JSON.stringify(compact);
  if (json.length > MAX_SHARED_PAYLOAD_BYTES) {
    return `${baseUrl}?quiz=${encodeURIComponent(quiz.id)}`;
  }

  return `${baseUrl}?q=${toBase64Url(json)}`;
}

export function decodeSharedQuizFromUrl(): Quiz | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get('q');
    if (!encoded) return null;

    const raw = JSON.parse(fromBase64Url(encoded)) as Partial<CompactQuiz>;
    if (!raw || typeof raw.t !== 'string' || !Array.isArray(raw.q) || raw.q.length === 0) {
      return null;
    }

    const questions = raw.q
      .filter(
        (item) =>
          item &&
          typeof item.p === 'string' &&
          Array.isArray(item.o) &&
          item.o.length >= 2 &&
          typeof item.r === 'number' &&
          item.r >= 0 &&
          item.r < item.o.length,
      )
      .map((item, idx) => ({
        id: `shared-q-${idx}`,
        prompt: item.p,
        options: item.o.map((opt) => String(opt)),
        correctIndex: item.r,
        note: typeof item.n === 'string' ? item.n : undefined,
      }));

    if (questions.length === 0) return null;

    const allowedCategories: Quiz['category'][] = [
      'Friendship',
      'Habits',
      'Music',
      'Food',
      'Pop Culture',
    ];
    const category = allowedCategories.includes(raw.c as Quiz['category'])
      ? (raw.c as Quiz['category'])
      : 'Friendship';

    return {
      id: typeof raw.i === 'string' && raw.i.trim() ? raw.i : `shared-${Date.now()}`,
      title: raw.t,
      description: typeof raw.d === 'string' ? raw.d : 'A shared FriendCheck quiz.',
      category,
      creatorName: typeof raw.a === 'string' && raw.a.trim() ? raw.a : 'A friend',
      createdAt: typeof raw.ts === 'string' ? raw.ts : new Date().toISOString(),
      coverKey: raw.k,
      questions,
      isStarter: false,
    };
  } catch {
    return null;
  }
}

export function getStarterQuizIdFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('quiz');
  } catch {
    return null;
  }
}
