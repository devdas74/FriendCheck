import type { Quiz } from '../types';

export function buildShareUrl(quiz: Quiz): string {
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const identifier = quiz.slug ?? quiz.id;
  return `${baseUrl}?quiz=${encodeURIComponent(identifier)}`;
}

export function getQuizSlugFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('quiz');
  } catch {
    return null;
  }
}
