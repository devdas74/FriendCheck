import { useState } from 'react';
import { ArrowLeft, Check, Plus, Trash2 } from 'lucide-react';
import type { Quiz, QuizCategory, QuizQuestion } from '../types';
import { QUESTION_BANK, QUIZ_CATEGORIES } from '../data/starterQuizzes';

interface CreateQuizViewProps {
  defaultCreatorName: string;
  editingQuiz: Quiz | null;
  onSaveQuiz: (quiz: Quiz, openImmediately: boolean) => void;
  onCancel: () => void;
}

const COVER_KEYS: Array<NonNullable<Quiz['coverKey']>> = [
  'hero',
  'weekend',
  'music',
  'food',
];

function createBlankQuestion(): QuizQuestion {
  return {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    prompt: '',
    options: ['', '', '', ''],
    correctIndex: 0,
    note: '',
  };
}

export function CreateQuizView({
  defaultCreatorName,
  editingQuiz,
  onSaveQuiz,
  onCancel,
}: CreateQuizViewProps) {
  const [title, setTitle] = useState(editingQuiz?.title ?? '');
  const [description, setDescription] = useState(editingQuiz?.description ?? '');
  const [creatorName, setCreatorName] = useState(
    editingQuiz?.creatorName ?? defaultCreatorName,
  );
  const [category, setCategory] = useState<QuizCategory>(
    editingQuiz?.category ?? 'Friendship',
  );
  const [questions, setQuestions] = useState<QuizQuestion[]>(
    editingQuiz?.questions.length
      ? editingQuiz.questions.map((q) => ({ ...q, options: [...q.options] }))
      : [createBlankQuestion(), createBlankQuestion()],
  );
  const [error, setError] = useState<string | null>(null);

  const updateQuestion = (index: number, patch: Partial<QuizQuestion>) => {
    setQuestions((prev) =>
      prev.map((q, idx) => (idx === index ? { ...q, ...patch } : q)),
    );
  };

  const updateOption = (qIndex: number, optIndex: number, value: string) => {
    setQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const options = [...q.options];
        options[optIndex] = value;
        return { ...q, options };
      }),
    );
  };

  const addQuestion = () => {
    setQuestions((prev) => [...prev, createBlankQuestion()]);
  };

  const addFromBank = (bankItem: Omit<QuizQuestion, 'id'>) => {
    setQuestions((prev) => [
      ...prev,
      {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        prompt: bankItem.prompt,
        options: [...bankItem.options],
        correctIndex: bankItem.correctIndex,
        note: bankItem.note ?? '',
      },
    ]);
  };

  const removeQuestion = (index: number) => {
    if (questions.length <= 1) return;
    setQuestions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const buildValidatedQuiz = (): Quiz | null => {
    const cleanTitle = title.trim();
    const cleanCreator = creatorName.trim() || 'Anonymous';
    if (!cleanTitle) {
      setError('Give your quiz a title before saving.');
      return null;
    }

    const cleanedQuestions: QuizQuestion[] = [];
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      const prompt = q.prompt.trim();
      const nonEmptyOptions = q.options
        .map((opt, idx) => ({ text: opt.trim(), originalIndex: idx }))
        .filter((item) => item.text.length > 0);

      if (!prompt) {
        setError(`Question ${i + 1} needs a prompt.`);
        return null;
      }
      if (nonEmptyOptions.length < 2) {
        setError(`Question ${i + 1} needs at least two answer choices.`);
        return null;
      }

      const mappedCorrect = nonEmptyOptions.findIndex(
        (item) => item.originalIndex === q.correctIndex,
      );
      if (mappedCorrect === -1) {
        setError(`Select a filled-in correct answer for question ${i + 1}.`);
        return null;
      }

      cleanedQuestions.push({
        id: q.id,
        prompt,
        options: nonEmptyOptions.map((item) => item.text),
        correctIndex: mappedCorrect,
        note: q.note?.trim() || undefined,
      });
    }

    setError(null);
    const coverByCategory: Record<QuizCategory, NonNullable<Quiz['coverKey']>> = {
      Friendship: 'hero',
      Habits: 'weekend',
      Music: 'music',
      Food: 'food',
      'Pop Culture': COVER_KEYS[cleanedQuestions.length % COVER_KEYS.length],
    };

    return {
      id: editingQuiz?.id ?? `quiz-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle,
      description:
        description.trim() ||
        `A ${cleanedQuestions.length}-question ${category.toLowerCase()} quiz created by ${cleanCreator}.`,
      category,
      creatorName: cleanCreator,
      createdAt: editingQuiz?.createdAt ?? new Date().toISOString(),
      coverKey: editingQuiz?.coverKey ?? coverByCategory[category],
      questions: cleanedQuestions,
      isStarter: false,
    };
  };

  const handleSubmit = (openImmediately: boolean) => {
    const built = buildValidatedQuiz();
    if (!built) return;
    onSaveQuiz(built, openImmediately);
  };

  return (
    <div className="mx-auto max-w-3xl pb-16 pt-6 sm:pt-10">
      <div className="mb-6 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
      </div>

      <div className="space-y-8">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            {editingQuiz ? 'Edit Quiz' : 'Create a New Quiz'}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--color-muted)] sm:text-base">
            Add your questions, mark the right answers, and share the link with friends.
          </p>
        </div>

        <section className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="quiz-title"
                className="block text-sm font-medium text-[var(--color-ink)]"
              >
                Quiz title
              </label>
              <input
                id="quiz-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. How Well Do You Know Maya?"
                maxLength={72}
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[#8c8c85] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="creator-name"
                className="block text-sm font-medium text-[var(--color-ink)]"
              >
                Your name
              </label>
              <input
                id="creator-name"
                type="text"
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                placeholder="e.g. Maya"
                maxLength={32}
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[#8c8c85] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="quiz-desc"
                className="block text-sm font-medium text-[var(--color-ink)]"
              >
                Short description
              </label>
              <input
                id="quiz-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note shown before friends start"
                maxLength={140}
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[#8c8c85] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="quiz-category"
                className="block text-sm font-medium text-[var(--color-ink)]"
              >
                Category
              </label>
              <select
                id="quiz-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as QuizCategory)}
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
              >
                {QUIZ_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              Questions ({questions.length})
            </h2>
            <button
              type="button"
              onClick={addQuestion}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[#cfcfc7]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Question
            </button>
          </div>

          <div className="space-y-4">
            {questions.map((question, qIndex) => (
              <div
                key={question.id}
                className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5 sm:p-6"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-[var(--color-muted)] tabular-nums">
                    Question {qIndex + 1}
                  </span>
                  {questions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeQuestion(qIndex)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-crimson-ink)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </button>
                  )}
                </div>

                <input
                  type="text"
                  value={question.prompt}
                  onChange={(e) => updateQuestion(qIndex, { prompt: e.target.value })}
                  placeholder="Write your question..."
                  maxLength={140}
                  className="mt-2.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-ink)] placeholder:text-[#8c8c85] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
                />

                <p className="mt-4 text-xs text-[var(--color-muted)]">
                  Answer choices (click the button on the left to mark the correct answer)
                </p>

                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {question.options.map((opt, optIndex) => {
                    const isCorrect = question.correctIndex === optIndex;
                    return (
                      <div key={`${question.id}-opt-${optIndex}`} className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Mark option ${optIndex + 1} as correct`}
                          onClick={() => updateQuestion(qIndex, { correctIndex: optIndex })}
                          className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border text-xs font-semibold transition-colors ${
                            isCorrect
                              ? 'border-[var(--color-emerald-ink)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald-ink)]'
                              : 'border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-muted)] hover:border-[#b9b9b0]'
                          }`}
                        >
                          {isCorrect ? <Check className="h-4 w-4" aria-hidden="true" /> : optIndex + 1}
                        </button>
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) => updateOption(qIndex, optIndex, e.target.value)}
                          placeholder={`Option ${optIndex + 1}${optIndex >= 2 ? ' (optional)' : ''}`}
                          maxLength={80}
                          className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] placeholder:text-[#8c8c85] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
                        />
                      </div>
                    );
                  })}
                </div>

                <input
                  type="text"
                  value={question.note ?? ''}
                  onChange={(e) => updateQuestion(qIndex, { note: e.target.value })}
                  placeholder="Optional fun note revealed after friends answer"
                  maxLength={140}
                  className="mt-3 w-full rounded-lg border border-[var(--color-hairline)] bg-transparent px-3.5 py-2 text-xs text-[var(--color-ink)] placeholder:text-[#8c8c85] focus:border-[var(--color-cobalt)] focus:bg-white focus:outline-none"
                />
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3 border-t border-[var(--color-hairline)] pt-6">
          <p className="text-xs font-semibold text-[var(--color-muted)]">
            Need inspiration? Add a prompt from the question bank:
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {QUESTION_BANK.map((item) => (
              <button
                key={item.prompt}
                type="button"
                onClick={() => addFromBank(item)}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2.5 text-left text-xs font-medium text-[var(--color-ink)] transition-colors hover:border-[#cfcfc7]"
              >
                <span className="truncate">{item.prompt}</span>
                <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--color-cobalt)]" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-3 text-sm font-medium text-[var(--color-crimson-ink)]"
          >
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--color-hairline)] pt-6">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-medium text-[var(--color-muted)] transition-colors hover:bg-[#ecece7] hover:text-[var(--color-ink)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => handleSubmit(false)}
            className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--color-ink)] transition-colors hover:border-[#cfcfc7]"
          >
            {editingQuiz ? 'Save Changes' : 'Save to My Quizzes'}
          </button>
          <button
            type="button"
            onClick={() => handleSubmit(true)}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-cobalt-hover)]"
          >
            {editingQuiz ? 'Save & Preview' : 'Save & Share Link'}
          </button>
        </div>
      </div>
    </div>
  );
}
