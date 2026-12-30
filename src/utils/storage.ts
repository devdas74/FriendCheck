import type { Quiz, QuizAttempt } from '../types';

const QUIZZES_KEY = 'friendcheck_quizzes_v1';
const ATTEMPTS_KEY = 'friendcheck_attempts_v1';
const PLAYER_NAME_KEY = 'friendcheck_player_name_v1';

export function loadCustomQuizzes(): Quiz[] {
  try {
    const raw = localStorage.getItem(QUIZZES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Quiz[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomQuizzes(quizzes: Quiz[]): void {
  try {
    localStorage.setItem(QUIZZES_KEY, JSON.stringify(quizzes));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadAttempts(): QuizAttempt[] {
  try {
    const raw = localStorage.getItem(ATTEMPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QuizAttempt[]) : [];
  } catch {
    return [];
  }
}

export function saveAttempts(attempts: QuizAttempt[]): void {
  try {
    localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadSavedPlayerName(): string {
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function savePlayerName(name: string): void {
  try {
    localStorage.setItem(PLAYER_NAME_KEY, name.trim());
  } catch {
    // Ignore storage errors
  }
}
