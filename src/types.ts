export type QuizCategory =
  | 'Friendship'
  | 'Habits'
  | 'Music'
  | 'Food'
  | 'Pop Culture';

export type QuizCoverKey = 'hero' | 'weekend' | 'music' | 'food';

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex?: number;
  note?: string;
}

export interface Quiz {
  id: string;
  slug?: string;
  title: string;
  description: string;
  category: QuizCategory;
  creatorName: string;
  createdAt: string;
  questions: QuizQuestion[];
  questionCount?: number;
  submissionCount?: number;
  isLocked?: boolean;
  alreadySubmitted?: boolean;
  coverKey?: QuizCoverKey;
  isStarter?: boolean;
  source?: 'starter' | 'backend';
}

export interface QuizAttempt {
  id: string;
  quizId: string;
  quizTitle: string;
  playerName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  durationSeconds: number;
  answers: number[];
  completedAt: string;
}

export interface ServerAttemptBreakdownItem {
  questionId: string;
  prompt: string;
  options: string[];
  selectedOptionIndex: number;
  correctOptionIndex: number;
  isCorrect: boolean;
  note: string | null;
}

export interface ServerAttemptResult {
  attemptId: string;
  quizSlug: string;
  playerName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  durationSeconds: number;
  completedAt: string;
  breakdown: ServerAttemptBreakdownItem[];
}

export type AppView = 'discover' | 'create' | 'library' | 'leaderboard' | 'play';
