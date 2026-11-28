"use client";

import { BookOpenCheckIcon, CheckIcon, ClapperboardIcon, ClipboardCheckIcon, SearchIcon, WaypointsIcon } from "lucide-react";
import type { NotebookLMStage, Phase3, ResolvedNotebookLMLanguage } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";
import { notebookLMCopy } from "./i18n";

interface StageStepperProps {
	stage: NotebookLMStage;
	learnPhase: Phase3;
	language: ResolvedNotebookLMLanguage;
	statusMessage: string;
}

function activeIndexFor(stage: NotebookLMStage, learnPhase: Phase3): number {
	if (stage === "handed_off") {
		return learnPhase === "teach" ? 4 : 3;
	}
	if (stage === "quiz_active") return 2;
	if (stage === "video_ready") return 1;
	if (stage === "generating") return 1;
	return 0;
}

/**
 * Compact 5-step progress ribbon using LearnHarness monochrome + semantic tokens.
 * Announces live background status changes via aria-live without stealing focus.
 */
export function LearningStageStepper({ stage, learnPhase, language, statusMessage }: StageStepperProps) {
	const copy = notebookLMCopy(language);
	const currentIndex = activeIndexFor(stage, learnPhase);
	const isBusy = stage === "researching" || stage === "generating";

	const steps = [
		{ key: "research", label: copy.steps.research, icon: SearchIcon },
		{ key: "video", label: copy.steps.video, icon: ClapperboardIcon },
		{ key: "quiz", label: copy.steps.quiz, icon: ClipboardCheckIcon },
		{ key: "dag", label: copy.steps.dag, icon: WaypointsIcon },
		{ key: "teach", label: copy.steps.teach, icon: BookOpenCheckIcon },
	] as const;

	return (
		<div dir={copy.dir} className="flex flex-col gap-2">
			<ol className="flex flex-wrap items-center gap-1.5" aria-label="Learning stages">
				{steps.map((step, idx) => {
					const done = idx < currentIndex || (stage === "handed_off" && idx <= 2);
					const active = idx === currentIndex;
					const Icon = step.icon;
					return (
						<li key={step.key} className="flex items-center gap-1.5">
							<span
								aria-current={active ? "step" : undefined}
								className={cn(
									"inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 font-ui text-xs transition-colors",
									active
										? "border-foreground/40 bg-accent text-foreground"
										: done
											? "border-border/70 bg-background/60 text-foreground/80"
											: "border-border/40 bg-transparent text-muted-foreground/70",
								)}
							>
								{active && isBusy ? (
									<BrailleSpinner className="size-3 shrink-0" />
								) : done ? (
									<CheckIcon aria-hidden="true" className="size-3 shrink-0 text-success" />
								) : (
									<Icon aria-hidden="true" className="size-3 shrink-0" />
								)}
								<span>{step.label}</span>
							</span>
							{idx < steps.length - 1 && (
								<span aria-hidden="true" className="h-px w-3 bg-border/60" />
							)}
						</li>
					);
				})}
			</ol>
			{statusMessage && (
				<p
					role="status"
					aria-live="polite"
					aria-atomic="true"
					className={cn(
						"font-prose text-sm",
						stage === "error" ? "text-error" : "text-muted-foreground",
					)}
				>
					{statusMessage}
				</p>
			)}
		</div>
	);
}
