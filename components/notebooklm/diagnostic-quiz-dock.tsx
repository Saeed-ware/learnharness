"use client";

import { useCallback, useEffect, useState } from "react";
import {
	AlertTriangleIcon,
	CheckCircle2Icon,
	ClapperboardIcon,
	HelpCircleIcon,
	LayersIcon,
	RotateCcwIcon,
	WaypointsIcon,
	XCircleIcon,
} from "lucide-react";
import type {
	ConfidenceLevel,
	DiagnosticMasterySummary,
	DiagnosticQuizSubmissionItem,
	NotebookLMReinforcementKind,
	NotebookLMSessionState,
} from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import { notebookLMCopy } from "./i18n";

interface DiagnosticQuizDockProps {
	session: NotebookLMSessionState;
	onGraded: (next: NotebookLMSessionState, handedOff: boolean) => void;
	onReinforce: (kind: NotebookLMReinforcementKind, focusPrompt: string) => Promise<void>;
}

interface DraftAnswer {
	selectedOptionId: string | null;
	dontKnow: boolean;
	confidence: ConfidenceLevel;
	reasoning: string;
}

export function DiagnosticQuizDock({ session, onGraded, onReinforce }: DiagnosticQuizDockProps) {
	const copy = notebookLMCopy(session.language);
	const questions = session.quiz.questions ?? [];
	const [retaking, setRetaking] = useState(false);
	const [index, setIndex] = useState(0);
	const [drafts, setDrafts] = useState<Record<string, DraftAnswer>>({});
	const [submitting, setSubmitting] = useState(false);
	const [handingOff, setHandingOff] = useState(false);
	const [reinforcingKind, setReinforcingKind] = useState<NotebookLMReinforcementKind | null>(null);
	const [error, setError] = useState<string | null>(null);

	const showResults = Boolean(session.mastery) && !retaking;
	const current = questions[index];
	const currentDraft: DraftAnswer = current
		? (drafts[current.id] ?? { selectedOptionId: null, dontKnow: false, confidence: "medium", reasoning: "" })
		: { selectedOptionId: null, dontKnow: false, confidence: "medium", reasoning: "" };

	const updateCurrent = useCallback(
		(patch: Partial<DraftAnswer>) => {
			if (!current) return;
			setDrafts((prev) => ({
				...prev,
				[current.id]: {
					...(prev[current.id] ?? { selectedOptionId: null, dontKnow: false, confidence: "medium", reasoning: "" }),
					...patch,
				},
			}));
		},
		[current],
	);

	const isAnswered = (qId: string): boolean => {
		const d = drafts[qId];
		return Boolean(d && (d.dontKnow || d.selectedOptionId !== null));
	};

	const answeredCount = questions.filter((q) => isAnswered(q.id)).length;
	const canAdvance = current ? isAnswered(current.id) : false;

	const buildSubmissions = useCallback((): DiagnosticQuizSubmissionItem[] => {
		return questions.map((q) => {
			const d = drafts[q.id];
			return {
				questionId: q.id,
				selectedOptionId: d?.dontKnow ? null : (d?.selectedOptionId ?? null),
				dontKnow: d ? d.dontKnow || d.selectedOptionId === null : true,
				confidence: d?.dontKnow ? "low" : (d?.confidence ?? "medium"),
				...(d?.reasoning?.trim() ? { reasoning: d.reasoning.trim() } : {}),
			};
		});
	}, [questions, drafts]);

	const submitQuiz = useCallback(
		async (handoff: boolean) => {
			if (submitting || handingOff) return;
			if (handoff) setHandingOff(true);
			else setSubmitting(true);
			setError(null);
			try {
				const submissions = session.mastery && !retaking && session.quizSubmission?.length
					? session.quizSubmission
					: buildSubmissions();
				const res = await fetch(`/api/notebooklm/sessions/${encodeURIComponent(session.chatId)}/quiz`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ submissions, handoff }),
				});
				const data = (await res.json().catch(() => ({}))) as {
					state?: NotebookLMSessionState;
					handedOff?: boolean;
					error?: string;
				};
				if (!res.ok || !data.state) throw new Error(data.error ?? `Request failed (${res.status})`);
				setRetaking(false);
				onGraded(data.state, Boolean(data.handedOff));
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not submit quiz");
			} finally {
				setSubmitting(false);
				setHandingOff(false);
			}
		},
		[submitting, handingOff, session.mastery, session.quizSubmission, session.chatId, retaking, buildSubmissions, onGraded],
	);

	// Keyboard shortcuts during active quiz (ignoring inputs/textareas)
	useEffect(() => {
		if (showResults || !current) return;
		const onKey = (e: KeyboardEvent) => {
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === "TEXTAREA" || tag === "INPUT") return;
			const num = Number.parseInt(e.key, 10);
			if (num >= 1 && num <= current.options.length) {
				const opt = current.options[num - 1];
				if (opt) {
					e.preventDefault();
					updateCurrent({ selectedOptionId: opt.id, dontKnow: false });
				}
			} else if (e.key === "Enter" && canAdvance) {
				e.preventDefault();
				if (index < questions.length - 1) setIndex((i) => i + 1);
				else void submitQuiz(false);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [showResults, current, canAdvance, index, questions.length, updateCurrent, submitQuiz]);

	const triggerWeakSpotReinforcement = async (kind: NotebookLMReinforcementKind, mastery: DiagnosticMasterySummary) => {
		if (reinforcingKind) return;
		const weakConcepts = mastery.items
			.filter((item) => item.bucket === "gap" || item.bucket === "fragile")
			.map((item) => item.concept);
		const focusPrompt = weakConcepts.length > 0
			? `Focus specifically on repairing these weak concepts from "${session.topic}": ${weakConcepts.join("; ")}.`
			: `Deepen conceptual mastery of "${session.topic}" with edge-case applications.`;
		setReinforcingKind(kind);
		try {
			await onReinforce(kind, focusPrompt);
		} finally {
			setReinforcingKind(null);
		}
	};

	if (questions.length === 0) {
		return (
			<div dir={copy.dir} className="rounded-lg border border-border bg-background/60 p-4 font-prose text-sm text-muted-foreground">
				{copy.video.quizPreparingBadge}
			</div>
		);
	}

	// ── Mastery & Blind-Spot Matrix view ──────────────────────────────────────
	if (showResults && session.mastery) {
		const m = session.mastery;
		return (
			<div dir={copy.dir} data-testid="notebooklm-mastery-matrix" className="flex flex-col gap-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div>
						<h3 className="font-prose text-base font-semibold text-foreground">{copy.quiz.matrixTitle}</h3>
						<p className="font-ui text-xs text-muted-foreground">
							{m.correctCount}/{m.total} ({m.scorePercent}%)
						</p>
					</div>
					{session.stage === "handed_off" && (
						<span className="inline-flex items-center gap-1.5 rounded-sm border border-success/40 bg-success/10 px-2.5 py-1 font-ui text-xs text-success">
							<CheckCircle2Icon aria-hidden="true" className="size-3.5" />
							{copy.quiz.handedOffBadge}
						</span>
					)}
				</div>

				{/* 3 diagnostic buckets */}
				<div className="grid grid-cols-3 gap-2">
					<div className="rounded-lg border border-success/40 bg-success/5 p-3">
						<div className="flex items-center gap-1.5 font-ui text-xs text-success">
							<CheckCircle2Icon aria-hidden="true" className="size-3.5" />
							<span>{copy.quiz.masteredLabel}</span>
						</div>
						<p className="mt-1 font-ui text-2xl font-semibold tabular-nums text-foreground">{m.masteredCount}</p>
					</div>
					<div className="rounded-lg border border-warning/40 bg-warning/5 p-3">
						<div className="flex items-center gap-1.5 font-ui text-xs text-warning">
							<AlertTriangleIcon aria-hidden="true" className="size-3.5" />
							<span>{copy.quiz.fragileLabel}</span>
						</div>
						<p className="mt-1 font-ui text-2xl font-semibold tabular-nums text-foreground">{m.fragileCount}</p>
					</div>
					<div className="rounded-lg border border-error/40 bg-error/5 p-3">
						<div className="flex items-center gap-1.5 font-ui text-xs text-error">
							<XCircleIcon aria-hidden="true" className="size-3.5" />
							<span>{copy.quiz.gapLabel}</span>
						</div>
						<p className="mt-1 font-ui text-2xl font-semibold tabular-nums text-foreground">{m.gapCount}</p>
					</div>
				</div>

				{/* Per-concept breakdown */}
				<div className="flex max-h-72 flex-col gap-2 overflow-y-auto overscroll-contain pe-1">
					{m.items.map((item) => (
						<div
							key={item.questionId}
							className={cn(
								"rounded-lg border p-3",
								item.bucket === "mastered"
									? "border-border/70 bg-background/50"
									: item.bucket === "fragile"
										? "border-warning/40 bg-warning/5"
										: "border-error/40 bg-error/5",
							)}
						>
							<div className="flex items-start justify-between gap-2">
								<p dir="auto" className="font-prose text-sm font-medium text-foreground">{item.prompt}</p>
								<span
									className={cn(
										"shrink-0 rounded-sm px-1.5 py-0.5 font-ui text-[11px]",
										item.bucket === "mastered"
											? "bg-success/15 text-success"
											: item.bucket === "fragile"
												? "bg-warning/15 text-warning"
												: "bg-error/15 text-error",
									)}
								>
									{item.bucket === "mastered"
										? copy.quiz.masteredLabel
										: item.bucket === "fragile"
											? copy.quiz.fragileLabel
											: copy.quiz.gapLabel}
								</span>
							</div>
							<div className="mt-2 flex flex-col gap-1 font-prose text-xs text-muted-foreground">
								{!item.isCorrect && (
									<p dir="auto">
										<span className="font-medium text-error">{copy.quiz.yourAnswer}: </span>
										{item.dontKnow ? copy.quiz.dontKnow : (item.selectedText ?? "—")}
									</p>
								)}
								<p dir="auto">
									<span className="font-medium text-success">{copy.quiz.correctAnswer}: </span>
									{item.correctText}
								</p>
								{item.explanation && (
									<p dir="auto" className="mt-0.5 text-foreground/80">{item.explanation}</p>
								)}
							</div>
						</div>
					))}
				</div>

				{error && <p role="alert" className="text-xs text-error">{error}</p>}

				{/* Primary handoff + optional NotebookLM reinforcement */}
				<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
					<div className="flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							onClick={() => {
								setIndex(0);
								setRetaking(true);
							}}
							className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
						>
							<RotateCcwIcon aria-hidden="true" className="size-3.5" />
							{copy.quiz.retakeQuiz}
						</button>
						<button
							type="button"
							disabled={reinforcingKind !== null}
							onClick={() => void triggerWeakSpotReinforcement("flashcards", m)}
							className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{reinforcingKind === "flashcards" ? <BrailleSpinner className="size-3.5" /> : <LayersIcon aria-hidden="true" className="size-3.5" />}
							{copy.quiz.focusWeakFlashcards}
						</button>
						<button
							type="button"
							disabled={reinforcingKind !== null}
							onClick={() => void triggerWeakSpotReinforcement("video", m)}
							className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1.5 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{reinforcingKind === "video" ? <BrailleSpinner className="size-3.5" /> : <ClapperboardIcon aria-hidden="true" className="size-3.5" />}
							{copy.quiz.focusWeakVideo}
						</button>
					</div>

					{session.stage !== "handed_off" && (
						<button
							type="button"
							data-testid="notebooklm-handoff-btn"
							disabled={handingOff}
							onClick={() => void submitQuiz(true)}
							className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md bg-primary px-4 py-2 font-prose text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{handingOff ? <BrailleSpinner className="size-4" /> : <WaypointsIcon aria-hidden="true" className="size-4" />}
							{handingOff ? copy.quiz.handingOff : copy.quiz.handoffCta}
						</button>
					)}
				</div>
			</div>
		);
	}

	// ── Active Single-Question Diagnostic View ────────────────────────────────
	if (!current) return null;

	return (
		<div dir={copy.dir} data-testid="notebooklm-quiz-dock" className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h3 className="font-prose text-base font-semibold text-foreground">{copy.quiz.title}</h3>
					<p className="font-prose text-xs text-muted-foreground">{copy.quiz.subtitle}</p>
				</div>
				<span className="rounded-sm border border-border bg-background px-2 py-0.5 font-ui text-xs tabular-nums text-foreground">
					{copy.quiz.progress(index + 1, questions.length)}
				</span>
			</div>

			{/* Progress bar */}
			<div className="h-1 w-full overflow-hidden rounded-full bg-border/50">
				<div
					className="h-full bg-foreground/75 transition-[width] duration-200 motion-reduce:transition-none"
					style={{ width: `${Math.round(((index + 1) / questions.length) * 100)}%` }}
				/>
			</div>

			{/* Question prompt */}
			<p dir="auto" className="lh-prose text-base font-semibold text-foreground">
				{current.prompt}
			</p>

			{/* Options */}
			<div role="radiogroup" aria-label={current.prompt} className="flex flex-col gap-2">
				{current.options.map((opt, oi) => {
					const selected = !currentDraft.dontKnow && currentDraft.selectedOptionId === opt.id;
					return (
						<button
							key={opt.id}
							type="button"
							role="radio"
							aria-checked={selected}
							onClick={() => updateCurrent({ selectedOptionId: opt.id, dontKnow: false })}
							className={cn(
								"flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 text-start transition-colors focus-visible:ring-1 focus-visible:ring-ring",
								selected
									? "border-foreground/60 bg-accent text-foreground"
									: "border-border/80 bg-background/60 text-foreground/90 hover:border-muted-foreground/60 hover:bg-accent/50",
							)}
						>
							<span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm border border-border font-ui text-xs text-muted-foreground">
								{oi + 1}
							</span>
							<span dir="auto" className="lh-prose flex-1 text-sm">{opt.text}</span>
						</button>
					);
				})}

				{/* Explicit "I don't know" choice (LearnHarness honesty contract) */}
				<button
					type="button"
					role="radio"
					aria-checked={currentDraft.dontKnow}
					onClick={() => updateCurrent({ selectedOptionId: null, dontKnow: true, confidence: "low" })}
					className={cn(
						"flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg border border-dashed px-3.5 py-2 text-start font-prose text-sm transition-colors focus-visible:ring-1 focus-visible:ring-ring",
						currentDraft.dontKnow
							? "border-warning/70 bg-warning/10 text-foreground"
							: "border-border/70 text-muted-foreground hover:border-muted-foreground/60 hover:text-foreground",
					)}
				>
					<HelpCircleIcon aria-hidden="true" className="size-4 shrink-0" />
					<span>{copy.quiz.dontKnow}</span>
				</button>
			</div>

			{/* Confidence calibration (crucial for distinguishing mastery vs lucky guess) */}
			{!currentDraft.dontKnow && currentDraft.selectedOptionId !== null && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/50 px-3.5 py-2.5">
					<span className="font-prose text-xs font-medium text-foreground">{copy.quiz.confidenceLabel}</span>
					<div role="radiogroup" aria-label={copy.quiz.confidenceLabel} className="flex items-center gap-1">
						{(
							[
								{ value: "low", label: copy.quiz.confidenceLow },
								{ value: "medium", label: copy.quiz.confidenceMedium },
								{ value: "high", label: copy.quiz.confidenceHigh },
							] as const
						).map((c) => (
							<button
								key={c.value}
								type="button"
								role="radio"
								aria-checked={currentDraft.confidence === c.value}
								onClick={() => updateCurrent({ confidence: c.value })}
								className={cn(
									"cursor-pointer rounded-sm border px-2.5 py-1 font-ui text-xs transition-colors focus-visible:ring-1 focus-visible:ring-ring",
									currentDraft.confidence === c.value
										? "border-foreground/50 bg-accent text-foreground"
										: "border-border/60 bg-card text-muted-foreground hover:text-foreground",
								)}
							>
								{c.label}
							</button>
						))}
					</div>
				</div>
			)}

			{/* Think-out-loud reasoning field */}
			<div className="flex flex-col gap-1">
				<label htmlFor={`nlm-reason-${current.id}`} className="font-prose text-xs text-muted-foreground">
					{copy.quiz.reasoningLabel}
				</label>
				<textarea
					id={`nlm-reason-${current.id}`}
					dir="auto"
					rows={2}
					value={currentDraft.reasoning}
					onChange={(e) => updateCurrent({ reasoning: e.target.value })}
					placeholder={copy.quiz.reasoningPlaceholder}
					className="lh-input w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
				/>
			</div>

			{error && <p role="alert" className="text-xs text-error">{error}</p>}

			{/* Footer navigation */}
			<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
				<span className="font-ui text-[11px] text-muted-foreground">{copy.quiz.shortcutsHint}</span>
				<div className="flex items-center gap-2">
					{index > 0 && (
						<button
							type="button"
							onClick={() => setIndex((i) => Math.max(0, i - 1))}
							className="inline-flex min-h-9 cursor-pointer items-center rounded-md border border-border px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
						>
							{copy.quiz.prevQuestion}
						</button>
					)}
					{index < questions.length - 1 ? (
						<button
							type="button"
							disabled={!canAdvance}
							onClick={() => setIndex((i) => Math.min(questions.length - 1, i + 1))}
							className="inline-flex min-h-9 cursor-pointer items-center rounded-md bg-primary px-4 py-1.5 font-prose text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{copy.quiz.nextQuestion}
						</button>
					) : (
						<button
							type="button"
							data-testid="notebooklm-grade-quiz"
							disabled={answeredCount === 0 || submitting}
							onClick={() => void submitQuiz(false)}
							className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 font-prose text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{submitting && <BrailleSpinner className="size-3.5" />}
							{submitting ? copy.quiz.grading : copy.quiz.gradeQuiz}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}
