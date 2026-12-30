export type QuizCategory =
  | 'Friendship'
  | 'Habits'
  | 'Music'
  | 'Food'
  | 'Pop Culture';

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  note?: string;
}

export interface Quiz {
  id: string;
  title: string;
  description: string;
  category: QuizCategory;
  creatorName: string;
  createdAt: string;
  questions: QuizQuestion[];
  coverKey?: 'hero' | 'weekend' | 'music' | 'food';
  isStarter?: boolean;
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

export type AppView = 'discover' | 'create' | 'library' | 'leaderboard' | 'play';
