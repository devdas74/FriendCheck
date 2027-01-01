import { useState } from "react";
import { ArrowLeft, Check, Lock, Plus, Trash2 } from "lucide-react";
import type { Quiz, QuizCategory, QuizQuestion } from "../types";
import { QUESTION_BANK, QUIZ_CATEGORIES } from "../data/starterQuizzes";
import type {
  CreateQuizRequestPayload,
  UpdateQuizRequestPayload,
} from "../utils/api";
import { TurnstileWidget, isTurnstileConfigured } from "./TurnstileWidget";

const DEFAULT_QUESTION_COUNT = 5;
const MAX_QUESTIONS = 10;

interface CreateQuizViewProps {
  defaultCreatorName: string;
  defaultIsPublic?: boolean;
  defaultLocale?: "en" | "hi";
  editingQuiz: Quiz | null;
  isSaving: boolean;
  serverError: string | null;
  conflictQuiz?: Quiz | null;
  onReloadConflictQuiz?: (quiz: Quiz) => void;
  onCreateQuiz: (payload: CreateQuizRequestPayload) => void;
  onUpdateQuiz: (slug: string, payload: UpdateQuizRequestPayload) => void;
  onCancel: () => void;
}

const COVER_KEYS: Array<NonNullable<Quiz["coverKey"]>> = [
  "hero",
  "weekend",
  "music",
  "food",
];

function createBlankQuestion(): QuizQuestion {
  return {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    prompt: "",
    options: ["", "", "", ""],
    correctIndex: 0,
    note: "",
  };
}

function createInitialQuestions(editingQuiz: Quiz | null): QuizQuestion[] {
  if (editingQuiz && editingQuiz.questions.length > 0) {
    return editingQuiz.questions.map((q) => {
      const padded = [...q.options];
      while (padded.length < 4) padded.push("");
      return {
        id: q.id,
        prompt: q.prompt,
        options: padded.slice(0, 4),
        correctIndex: q.correctIndex ?? 0,
        note: q.note ?? "",
      };
    });
  }
  return Array.from({ length: DEFAULT_QUESTION_COUNT }, () =>
    createBlankQuestion(),
  );
}

export function CreateQuizView({
  defaultCreatorName,
  defaultIsPublic = false,
  defaultLocale = "en",
  editingQuiz,
  isSaving,
  serverError,
  conflictQuiz,
  onReloadConflictQuiz,
  onCreateQuiz,
  onUpdateQuiz,
  onCancel,
}: CreateQuizViewProps) {
  const isLocked = Boolean(editingQuiz?.isLocked);
  const [title, setTitle] = useState(editingQuiz?.title ?? "");
  const [description, setDescription] = useState(
    editingQuiz?.description ?? "",
  );
  const [creatorName, setCreatorName] = useState(
    editingQuiz?.creatorName ?? defaultCreatorName,
  );
  const [category, setCategory] = useState<QuizCategory>(
    editingQuiz?.category ?? "Friendship",
  );
  const [isPublic, setIsPublic] = useState<boolean>(
    editingQuiz?.isPublic ?? defaultIsPublic,
  );
  const [questions, setQuestions] = useState<QuizQuestion[]>(() =>
    createInitialQuestions(editingQuiz),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingPayload, setPendingPayload] =
    useState<CreateQuizRequestPayload | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const turnstileEnabled = isTurnstileConfigured();

  const atQuestionCap = questions.length >= MAX_QUESTIONS;

  const updateQuestion = (index: number, patch: Partial<QuizQuestion>) => {
    if (isLocked) return;
    setQuestions((prev) =>
      prev.map((q, idx) => (idx === index ? { ...q, ...patch } : q)),
    );
  };

  const updateOption = (qIndex: number, optIndex: number, value: string) => {
    if (isLocked) return;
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
    if (isLocked || atQuestionCap) return;
    setQuestions((prev) => [...prev, createBlankQuestion()]);
  };

  const addFromBank = (bankItem: Omit<QuizQuestion, "id">) => {
    if (isLocked || atQuestionCap) return;
    setQuestions((prev) => {
      if (prev.length >= MAX_QUESTIONS) return prev;
      // Fill the first completely empty slot so creators starting with 5 blanks stay tidy
      const emptyIndex = prev.findIndex(
        (q) => !q.prompt.trim() && q.options.every((opt) => !opt.trim()),
      );
      const nextQuestion: QuizQuestion = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        prompt: bankItem.prompt,
        options: [...bankItem.options],
        correctIndex: bankItem.correctIndex ?? 0,
        note: bankItem.note ?? "",
      };
      if (emptyIndex !== -1) {
        return prev.map((q, idx) => (idx === emptyIndex ? nextQuestion : q));
      }
      return [...prev, nextQuestion];
    });
  };

  const removeQuestion = (index: number) => {
    if (isLocked || questions.length <= 1) return;
    setQuestions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const validateQuestions = () => {
    const cleanedQuestions: CreateQuizRequestPayload["questions"] = [];
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i];
      const prompt = q.prompt.trim();
      const nonEmptyOptions = q.options
        .map((opt, idx) => ({ text: opt.trim(), originalIndex: idx }))
        .filter((item) => item.text.length > 0);

      if (!prompt) {
        setValidationError(`Question ${i + 1} needs a prompt.`);
        return null;
      }
      if (nonEmptyOptions.length < 2) {
        setValidationError(
          `Question ${i + 1} needs at least two answer choices.`,
        );
        return null;
      }
      const mappedCorrect = nonEmptyOptions.findIndex(
        (item) => item.originalIndex === (q.correctIndex ?? 0),
      );
      if (mappedCorrect === -1) {
        setValidationError(
          `Select a filled-in correct answer for question ${i + 1}.`,
        );
        return null;
      }

      cleanedQuestions.push({
        prompt,
        options: nonEmptyOptions.map((item) => item.text),
        correctOptionIndex: mappedCorrect,
        ...(q.note?.trim() ? { note: q.note.trim() } : {}),
      });
    }
    return cleanedQuestions;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanCreator = creatorName.trim() || "Anonymous";
    if (!cleanTitle) {
      setValidationError("Give your quiz a title before saving.");
      return;
    }

    if (editingQuiz && editingQuiz.slug) {
      const revisionPatch =
        typeof editingQuiz.revision === "number"
          ? { expectedRevision: editingQuiz.revision }
          : {};
      if (isLocked) {
        setValidationError(null);
        onUpdateQuiz(editingQuiz.slug, {
          title: cleanTitle,
          description: description.trim(),
          category,
          creatorName: cleanCreator,
          isPublic,
          ...revisionPatch,
        });
        return;
      }

      const cleanedQuestions = validateQuestions();
      if (!cleanedQuestions) return;
      setValidationError(null);
      onUpdateQuiz(editingQuiz.slug, {
        title: cleanTitle,
        description: description.trim(),
        category,
        creatorName: cleanCreator,
        isPublic,
        questions: cleanedQuestions,
        ...revisionPatch,
      });
      return;
    }

    const cleanedQuestions = validateQuestions();
    if (!cleanedQuestions) return;
    setValidationError(null);

    const coverByCategory: Record<
      QuizCategory,
      NonNullable<Quiz["coverKey"]>
    > = {
      Friendship: "hero",
      Habits: "weekend",
      Music: "music",
      Food: "food",
      "Pop Culture": COVER_KEYS[cleanedQuestions.length % COVER_KEYS.length],
    };

    setPendingPayload({
      title: cleanTitle,
      ...(description.trim() ? { description: description.trim() } : {}),
      category,
      creatorName: cleanCreator,
      coverKey: coverByCategory[category],
      locale: defaultLocale,
      isPublic,
      questions: cleanedQuestions,
    });
    setShowPreview(true);
  };

  const displayedError = validationError ?? serverError;

  if (showPreview && pendingPayload) {
    return (
      <div className="mx-auto max-w-3xl space-y-6 pb-16 pt-6 sm:pt-10">
        <div>
          <button
            type="button"
            onClick={() => setShowPreview(false)}
            className="mb-5 inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to editing
          </button>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-cobalt)]">
            Private creator preview
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            Preview your quiz
          </h1>
          <p className="mt-1.5 text-sm text-[var(--color-muted)]">
            Check the presentation and answer key. Nothing has been published
            and no recovery code has been created.
          </p>
        </div>

        <section className="space-y-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6">
          <p className="text-xs font-semibold text-[var(--color-muted)]">
            {pendingPayload.category} · By {pendingPayload.creatorName}
          </p>
          <h2 className="font-display text-2xl font-bold text-[var(--color-ink)]">
            {pendingPayload.title}
          </h2>
          {pendingPayload.description && (
            <p className="text-sm leading-relaxed text-[var(--color-muted)]">
              {pendingPayload.description}
            </p>
          )}
          <p className="text-xs text-[var(--color-muted)]">
            {pendingPayload.isPublic
              ? "Will be listed on Discover"
              : "Private link only"}
          </p>
        </section>

        {pendingPayload.questions.map((question, index) => (
          <section
            key={index}
            className="space-y-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5 sm:p-6"
          >
            <p className="text-xs font-semibold text-[var(--color-muted)]">
              Question {index + 1} of {pendingPayload.questions.length}
            </p>
            <h3 className="font-semibold text-[var(--color-ink)]">
              {question.prompt}
            </h3>
            <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {question.options.map((option, optionIndex) => (
                <li
                  key={optionIndex}
                  className={`rounded-lg border px-3 py-2.5 text-sm ${optionIndex === question.correctOptionIndex ? "border-[var(--color-emerald-ink)] bg-[var(--color-emerald-soft)] font-semibold text-[var(--color-emerald-ink)]" : "border-[var(--color-hairline)] text-[var(--color-ink)]"}`}
                >
                  {option}
                  {optionIndex === question.correctOptionIndex && (
                    <span className="ml-2 text-xs">(Correct answer)</span>
                  )}
                </li>
              ))}
            </ol>
            {question.note && (
              <p className="text-xs text-[var(--color-muted)]">
                After-submission note: {question.note}
              </p>
            )}
          </section>
        ))}

        {displayedError && (
          <p
            role="alert"
            className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-3 text-sm font-medium text-[var(--color-crimson-ink)]"
          >
            {displayedError}
          </p>
        )}

        {turnstileEnabled && (
          <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-4">
            <p className="mb-2 text-xs font-medium text-[var(--color-muted)]">
              Complete the quick check below before publishing.
            </p>
            <TurnstileWidget
              action="create_quiz"
              resetKey={turnstileResetKey}
              onToken={setTurnstileToken}
            />
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--color-hairline)] pt-6">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => setShowPreview(false)}
            className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-medium text-[var(--color-muted)] hover:bg-[var(--color-hover-surface)] disabled:opacity-50"
          >
            Back to editing
          </button>
          <button
            type="button"
            disabled={isSaving || (turnstileEnabled && !turnstileToken)}
            onClick={() => {
              if (turnstileEnabled && !turnstileToken) {
                setValidationError(
                  "Complete the verification check before publishing.",
                );
                return;
              }
              setValidationError(null);
              onCreateQuiz({
                ...pendingPayload,
                ...(turnstileToken ? { turnstileToken } : {}),
              });
              if (turnstileEnabled) {
                setTurnstileResetKey((prev) => prev + 1);
              }
            }}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? "Publishing..." : "Confirm & Publish"}
          </button>
        </div>
      </div>
    );
  }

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

      <form onSubmit={handleSubmit} className="space-y-8">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            {editingQuiz ? "Edit Quiz" : "Create a New Quiz"}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--color-muted)] sm:text-base">
            {editingQuiz
              ? "Update your quiz details. Questions stay editable only until the first friend submits."
              : "Starts with 5 questions (up to 10 max). Mark the right answers and publish a private share link."}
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
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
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
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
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
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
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
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
              >
                {QUIZ_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 border-t border-[var(--color-hairline)] pt-4">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-cobalt)]"
            />
            <span className="text-sm leading-snug text-[var(--color-ink)]">
              <span className="font-medium">
                List this quiz publicly on Discover
              </span>
              <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                Off by default. When unchecked, only people with your share link
                can open it. It will always stay in your private My Quizzes
                list.
              </span>
            </span>
          </label>
        </section>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
                Questions
              </h2>
              <span className="text-xs font-medium text-[var(--color-muted)] tabular-nums">
                {questions.length} / {MAX_QUESTIONS}
              </span>
            </div>

            {!isLocked && (
              <button
                type="button"
                disabled={atQuestionCap}
                onClick={addQuestion}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {atQuestionCap ? "Maximum 10 reached" : "Add Question"}
              </button>
            )}
          </div>

          {isLocked && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-paper)] px-4 py-3 text-sm text-[var(--color-muted)]">
              <Lock
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-ink)]"
                aria-hidden="true"
              />
              <span>
                Questions and answer keys are locked because at least one friend
                has already submitted answers. You can still update the title,
                description, creator name, and category above.
              </span>
            </div>
          )}

          <div className="space-y-4">
            {questions.map((question, qIndex) => (
              <div
                key={question.id}
                className={`rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5 sm:p-6 ${
                  isLocked ? "opacity-80" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-[var(--color-muted)] tabular-nums">
                    Question {qIndex + 1}
                  </span>
                  {!isLocked && questions.length > 1 && (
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
                  aria-label={`Question ${qIndex + 1} prompt`}
                  disabled={isLocked}
                  value={question.prompt}
                  onChange={(e) =>
                    updateQuestion(qIndex, { prompt: e.target.value })
                  }
                  placeholder="Write your question..."
                  maxLength={140}
                  className="mt-2.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none disabled:cursor-not-allowed"
                />

                <p className="mt-4 text-xs text-[var(--color-muted)]">
                  Answer choices (click the button on the left to mark the
                  correct answer)
                </p>

                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {question.options.map((opt, optIndex) => {
                    const isCorrect = (question.correctIndex ?? 0) === optIndex;
                    return (
                      <div
                        key={`${question.id}-opt-${optIndex}`}
                        className="flex items-center gap-2"
                      >
                        <button
                          type="button"
                          disabled={isLocked}
                          aria-label={`Mark option ${optIndex + 1} as correct`}
                          onClick={() =>
                            updateQuestion(qIndex, { correctIndex: optIndex })
                          }
                          className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border text-xs font-semibold transition-colors disabled:cursor-not-allowed ${
                            isCorrect
                              ? "border-[var(--color-emerald-ink)] bg-[var(--color-emerald-soft)] text-[var(--color-emerald-ink)]"
                              : "border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-muted)] hover:border-[var(--color-hover-border)]"
                          }`}
                        >
                          {isCorrect ? (
                            <Check className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            optIndex + 1
                          )}
                        </button>
                        <input
                          type="text"
                          aria-label={`Question ${qIndex + 1} option ${optIndex + 1}`}
                          disabled={isLocked}
                          value={opt}
                          onChange={(e) =>
                            updateOption(qIndex, optIndex, e.target.value)
                          }
                          placeholder={`Option ${optIndex + 1}${optIndex >= 2 ? " (optional)" : ""}`}
                          maxLength={80}
                          className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none disabled:cursor-not-allowed"
                        />
                      </div>
                    );
                  })}
                </div>

                <input
                  type="text"
                  aria-label={`Question ${qIndex + 1} optional note`}
                  disabled={isLocked}
                  value={question.note ?? ""}
                  onChange={(e) =>
                    updateQuestion(qIndex, { note: e.target.value })
                  }
                  placeholder="Optional note revealed only after friends submit"
                  maxLength={140}
                  className="mt-3 w-full rounded-lg border border-[var(--color-hairline)] bg-transparent px-3.5 py-2 text-xs text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none disabled:cursor-not-allowed"
                />
              </div>
            ))}
          </div>
        </section>

        {!isLocked && (
          <section className="space-y-3 border-t border-[var(--color-hairline)] pt-6">
            <p className="text-xs font-semibold text-[var(--color-muted)]">
              Ready-made prompts (click to fill an empty slot or add up to 10):
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {QUESTION_BANK.map((item) => (
                <button
                  key={item.prompt}
                  type="button"
                  disabled={
                    atQuestionCap &&
                    !questions.some(
                      (q) =>
                        !q.prompt.trim() &&
                        q.options.every((opt) => !opt.trim()),
                    )
                  }
                  onClick={() => addFromBank(item)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2.5 text-left text-xs font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="truncate">{item.prompt}</span>
                  <Plus
                    className="h-3.5 w-3.5 shrink-0 text-[var(--color-cobalt)]"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </section>
        )}

        {displayedError && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-3 text-sm text-[var(--color-crimson-ink)]"
          >
            <p className="font-medium">{displayedError}</p>
            {conflictQuiz && onReloadConflictQuiz && (
              <button
                type="button"
                onClick={() => {
                  setTitle(conflictQuiz.title);
                  setDescription(conflictQuiz.description);
                  setCategory(conflictQuiz.category);
                  setCreatorName(conflictQuiz.creatorName);
                  setIsPublic(Boolean(conflictQuiz.isPublic));
                  setQuestions(createInitialQuestions(conflictQuiz));
                  setValidationError(null);
                  onReloadConflictQuiz(conflictQuiz);
                }}
                className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--color-ink)]"
              >
                Reload latest version
                {conflictQuiz.revision ? ` (rev ${conflictQuiz.revision})` : ""}
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--color-hairline)] pt-6">
          <button
            type="button"
            disabled={isSaving}
            onClick={onCancel}
            className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-hover-surface)] hover:text-[var(--color-ink)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving
              ? "Saving..."
              : editingQuiz
                ? "Save Changes"
                : "Preview Quiz"}
          </button>
        </div>
      </form>
    </div>
  );
}
