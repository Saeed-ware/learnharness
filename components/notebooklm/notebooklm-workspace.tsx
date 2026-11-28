"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import {
	CheckCircle2Icon,
	ChevronDownIcon,
	ChevronUpIcon,
	ClapperboardIcon,
	ClipboardCheckIcon,
	DownloadIcon,
	SparklesIcon,
} from "lucide-react";
import type { NotebookLMReinforcementKind, NotebookLMSessionState, Phase3 } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import { notebookLMCopy } from "./i18n";
import { LearningStageStepper } from "./stage-stepper";

// Lazy-load heavy media & quiz docks so non-NotebookLM chats carry zero extra bundle cost.
const VideoOverviewDock = dynamic(
	() => import("./video-overview-dock").then((m) => m.VideoOverviewDock),
	{
		ssr: false,
		loading: () => (
			<div className="flex items-center gap-2 py-4 font-ui text-xs text-muted-foreground">
				<BrailleSpinner className="size-3.5" />
				<span>Loading video dock…</span>
			</div>
		),
	},
);

const DiagnosticQuizDock = dynamic(
	() => import("./diagnostic-quiz-dock").then((m) => m.DiagnosticQuizDock),
	{
		ssr: false,
		loading: () => (
			<div className="flex items-center gap-2 py-4 font-ui text-xs text-muted-foreground">
				<BrailleSpinner className="size-3.5" />
				<span>Loading diagnostic quiz…</span>
			</div>
		),
	},
);

interface NotebookLMWorkspaceProps {
	chatId: string;
	initialState?: NotebookLMSessionState | null;
	learnPhase: Phase3;
	onHandoffReady: () => void;
}

export function NotebookLMWorkspace({
	chatId,
	initialState = null,
	learnPhase,
	onHandoffReady,
}: NotebookLMWorkspaceProps) {
	const [session, setSession] = useState<NotebookLMSessionState | null>(initialState);
	const [tab, setTab] = useState<"video" | "quiz">(
		initialState?.stage === "quiz_active" ? "quiz" : "video",
	);
	const [expanded, setExpanded] = useState(initialState ? initialState.stage !== "handed_off" : false);

	const fetchState = useCallback(async () => {
		try {
			const res = await fetch(`/api/notebooklm/sessions/${encodeURIComponent(chatId)}`, { cache: "no-store" });
			if (!res.ok) return;
			const body = (await res.json()) as { state?: NotebookLMSessionState | null };
			if (body.state) {
				setSession((prev) => {
					if (!prev && body.state && body.state.stage !== "handed_off") {
						setExpanded(true);
					}
					return body.state ?? null;
				});
			}
		} catch {
			// transient poll failure
		}
	}, [chatId]);

	// Fetch once on mount if not pre-seeded server-side
	useEffect(() => {
		if (initialState === null) void fetchState();
	}, [initialState, fetchState]);

	// Live push updates from server SSE bus
	useServerEvent("notebooklm-changed", (ev) => {
		if (ev.chatId === chatId) void fetchState();
	});
	useServerResync(() => {
		if (session) void fetchState();
	});

	// Fallback light poll while actively generating (covers missed SSE events)
	useEffect(() => {
		if (!session) return;
		const busy =
			session.stage === "researching" ||
			session.stage === "generating" ||
			session.reinforcements.some((r) => r.status === "in_progress");
		if (!busy) return;
		const timer = window.setInterval(() => void fetchState(), 5000);
		return () => window.clearInterval(timer);
	}, [session, fetchState]);

	if (!session) return null;

	const copy = notebookLMCopy(session.language);

	const handleRetry = async () => {
		const res = await fetch(`/api/notebooklm/sessions/${encodeURIComponent(chatId)}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ action: "retry" }),
		});
		if (res.ok) {
			const data = (await res.json()) as { state?: NotebookLMSessionState };
			if (data.state) setSession(data.state);
		}
	};

	const handleReinforce = async (kind: NotebookLMReinforcementKind, focusPrompt: string) => {
		const res = await fetch(`/api/notebooklm/sessions/${encodeURIComponent(chatId)}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ action: "reinforce", kind, focusPrompt }),
		});
		if (res.ok) await fetchState();
	};

	const handleGraded = (next: NotebookLMSessionState, handedOff: boolean) => {
		setSession(next);
		if (handedOff) {
			setExpanded(false);
			onHandoffReady();
		}
	};

	return (
		<section
			dir={copy.dir}
			data-testid="notebooklm-workspace"
			aria-label={copy.workspace.badge}
			className="lh-card-enter mb-4 rounded-xl border border-border bg-card shadow-sm"
		>
			{/* Header bar */}
			<div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
				<div className="flex min-w-0 items-center gap-2">
					<SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-foreground" />
					<span className="font-ui text-xs font-medium text-foreground">{copy.workspace.badge}</span>
					{session.mastery && (
						<span className="rounded-sm border border-border/70 bg-background px-1.5 py-0.5 font-ui text-[11px] text-muted-foreground">
							{session.mastery.correctCount}/{session.mastery.total} ({session.mastery.scorePercent}%)
						</span>
					)}
				</div>

				<div className="flex items-center gap-1.5">
					{expanded && (
						<div className="flex items-center gap-0.5 rounded-md border border-border/70 bg-background p-0.5">
							<button
								type="button"
								onClick={() => setTab("video")}
								className={cn(
									"inline-flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 font-ui text-xs transition-colors focus-visible:ring-1 focus-visible:ring-ring",
									tab === "video" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
								)}
							>
								<ClapperboardIcon aria-hidden="true" className="size-3" />
								{copy.workspace.viewVideo}
							</button>
							<button
								type="button"
								onClick={() => setTab("quiz")}
								className={cn(
									"inline-flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 font-ui text-xs transition-colors focus-visible:ring-1 focus-visible:ring-ring",
									tab === "quiz" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
								)}
							>
								<ClipboardCheckIcon aria-hidden="true" className="size-3" />
								{copy.workspace.viewQuiz}
							</button>
						</div>
					)}
					<button
						type="button"
						onClick={() => setExpanded((v) => !v)}
						className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-border/70 px-2 py-1 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
					>
						{expanded ? (
							<>
								<ChevronUpIcon aria-hidden="true" className="size-3.5" />
								{copy.workspace.collapse}
							</>
						) : (
							<>
								<ChevronDownIcon aria-hidden="true" className="size-3.5" />
								{copy.workspace.expand}
							</>
						)}
					</button>
				</div>
			</div>

			{/* Expanded body */}
			{expanded && (
				<div className="flex flex-col gap-4 border-t border-border/70 p-4">
					<LearningStageStepper
						stage={session.stage}
						learnPhase={learnPhase}
						language={session.language}
						statusMessage={session.statusMessage}
					/>

					{tab === "video" ? (
						<VideoOverviewDock
							session={session}
							onStartQuiz={() => setTab("quiz")}
							onRetry={() => void handleRetry()}
							onRefresh={() => void fetchState()}
						/>
					) : (
						<DiagnosticQuizDock
							session={session}
							onGraded={handleGraded}
							onReinforce={handleReinforce}
						/>
					)}

					{/* Targeted reinforcement artifacts list */}
					{session.reinforcements.length > 0 && (
						<div className="border-t border-border/60 pt-3">
							<p className="mb-2 font-ui text-xs text-muted-foreground">{copy.workspace.reinforcementTitle}</p>
							<div className="flex flex-col gap-1.5">
								{session.reinforcements.map((r) => (
									<div
										key={r.id}
										className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/60 px-3 py-2 text-xs"
									>
										<div className="flex min-w-0 items-center gap-2">
											{r.status === "completed" ? (
												<CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
											) : r.status === "in_progress" ? (
												<BrailleSpinner className="size-3.5 shrink-0" />
											) : (
												<span className="size-2 shrink-0 rounded-full bg-error" />
											)}
											<span className="font-ui uppercase text-muted-foreground">{r.kind}</span>
											<span dir="auto" className="truncate font-prose text-foreground/90">{r.focusPrompt}</span>
										</div>
										{r.status === "completed" && r.localFile && (
											<a
												href={`/api/notebooklm/media/${encodeURIComponent(chatId)}/${encodeURIComponent(r.localFile)}`}
												target="_blank"
												rel="noreferrer"
												className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-0.5 font-ui text-xs text-foreground hover:bg-accent"
											>
												<DownloadIcon aria-hidden="true" className="size-3" />
												{r.localFile}
											</a>
										)}
									</div>
								))}
							</div>
						</div>
					)}
				</div>
			)}
		</section>
	);
}
