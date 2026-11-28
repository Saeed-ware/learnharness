"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2Icon, CopyIcon, RefreshCwIcon, TerminalIcon, XCircleIcon } from "lucide-react";
import {
	DEFAULT_NOTEBOOKLM_CONFIG,
	type NotebookLMConfig,
	type NotebookLMHealthSnapshot,
	type NotebookLMLanguage,
	type NotebookLMQuizDifficulty,
	type NotebookLMResearchMode,
	type NotebookLMVideoFormat,
} from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { SettingsGroup, SettingsRow, SettingsSegmentedControl } from "./controls.tsx";

export function NotebookLMSection() {
	const [health, setHealth] = useState<NotebookLMHealthSnapshot | null>(null);
	const [config, setConfig] = useState<NotebookLMConfig>(DEFAULT_NOTEBOOKLM_CONFIG);
	const [commandDraft, setCommandDraft] = useState("");
	const [checking, setChecking] = useState(true);
	const [saving, setSaving] = useState(false);
	const [copied, setCopied] = useState(false);
	const [saveNotice, setSaveNotice] = useState<string | null>(null);

	const checkHealth = useCallback(async () => {
		setChecking(true);
		try {
			const res = await fetch("/api/notebooklm/status", { cache: "no-store" });
			if (!res.ok) throw new Error(`Status ${res.status}`);
			const data = (await res.json()) as NotebookLMHealthSnapshot;
			setHealth(data);
			setConfig(data.config);
			setCommandDraft(data.config.command ?? "");
		} catch (err) {
			setHealth({
				connected: false,
				authStatus: "error",
				message: err instanceof Error ? err.message : "Could not check NotebookLM MCP status.",
				config: DEFAULT_NOTEBOOKLM_CONFIG,
			});
		} finally {
			setChecking(false);
		}
	}, []);

	useEffect(() => {
		void checkHealth();
	}, [checkHealth]);

	const persistConfig = async (next: NotebookLMConfig) => {
		setConfig(next);
		setSaving(true);
		setSaveNotice(null);
		try {
			const res = await fetch("/api/notebooklm/status", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(next),
			});
			if (!res.ok) throw new Error(`Save failed (${res.status})`);
			const body = (await res.json()) as { config?: NotebookLMConfig };
			if (body.config) setConfig(body.config);
			setSaveNotice("Saved");
			window.setTimeout(() => setSaveNotice(null), 1800);
		} catch (err) {
			setSaveNotice(err instanceof Error ? err.message : "Failed to save");
		} finally {
			setSaving(false);
		}
	};

	const copyLoginCmd = () => {
		void navigator.clipboard?.writeText("nlm login");
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1800);
	};

	const needsAuth = health && (health.authStatus === "stale" || health.authStatus === "not_configured");

	return (
		<div className="flex flex-col gap-1">
			<SettingsGroup label="Connection & Authentication" testid="notebooklm-connection-group">
				<div className="rounded-lg border border-border/80 bg-background/60 p-3.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							{checking ? (
								<BrailleSpinner className="size-4 text-muted-foreground" />
							) : health?.connected ? (
								<CheckCircle2Icon aria-hidden="true" className="size-4 text-success" />
							) : (
								<XCircleIcon aria-hidden="true" className="size-4 text-error" />
							)}
							<div>
								<p className="font-prose text-sm font-semibold text-foreground">
									{checking
										? "Checking notebooklm-mcp…"
										: health?.connected
											? "NotebookLM MCP connected"
											: "NotebookLM MCP needs attention"}
								</p>
								{health && (
									<p className="font-ui text-xs text-muted-foreground">{health.message}</p>
								)}
							</div>
						</div>
						<button
							type="button"
							disabled={checking}
							onClick={() => void checkHealth()}
							className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 font-ui text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							<RefreshCwIcon aria-hidden="true" className="size-3.5" />
							Test connection
						</button>
					</div>

					{health?.command && (
						<p className="mt-2 truncate font-mono text-[11px] text-muted-foreground">
							Binary: {health.command}
							{health.version ? ` (v${health.version})` : ""}
						</p>
					)}

					{needsAuth && (
						<div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2">
							<div className="flex items-center gap-2 font-ui text-xs text-foreground">
								<TerminalIcon aria-hidden="true" className="size-3.5 text-warning" />
								<span>Run <code className="font-mono font-semibold">nlm login</code> in a terminal, then test again.</span>
							</div>
							<button
								type="button"
								onClick={copyLoginCmd}
								className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-border bg-background px-2 py-0.5 font-ui text-xs text-foreground hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
							>
								<CopyIcon aria-hidden="true" className="size-3" />
								{copied ? "Copied" : "Copy"}
							</button>
						</div>
					)}
				</div>

				<SettingsRow
					label="MCP server binary"
					hint="Leave blank to auto-detect from ~/.gemini/config/mcp_config.json or PATH."
				>
					<div className="flex items-center gap-1.5">
						<input
							type="text"
							name="notebooklm-mcp-command"
							aria-label="MCP server binary path"
							autoComplete="off"
							spellCheck={false}
							dir="ltr"
							value={commandDraft}
							onChange={(e) => setCommandDraft(e.target.value)}
							placeholder="Auto-detect…"
							className="h-8 w-52 rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
						/>
						<button
							type="button"
							disabled={saving}
							onClick={() => void persistConfig({ ...config, command: commandDraft.trim() || undefined })}
							className="h-8 cursor-pointer rounded-md border border-border bg-card px-2.5 font-ui text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							Save
						</button>
					</div>
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup label="Video & Research Defaults" testid="notebooklm-video-group">
				<SettingsRow
					label="Default language"
					hint="Auto matches Persian or English based on your topic."
				>
					<SettingsSegmentedControl<NotebookLMLanguage>
						label="NotebookLM language"
						value={config.defaultLanguage}
						testidPrefix="nlm-lang"
						options={[
							{ value: "auto", label: "Auto" },
							{ value: "fa", label: "فارسی" },
							{ value: "en", label: "English" },
						]}
						onChange={(defaultLanguage) => void persistConfig({ ...config, defaultLanguage })}
					/>
				</SettingsRow>

				<SettingsRow
					label="Research depth"
					hint="Fast (~30s, ~10 sources) or Deep (~5m, ~40 web sources)."
				>
					<SettingsSegmentedControl<NotebookLMResearchMode>
						label="Research depth"
						value={config.researchMode}
						testidPrefix="nlm-research"
						options={[
							{ value: "fast", label: "Fast" },
							{ value: "deep", label: "Deep" },
						]}
						onChange={(researchMode) => void persistConfig({ ...config, researchMode })}
					/>
				</SettingsRow>

				<SettingsRow
					label="Overview video format"
					hint="Explainer builds full intuition; Brief gives a shorter primer."
				>
					<SettingsSegmentedControl<NotebookLMVideoFormat>
						label="Video format"
						value={config.videoFormat}
						testidPrefix="nlm-video-format"
						options={[
							{ value: "explainer", label: "Explainer" },
							{ value: "brief", label: "Brief" },
						]}
						onChange={(videoFormat) => void persistConfig({ ...config, videoFormat })}
					/>
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup label="Diagnostic Quiz Defaults" testid="notebooklm-quiz-group">
				<SettingsRow
					label="Question count"
					hint="Number of post-video diagnostic questions used to build your DAG."
				>
					<SettingsSegmentedControl<string>
						label="Question count"
						value={String(config.questionCount)}
						testidPrefix="nlm-qcount"
						options={[
							{ value: "4", label: "4" },
							{ value: "6", label: "6" },
							{ value: "8", label: "8" },
						]}
						onChange={(val) => void persistConfig({ ...config, questionCount: Number(val) })}
					/>
				</SettingsRow>

				<SettingsRow label="Quiz difficulty">
					<SettingsSegmentedControl<NotebookLMQuizDifficulty>
						label="Quiz difficulty"
						value={config.quizDifficulty}
						testidPrefix="nlm-difficulty"
						options={[
							{ value: "easy", label: "Easy" },
							{ value: "medium", label: "Medium" },
							{ value: "hard", label: "Hard" },
						]}
						onChange={(quizDifficulty) => void persistConfig({ ...config, quizDifficulty })}
					/>
				</SettingsRow>

				{saveNotice && (
					<p role="status" aria-live="polite" className="font-ui text-xs text-muted-foreground">
						{saveNotice}
					</p>
				)}
			</SettingsGroup>
		</div>
	);
}
