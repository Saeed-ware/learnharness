"use client";

import { useEffect, useRef, useState } from "react";
import {
	BookOpenIcon,
	CheckCircle2Icon,
	ChevronDownIcon,
	ChevronUpIcon,
	ClapperboardIcon,
	ExternalLinkIcon,
	MessageSquareTextIcon,
	RefreshCwIcon,
	SendHorizontalIcon,
	SparklesIcon,
} from "lucide-react";
import type { NotebookLMSessionState } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import { notebookLMCopy } from "./i18n";

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

interface VideoOverviewDockProps {
	session: NotebookLMSessionState;
	onStartQuiz: () => void;
	onRetry: () => void;
	onRefresh: () => void;
}

export function VideoOverviewDock({ session, onStartQuiz, onRetry, onRefresh }: VideoOverviewDockProps) {
	const copy = notebookLMCopy(session.language);
	const videoRef = useRef<HTMLVideoElement>(null);
	const [rate, setRate] = useState<number>(1);
	const [showSummary, setShowSummary] = useState(session.video.status !== "completed");
	const [showSources, setShowSources] = useState(session.stage === "idle");
	const [askOpen, setAskOpen] = useState(false);
	const [question, setQuestion] = useState("");
	const [asking, setAsking] = useState(false);
	const [askError, setAskError] = useState<string | null>(null);

	// Sustainability & UX rule: pause video automatically when tab becomes hidden
	useEffect(() => {
		const onVisibility = () => {
			if (document.hidden && videoRef.current && !videoRef.current.paused) {
				videoRef.current.pause();
			}
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, []);

	// Sync playback rate
	useEffect(() => {
		if (videoRef.current) videoRef.current.playbackRate = rate;
	}, [rate]);

	const videoUrl = session.video.status === "completed" && session.video.localFile
		? `/api/notebooklm/media/${encodeURIComponent(session.chatId)}/${encodeURIComponent(session.video.localFile)}`
		: null;

	const quizReady = session.quiz.status === "completed" && (session.quiz.questions?.length ?? 0) > 0;
	const isWorking = session.stage === "researching" || session.stage === "generating";
	const needsAuth = Boolean(session.error && /nlm login|auth|stale|not_configured|expired/i.test(session.error));

	const handleAsk = async (e: React.FormEvent) => {
		e.preventDefault();
		const q = question.trim();
		if (!q || asking) return;
		setAsking(true);
		setAskError(null);
		try {
			const res = await fetch(`/api/notebooklm/sessions/${encodeURIComponent(session.chatId)}/ask`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ question: q }),
			});
			const data = (await res.json().catch(() => ({}))) as { error?: string };
			if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
			setQuestion("");
			onRefresh();
		} catch (err) {
			setAskError(err instanceof Error ? err.message : "Query failed");
		} finally {
			setAsking(false);
		}
	};

	return (
		<div dir={copy.dir} className="flex flex-col gap-4">
			{/* Error & actionable auth guidance */}
			{session.stage === "error" && (
				<div role="alert" className="rounded-lg border border-error/40 bg-error/5 p-4">
					<p className="font-prose text-sm text-error">{session.error ?? session.statusMessage}</p>
					{needsAuth && (
						<div className="mt-2.5 flex flex-col gap-1.5">
							<p className="font-prose text-xs text-muted-foreground">{copy.workspace.authHint}</p>
							<code dir="ltr" className="w-fit rounded-sm border border-border bg-background px-2.5 py-1 font-mono text-xs text-foreground">
								nlm login
							</code>
						</div>
					)}
					<button
						type="button"
						onClick={onRetry}
						className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
					>
						<RefreshCwIcon aria-hidden="true" className="size-3.5" />
						{copy.workspace.retry}
					</button>
				</div>
			)}

			{/* Video player OR honest generating skeleton */}
			{videoUrl ? (
				<div className="overflow-hidden rounded-xl border border-border bg-background">
					<video
						ref={videoRef}
						src={videoUrl}
						controls
						preload="metadata"
						playsInline
						className="aspect-video w-full bg-black"
					/>
					<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-card px-3 py-2">
						<div className="flex items-center gap-1.5">
							<ClapperboardIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
							<span className="font-ui text-xs text-muted-foreground">{copy.video.speedLabel}:</span>
							<div className="flex items-center gap-0.5 rounded-md border border-border/60 bg-background p-0.5">
								{PLAYBACK_RATES.map((r) => (
									<button
										key={r}
										type="button"
										onClick={() => setRate(r)}
										className={cn(
											"cursor-pointer rounded-sm px-1.5 py-0.5 font-ui text-xs transition-colors focus-visible:ring-1 focus-visible:ring-ring",
											rate === r ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
										)}
									>
										{r}x
									</button>
								))}
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							{session.summaryText && (
								<button
									type="button"
									onClick={() => setShowSummary((v) => !v)}
									className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-border/70 px-2 py-1 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
								>
									<BookOpenIcon aria-hidden="true" className="size-3.5" />
									{showSummary ? copy.video.summaryToggleHide : copy.video.summaryToggleShow}
								</button>
							)}
							{session.notebookId && (
								<button
									type="button"
									onClick={() => setAskOpen((v) => !v)}
									className={cn(
										"inline-flex cursor-pointer items-center gap-1 rounded-sm border px-2 py-1 font-ui text-xs transition-colors focus-visible:ring-1 focus-visible:ring-ring",
										askOpen
											? "border-foreground/40 bg-accent text-foreground"
											: "border-border/70 text-muted-foreground hover:bg-accent hover:text-foreground",
									)}
								>
									<MessageSquareTextIcon aria-hidden="true" className="size-3.5" />
									{copy.video.askTitle}
								</button>
							)}
						</div>
					</div>
				</div>
			) : isWorking ? (
				<div className="rounded-xl border border-border/80 bg-background/60 p-5">
					<div className="flex items-start gap-3">
						<BrailleSpinner className="mt-1 size-4 shrink-0 text-foreground" />
						<div className="min-w-0 flex-1">
							<p className="font-prose text-base font-semibold text-foreground">{copy.video.preparingTitle}</p>
							<p className="mt-1 font-prose text-sm text-muted-foreground">{copy.video.preparingHint}</p>
							<div className="mt-3 flex flex-wrap items-center gap-2">
								<span className="inline-flex items-center gap-1.5 rounded-sm border border-border/70 bg-card px-2 py-0.5 font-ui text-xs text-muted-foreground">
									{session.video.status === "completed" ? (
										<CheckCircle2Icon aria-hidden="true" className="size-3 text-success" />
									) : (
										<BrailleSpinner className="size-3" />
									)}
									{copy.video.readyTitle}
								</span>
								<span className="inline-flex items-center gap-1.5 rounded-sm border border-border/70 bg-card px-2 py-0.5 font-ui text-xs text-muted-foreground">
									{quizReady ? (
										<CheckCircle2Icon aria-hidden="true" className="size-3 text-success" />
									) : (
										<BrailleSpinner className="size-3" />
									)}
									{quizReady ? copy.video.quizReadyBadge : copy.video.quizPreparingBadge}
								</span>
							</div>
						</div>
					</div>
				</div>
			) : session.stage === "idle" && session.notebookId ? (
				<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-background/60 p-4">
					<div className="min-w-0 flex-1">
						<p className="font-prose text-sm font-semibold text-foreground">
							{session.language === "fa"
								? `سورس‌های نوتبوک متصل هستند (${session.sources.length} منبع)`
								: `NotebookLM sources connected (${session.sources.length} source${session.sources.length === 1 ? "" : "s"})`}
						</p>
						<p className="mt-0.5 font-prose text-xs text-muted-foreground">
							{session.language === "fa"
								? "معلم LearnHarness اکنون به همه این منابع دسترسی دارد. همچنین می‌توانید فیلم آموزشی و آزمون تشخیصی را مستقیم از همین منابع بسازید."
								: "LearnHarness agents can now query all sources in this notebook directly, or you can generate an overview video and diagnostic quiz from them."}
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<button
							type="button"
							onClick={() => setAskOpen((v) => !v)}
							className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-3 font-ui text-xs text-foreground transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
						>
							<MessageSquareTextIcon aria-hidden="true" className="size-3.5" />
							{copy.video.askTitle}
						</button>
						<button
							type="button"
							data-testid="notebooklm-generate-from-attached"
							onClick={onRetry}
							className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3.5 font-prose text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:ring-1 focus-visible:ring-ring"
						>
							<ClapperboardIcon aria-hidden="true" className="size-3.5" />
							{session.language === "fa" ? "ساخت فیلم آموزشی و آزمون" : "Generate Video & Quiz"}
						</button>
					</div>
				</div>
			) : session.stage !== "error" ? (
				<div className="rounded-lg border border-warning/40 bg-warning/5 p-3 font-prose text-sm text-foreground">
					{copy.video.videoUnavailableNote}
				</div>
			) : null}

			{/* Text orientation / fallback summary */}
			{session.summaryText && showSummary && (
				<div className="rounded-lg border border-border/70 bg-background/50 p-4">
					<div className="mb-1.5 flex items-center gap-1.5 font-ui text-xs text-muted-foreground">
						<SparklesIcon aria-hidden="true" className="size-3.5" />
						<span>{copy.video.summaryToggleShow}</span>
					</div>
					<div dir="auto" className="lh-prose whitespace-pre-wrap text-sm text-foreground/90">
						{session.summaryText}
					</div>
				</div>
			)}

			{/* Grounded Q&A Drawer (runs on NotebookLM quota = 0 LLM API tokens) */}
			{askOpen && session.notebookId && (
				<div className="rounded-lg border border-border bg-background/70 p-4">
					<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
						<span className="font-prose text-sm font-semibold text-foreground">{copy.video.askTitle}</span>
						<span className="rounded-sm border border-border/60 bg-card px-2 py-0.5 font-ui text-xs text-muted-foreground">
							{copy.video.askZeroTokens}
						</span>
					</div>
					{session.qaHistory.length > 0 && (
						<div className="mb-3 flex max-h-60 flex-col gap-2.5 overflow-y-auto overscroll-contain pe-1">
							{session.qaHistory.map((qa) => (
								<div key={qa.id} className="rounded-md border border-border/60 bg-card p-3">
									<p dir="auto" className="font-prose text-sm font-semibold text-foreground">{qa.question}</p>
									<p dir="auto" className="lh-prose mt-1.5 whitespace-pre-wrap text-sm text-muted-foreground">{qa.answer}</p>
								</div>
							))}
						</div>
					)}
					{askError && <p role="alert" className="mb-2 text-xs text-error">{askError}</p>}
					<form onSubmit={(e) => void handleAsk(e)} className="flex items-center gap-2">
						<input
							type="text"
							name="notebooklm-question"
							aria-label={copy.video.askTitle}
							autoComplete="off"
							dir="auto"
							value={question}
							onChange={(e) => setQuestion(e.target.value)}
							placeholder={copy.video.askPlaceholder}
							disabled={asking}
							className="lh-input h-9 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
						/>
						<button
							type="submit"
							disabled={asking || !question.trim()}
							className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 font-ui text-xs text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{asking ? <BrailleSpinner className="size-3.5" /> : <SendHorizontalIcon aria-hidden="true" className="size-3.5" />}
							{copy.video.askSubmit}
						</button>
					</form>
				</div>
			)}

			{/* Collapsible Grounded Sources + Primary CTA */}
			<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
				<div>
					{session.sources.length > 0 && (
						<button
							type="button"
							onClick={() => setShowSources((v) => !v)}
							className="inline-flex cursor-pointer items-center gap-1 font-ui text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
						>
							{showSources ? <ChevronUpIcon aria-hidden="true" className="size-3.5" /> : <ChevronDownIcon aria-hidden="true" className="size-3.5" />}
							{copy.workspace.sourcesCount(session.sources.length)}
						</button>
					)}
				</div>

				{session.stage !== "idle" && (
					<div className="flex flex-wrap items-center gap-2">
						<span className="font-ui text-xs text-muted-foreground">
							{quizReady ? copy.video.quizReadyBadge : copy.video.quizPreparingBadge}
						</span>
						<button
							type="button"
							data-testid="notebooklm-start-quiz"
							disabled={!quizReady}
							onClick={onStartQuiz}
							className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md bg-primary px-4 py-2 font-prose text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{copy.video.startQuizCta}
						</button>
					</div>
				)}
			</div>

			{showSources && session.sources.length > 0 && (
				<ul className="grid gap-2 rounded-lg border border-border/60 bg-background/50 p-3 sm:grid-cols-2">
					{session.sources.map((src, i) => (
						<li key={`${src.url ?? src.title}-${i}`} className="flex items-center justify-between gap-2 rounded-sm border border-border/40 bg-card/60 px-2.5 py-1.5 text-xs text-muted-foreground">
							<span dir="auto" className="min-w-0 flex-1 truncate font-prose text-sm text-foreground/90">{src.title}</span>
							{src.url && /^https?:\/\//.test(src.url) && (
								<a
									href={src.url}
									target="_blank"
									rel="noreferrer"
									aria-label={`Open ${src.title}`}
									className="shrink-0 text-muted-foreground hover:text-foreground"
								>
									<ExternalLinkIcon aria-hidden="true" className="size-3.5" />
								</a>
							)}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
