/**
 * Server-side orchestrator for the LearnHarness × NotebookLM workflow:
 *   1. Research / source ingestion (web research, URLs, text, local files)
 *   2. Parallel Studio generation (Video Overview MP4 + Diagnostic Quiz JSON)
 *      + quick grounded overview summary fallback
 *   3. Grounded Q&A during video watching (`notebook_query`, 0 LLM API tokens)
 *   4. Deterministic Diagnostic Quiz grading & Mastery Matrix -> native
 *      LearnHarness `probe_done` + `HANDOFF_TEXT` transition into Teacher DAG
 *   5. Targeted reinforcement artifacts (`flashcards`, `video`, `audio`, `mind_map`)
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { emit } from "../core/events.ts";
import { titleFromPrompt } from "../core/contracts.ts";
import { hasProbeDone } from "../core/native-messages.ts";
import {
	buildNotebookLMSystemInstructions,
	buildSyntheticProbeDoneMessages,
	detectTopicLanguage,
	evaluateDiagnosticQuiz,
	normalizeNotebookLMQuizJson,
	type DiagnosticMasterySummary,
	type DiagnosticQuizSubmissionItem,
	type NotebookLMHealthSnapshot,
	type NotebookLMLanguage,
	type NotebookLMNotebookDetail,
	type NotebookLMNotebookSummary,
	type NotebookLMQuizDifficulty,
	type NotebookLMReinforcementItem,
	type NotebookLMReinforcementKind,
	type NotebookLMResearchMode,
	type NotebookLMSessionState,
	type NotebookLMSourceItem,
	type ResolvedNotebookLMLanguage,
} from "../core/notebooklm.ts";
import {
	deleteNotebookLMSession,
	notebooklmDownloadDir,
	patchNotebookLMSession,
	readNotebookLMConfig,
	readNotebookLMSession,
	writeNotebookLMConfig,
	writeNotebookLMSession,
} from "../store/notebooklm.ts";
import { getNotebookLMClient, NotebookLMMcpError, resolveNotebookLMCommand } from "./mcp/notebooklm-client.ts";
import { stores } from "./stores.ts";

export interface StartNotebookLMInput {
	topic: string;
	language?: NotebookLMLanguage;
	researchMode?: NotebookLMResearchMode;
	questionCount?: number;
	quizDifficulty?: NotebookLMQuizDifficulty;
	urls?: string[];
	filePaths?: string[];
	rawText?: string;
	/** Optional existing NotebookLM notebook ID to reuse instead of creating a new one. */
	existingNotebookId?: string;
	existingNotebookTitle?: string;
	existingSources?: NotebookLMSourceItem[];
}

export interface NotebookLMToolPort {
	notebookTitle?: string;
	sourceTitles?: readonly string[];
	querySources: (question: string) => Promise<{ ok: boolean; answer?: string; error?: string }>;
	createReinforcement: (
		kind: NotebookLMReinforcementKind,
		focusPrompt: string,
	) => Promise<{ ok: boolean; item?: NotebookLMReinforcementItem; error?: string }>;
}

const activePipelines = new Set<string>();

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildNotebookCustomPrompt(topic: string, language: ResolvedNotebookLMLanguage): string {
	const langLine = language === "fa"
		? "Always reply in clear, natural Persian (فارسی), preserving key English technical terms in parentheses when helpful."
		: "Always reply in clear, concise English.";
	return [
		`You are the grounded source-tutor companion for a LearnHarness study session on "${topic}".`,
		langLine,
		"Pedagogical rules:",
		"1. Ground every explanation strictly in the notebook's sources; cite the underlying mechanism rather than giving memorized slogans.",
		"2. Keep replies compact (2-4 short paragraphs max) and intuitive — build from first principles and highlight common misconceptions.",
		"3. When a learner asks a clarification while watching the overview video, connect your answer directly back to the core mental model.",
	].join("\n");
}

function buildVideoFocusPrompt(topic: string, language: ResolvedNotebookLMLanguage): string {
	return language === "fa"
		? `یک فیلم آموزشی روشن و مفهومی درباره «${topic}» بساز. از اصول پایه (First Principles) شروع کن، ارتباط علت و معلولی مفاهیم را با مثال ملموس نشان بده، و به اشتباهات رایج یادگیرندگان اشاره کن تا ذهن مخاطب برای آزمون تشخیصی آماده شود.`
		: `Create a clear, first-principles educational overview of "${topic}". Build intuition step by step, explain the causal mechanisms with concrete examples, and highlight common misconceptions so the learner is prepared for a diagnostic quiz.`;
}

function buildQuizFocusPrompt(topic: string, language: ResolvedNotebookLMLanguage): string {
	return language === "fa"
		? `سوالات چندگزینه‌ای مفهومی درباره «${topic}» بساز که درک عمیق، استدلال علت‌ومعلولی و تشخیص اشتباهات رایج را بسنجد، نه صرفاً حفظ کردن تعاریف.`
		: `Generate conceptual multiple-choice diagnostic questions on "${topic}" that test deep understanding, causal reasoning, and common misconceptions rather than rote memorization.`;
}

/** Check MCP server connectivity and NotebookLM authentication health. */
export async function getNotebookLMHealth(): Promise<NotebookLMHealthSnapshot> {
	const config = readNotebookLMConfig();
	const spec = resolveNotebookLMCommand();
	try {
		const info = await getNotebookLMClient().serverInfo();
		const status = info.auth_status ?? "unverified";
		const connected = status === "configured" || status === "unverified";
		const message =
			status === "configured"
				? `Connected${info.active_profile ? ` (${info.active_profile})` : ""}`
				: status === "stale" || status === "not_configured"
					? "Authentication required — run `nlm login` in your terminal."
					: info.message ?? "NotebookLM MCP server responded (unverified network status).";
		return {
			connected,
			authStatus: status,
			command: spec.command,
			version: info.version,
			activeProfile: info.active_profile,
			message,
			config,
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return {
			connected: false,
			authStatus: err instanceof NotebookLMMcpError && err.authRequired ? "stale" : "unavailable",
			command: spec.command,
			message: msg,
			config,
		};
	}
}

export function updateNotebookLMConfig(raw: unknown) {
	return writeNotebookLMConfig(raw);
}

/** List all notebooks available in the user's NotebookLM account. */
export async function listUserNotebooks(maxResults = 100): Promise<NotebookLMNotebookSummary[]> {
	const raw = await getNotebookLMClient().notebookList(maxResults);
	const list = Array.isArray(raw)
		? raw
		: Array.isArray(raw.notebooks)
			? raw.notebooks
			: Array.isArray(raw.items)
				? raw.items
				: [];

	const out: NotebookLMNotebookSummary[] = [];
	for (const entry of list) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const r = entry as Record<string, unknown>;
		const id = firstNonEmpty(r.id, r.notebook_id);
		if (!id) continue;
		const title = firstNonEmpty(r.title, r.name) ?? "Untitled notebook";
		const sourceCount =
			typeof r.source_count === "number"
				? r.source_count
				: typeof r.sourceCount === "number"
					? r.sourceCount
					: Array.isArray(r.sources)
						? r.sources.length
						: 0;
		const updatedAt = firstNonEmpty(r.updated_at, r.modified_at, r.updatedAt, r.created_at);
		out.push({ id, title, sourceCount, ...(updatedAt ? { updatedAt } : {}) });
	}
	return out;
}

/** Fetch one NotebookLM notebook along with all sources inside it. */
export async function getNotebookWithSources(notebookId: string): Promise<NotebookLMNotebookDetail> {
	const client = getNotebookLMClient();
	const raw = await client.notebookGet(notebookId);
	const nb = (raw.notebook && typeof raw.notebook === "object" && !Array.isArray(raw.notebook)
		? raw.notebook
		: raw) as Record<string, unknown>;

	const title = firstNonEmpty(nb.title, nb.name, raw.title) ?? "NotebookLM Notebook";
	const rawSources = Array.isArray(nb.sources)
		? nb.sources
		: Array.isArray(raw.sources)
			? raw.sources
			: [];

	const sources: NotebookLMSourceItem[] = [];
	for (let i = 0; i < rawSources.length; i++) {
		const s = rawSources[i];
		if (!s || typeof s !== "object" || Array.isArray(s)) continue;
		const sr = s as Record<string, unknown>;
		const srcTitle = firstNonEmpty(sr.title, sr.name, sr.url) ?? `Source ${i + 1}`;
		const srcId = firstNonEmpty(sr.id, sr.source_id);
		const url = firstNonEmpty(sr.url, sr.source_url);
		const rawType = String(sr.type ?? sr.source_type ?? "").toLowerCase();
		const type: NotebookLMSourceItem["type"] =
			rawType.includes("url") || rawType.includes("web") || rawType.includes("youtube") || Boolean(url)
				? "url"
				: rawType.includes("text") || rawType.includes("note") || rawType.includes("paste")
					? "text"
					: "file";
		sources.push({ ...(srcId ? { id: srcId } : {}), title: srcTitle, type, ...(url ? { url } : {}) });
	}

	let summary: string | undefined;
	const rawSummary = firstNonEmpty(nb.summary, raw.summary);
	if (rawSummary) {
		summary = rawSummary;
	} else {
		const desc = await client.notebookDescribe(notebookId).catch(() => null);
		if (desc) {
			summary = firstNonEmpty(desc.summary, desc.description, desc.text);
		}
	}

	return { id: notebookId, title, sources, ...(summary ? { summary } : {}) };
}

/**
 * Attach an existing NotebookLM notebook (and all of its sources) to an existing
 * LearnHarness chat session. Immediately unlocks `notebooklm_query` and
 * `notebooklm_create_artifact` for the session's Prober/Teacher agents, and
 * optionally launches Overview Video + Diagnostic Quiz generation on its sources.
 */
export async function attachNotebookToChat(params: {
	chatId: string;
	notebookId: string;
	generateStudio?: boolean;
}): Promise<{ state: NotebookLMSessionState; detail: NotebookLMNotebookDetail }> {
	const chat = stores.chatStore.getChat(params.chatId);
	if (!chat) throw new Error(`Chat not found: ${params.chatId}`);

	const detail = await getNotebookWithSources(params.notebookId);
	const cfg = readNotebookLMConfig();
	const existing = readNotebookLMSession(params.chatId);
	const topic = existing?.topic || chat.title || detail.title;
	const language = existing?.language ?? detectTopicLanguage(`${topic} ${detail.title}`, cfg.defaultLanguage);
	const isFa = language === "fa";

	const now = new Date().toISOString();
	const nextState: NotebookLMSessionState = {
		chatId: params.chatId,
		topic,
		language,
		researchMode: existing?.researchMode ?? cfg.researchMode,
		questionCount: existing?.questionCount ?? cfg.questionCount,
		quizDifficulty: existing?.quizDifficulty ?? cfg.quizDifficulty,
		stage: params.generateStudio ? "generating" : (existing?.stage && existing.stage !== "idle" ? existing.stage : "idle"),
		statusMessage: params.generateStudio
			? (isFa
				? `نوتبوک «${detail.title}» (${detail.sources.length} منبع) متصل شد؛ در حال ساخت فیلم آموزشی و آزمون…`
				: `Attached "${detail.title}" (${detail.sources.length} sources); generating overview video & quiz…`)
			: (isFa
				? `نوتبوک «${detail.title}» با ${detail.sources.length} منبع به این جلسه اضافه شد.`
				: `Attached NotebookLM "${detail.title}" with ${detail.sources.length} sources to this session.`),
		notebookId: detail.id,
		notebookTitle: detail.title,
		sources: detail.sources,
		video: params.generateStudio ? { status: "pending" } : (existing?.video ?? { status: "pending" }),
		quiz: params.generateStudio ? { status: "pending" } : (existing?.quiz ?? { status: "pending" }),
		summaryText: detail.summary ?? existing?.summaryText,
		qaHistory: existing?.qaHistory ?? [],
		reinforcements: existing?.reinforcements ?? [],
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};

	const saved = writeNotebookLMSession(nextState);
	if (params.generateStudio) {
		void runNotebookLMPipeline(params.chatId, { urls: [], filePaths: [], videoFormat: cfg.videoFormat });
	}
	return { state: saved, detail };
}

function firstNonEmpty(...values: unknown[]): string | undefined {
	for (const v of values) {
		if (typeof v === "string" && v.trim()) return v.trim();
	}
	return undefined;
}

/** Create a linked LearnHarness session and start the async NotebookLM pipeline. */
export function startNotebookLMSession(input: StartNotebookLMInput): { chatId: string; state: NotebookLMSessionState } {
	const topic = input.topic.trim();
	if (!topic) throw new Error("Topic is required");

	const cfg = readNotebookLMConfig();
	const language = detectTopicLanguage(topic, input.language ?? cfg.defaultLanguage);
	const researchMode = input.researchMode ?? cfg.researchMode;
	const questionCount = Math.max(2, Math.min(12, Math.round(input.questionCount ?? cfg.questionCount)));
	const quizDifficulty = input.quizDifficulty ?? cfg.quizDifficulty;

	// Create the underlying LearnHarness teaching session cleanly
	const chat = stores.chatStore.createChat(titleFromPrompt(topic));
	const strong = stores.settingsStore.readSettings()?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chat.id, {
			model: { provider: strong.model.provider, id: strong.model.id },
			thinkingLevel: strong.thinkingLevel,
		});
	}

	const initialSources: NotebookLMSourceItem[] = [...(input.existingSources ?? [])];
	for (const url of input.urls ?? []) {
		const trimmed = url.trim();
		if (trimmed) initialSources.push({ title: trimmed, type: "url", url: trimmed });
	}
	for (const fp of input.filePaths ?? []) {
		const trimmed = fp.trim();
		if (trimmed) initialSources.push({ title: path.basename(trimmed), type: "file", url: trimmed });
	}
	if (input.rawText?.trim()) {
		initialSources.push({ title: language === "fa" ? "یادداشت کاربر" : "User notes", type: "text" });
	}

	const existingId = input.existingNotebookId?.trim() || undefined;
	const now = new Date().toISOString();
	const state: NotebookLMSessionState = {
		chatId: chat.id,
		topic,
		language,
		researchMode,
		questionCount,
		quizDifficulty,
		stage: existingId ? "generating" : "researching",
		statusMessage: existingId
			? (language === "fa"
				? `نوتبوک «${input.existingNotebookTitle || "NotebookLM"}» متصل شد؛ در حال خواندن منابع و ساخت فیلم آموزشی و آزمون…`
				: `Connected notebook "${input.existingNotebookTitle || "NotebookLM"}"; loading sources and generating video & quiz…`)
			: (language === "fa"
				? "در حال ساخت نوتبوک و گردآوری منابع معتبر در NotebookLM…"
				: "Creating NotebookLM notebook and gathering grounded sources…"),
		...(existingId ? { notebookId: existingId, ...(input.existingNotebookTitle ? { notebookTitle: input.existingNotebookTitle } : {}) } : {}),
		sources: initialSources,
		video: { status: "pending" },
		quiz: { status: "pending" },
		qaHistory: [],
		reinforcements: [],
		createdAt: now,
		updatedAt: now,
	};

	const saved = writeNotebookLMSession(state);
	void runNotebookLMPipeline(chat.id, {
		urls: input.urls ?? [],
		filePaths: input.filePaths ?? [],
		rawText: input.rawText,
		videoFormat: cfg.videoFormat,
	});
	return { chatId: chat.id, state: saved };
}

export function retryNotebookLMSession(chatId: string): NotebookLMSessionState | null {
	const current = readNotebookLMSession(chatId);
	if (!current) return null;
	if (activePipelines.has(chatId)) return current;
	const cfg = readNotebookLMConfig();
	const reset = patchNotebookLMSession(chatId, (s) => ({
		...s,
		stage: s.notebookId ? "generating" : "researching",
		error: undefined,
		statusMessage: s.language === "fa" ? "در حال تلاش مجدد…" : "Retrying NotebookLM pipeline…",
		video: s.video.status === "completed" ? s.video : { status: "pending" },
		quiz: s.quiz.status === "completed" ? s.quiz : { status: "pending" },
	}));
	if (reset) {
		void runNotebookLMPipeline(chatId, { urls: [], filePaths: [], videoFormat: cfg.videoFormat });
	}
	return reset;
}

async function runNotebookLMPipeline(
	chatId: string,
	extras: { urls: string[]; filePaths: string[]; rawText?: string; videoFormat: "explainer" | "brief" },
): Promise<void> {
	if (activePipelines.has(chatId)) return;
	activePipelines.add(chatId);

	try {
		const initial = readNotebookLMSession(chatId);
		if (!initial) return;
		const client = getNotebookLMClient();
		const isFa = initial.language === "fa";

		let notebookId = initial.notebookId;
		const hasExplicitSources = extras.urls.length > 0 || extras.filePaths.length > 0 || Boolean(extras.rawText?.trim());

		// 1. Create notebook & ingest / research sources
		if (!notebookId) {
			if (!hasExplicitSources) {
				// Auto-research creates the notebook and finds web sources in one step
				const started = await client.researchStart({
					query: initial.topic,
					mode: initial.researchMode,
					source: "web",
					title: `LH: ${initial.topic.slice(0, 72)}`,
				});
				notebookId = started.notebook_id;
				if (!notebookId) {
					const created = await client.notebookCreate(`LH: ${initial.topic.slice(0, 72)}`);
					notebookId = created.notebook_id;
				}
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					notebookId,
					statusMessage: isFa
						? `نوتبوک ساخته شد؛ در حال جست‌وجو و انتخاب منابع (${initial.researchMode === "deep" ? "عمیق" : "سریع"})…`
						: `Notebook created; running ${initial.researchMode} web research…`,
				}));

				if (started.task_id && notebookId) {
					const discoveredSources = await pollAndImportResearch(client, notebookId, started.task_id, chatId, isFa);
					if (discoveredSources.length > 0) {
						patchNotebookLMSession(chatId, (s) => ({
							...s,
							sources: mergeSources(s.sources, discoveredSources),
						}));
					}
				}
			} else {
				const created = await client.notebookCreate(`LH: ${initial.topic.slice(0, 72)}`);
				notebookId = created.notebook_id;
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					notebookId,
					statusMessage: isFa ? "در حال افزودن منابع شما به نوتبوک…" : "Uploading your sources to NotebookLM…",
				}));

				for (const url of extras.urls) {
					if (url.trim()) await client.sourceAdd({ notebookId, sourceType: "url", url: url.trim(), wait: true });
				}
				for (const fp of extras.filePaths) {
					if (fp.trim()) await client.sourceAdd({ notebookId, sourceType: "file", filePath: fp.trim(), wait: true });
				}
				if (extras.rawText?.trim()) {
					await client.sourceAdd({
						notebookId,
						sourceType: "text",
						title: isFa ? "یادداشت‌های کاربر" : "Learner Notes",
						text: extras.rawText.trim(),
						wait: true,
					});
				}
			}
		}

		if (!notebookId) throw new Error("Failed to obtain NotebookLM notebook ID.");

		// If reusing an existing notebook, sync its authoritative source list + any extra attachments
		if (initial.notebookId) {
			const detail = await getNotebookWithSources(notebookId).catch(() => null);
			if (detail && detail.sources.length > 0) {
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					sources: mergeSources(detail.sources, s.sources),
					...(detail.summary && !s.summaryText ? { summaryText: detail.summary } : {}),
				}));
			}
			for (const url of extras.urls) {
				if (url.trim()) await client.sourceAdd({ notebookId, sourceType: "url", url: url.trim(), wait: true });
			}
			for (const fp of extras.filePaths) {
				if (fp.trim()) await client.sourceAdd({ notebookId, sourceType: "file", filePath: fp.trim(), wait: true });
			}
			if (extras.rawText?.trim()) {
				await client.sourceAdd({
					notebookId,
					sourceType: "text",
					title: isFa ? "یادداشت‌های کاربر" : "Learner Notes",
					text: extras.rawText.trim(),
					wait: true,
				});
			}
		}

		// Configure notebook chat prompt with LearnHarness-aligned grounding instructions (best-effort)
		await client.chatConfigure(notebookId, buildNotebookCustomPrompt(initial.topic, initial.language)).catch(() => undefined);

		// 2. Kick off Video Overview + Diagnostic Quiz + quick text summary IN PARALLEL
		patchNotebookLMSession(chatId, (s) => ({
			...s,
			stage: "generating",
			statusMessage: isFa
				? "در حال تولید هم‌زمان فیلم آموزشی و آزمون تشخیصی در NotebookLM…"
				: "Generating overview video and diagnostic quiz in parallel…",
			video: s.video.status === "completed" ? s.video : { ...s.video, status: "in_progress" },
			quiz: s.quiz.status === "completed" ? s.quiz : { ...s.quiz, status: "in_progress" },
		}));

		const currentState = readNotebookLMSession(chatId);
		const needVideo = currentState?.video.status !== "completed";
		const needQuiz = currentState?.quiz.status !== "completed";

		const [videoStart, quizStart] = await Promise.all([
			needVideo
				? client.studioCreate({
						notebookId,
						artifactType: "video",
						language: initial.language,
						videoFormat: extras.videoFormat,
						focusPrompt: buildVideoFocusPrompt(initial.topic, initial.language),
					}).catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) }))
				: Promise.resolve({ artifact_id: currentState?.video.artifactId }),
			needQuiz
				? client.studioCreate({
						notebookId,
						artifactType: "quiz",
						language: initial.language,
						difficulty: initial.quizDifficulty,
						questionCount: initial.questionCount,
						focusPrompt: buildQuizFocusPrompt(initial.topic, initial.language),
					}).catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) }))
				: Promise.resolve({ artifact_id: currentState?.quiz.artifactId }),
		]);

		const videoArtifactId = "artifact_id" in videoStart ? videoStart.artifact_id : undefined;
		const quizArtifactId = "artifact_id" in quizStart ? quizStart.artifact_id : undefined;

		patchNotebookLMSession(chatId, (s) => ({
			...s,
			video: "error" in videoStart
				? { status: "failed", error: videoStart.error }
				: { ...s.video, artifactId: videoArtifactId ?? s.video.artifactId, status: s.video.status === "completed" ? "completed" : "in_progress" },
			quiz: "error" in quizStart
				? { status: "failed", error: quizStart.error }
				: { ...s.quiz, artifactId: quizArtifactId ?? s.quiz.artifactId, status: s.quiz.status === "completed" ? "completed" : "in_progress" },
		}));

		// Fire a quick grounded overview summary in background so user has immediate reading material
		const summaryPromise = !currentState?.summaryText
			? client
					.notebookQuery(
						notebookId,
						isFa
							? `یک نقشه ذهنی کوتاه و شهودی (۴ تا ۶ نکته کلیدی) از مبحث «${initial.topic}» بر اساس منابع نوتبوک بنویس تا خواننده هم‌زمان با آماده شدن فیلم دید کلان پیدا کند.`
							: `Provide a concise, intuitive big-picture preview (4-6 key bullet points) of "${initial.topic}" grounded in the notebook sources so the learner has an orientation while the video renders.`,
					)
					.then((r) => {
						patchNotebookLMSession(chatId, (s) => ({ ...s, summaryText: r.answer }));
					})
					.catch(() => undefined)
			: Promise.resolve();

		// 3. Poll Studio until both Quiz and Video reach terminal state (max ~10 minutes)
		const deadline = Date.now() + 10 * 60_000;
		let videoDone = !needVideo || "error" in videoStart;
		let quizDone = !needQuiz || "error" in quizStart;

		while ((!videoDone || !quizDone) && Date.now() < deadline) {
			await sleep(6_000);
			const statusRaw = await client.studioStatus(notebookId).catch(() => null);
			if (!statusRaw) continue;
			const artifacts = extractArtifacts(statusRaw);

			if (!quizDone) {
				const qArt = findArtifact(artifacts, quizArtifactId, "quiz");
				if (qArt && isCompletedStatus(qArt.status)) {
					quizDone = true;
					try {
						const relPath = `${chatId}/quiz.json`;
						const dl = await client.downloadArtifact({
							notebookId,
							artifactType: "quiz",
							artifactId: qArt.id ?? quizArtifactId,
							outputFormat: "json",
							outputPath: relPath,
							wait: true,
						});
						const absPath = dl.savedPath && fs.existsSync(dl.savedPath)
							? dl.savedPath
							: path.join(notebooklmDownloadDir(), relPath);
						const rawJson = JSON.parse(fs.readFileSync(absPath, "utf-8"));
						const questions = normalizeNotebookLMQuizJson(rawJson);
						patchNotebookLMSession(chatId, (s) => ({
							...s,
							quiz: {
								artifactId: qArt.id ?? quizArtifactId,
								status: questions.length > 0 ? "completed" : "failed",
								localFile: "quiz.json",
								questions,
								...(questions.length === 0 ? { error: "Quiz artifact returned no parseable questions." } : {}),
								updatedAt: new Date().toISOString(),
							},
							statusMessage: videoDone
								? (isFa ? "فیلم آموزشی و آزمون آماده هستند." : "Overview video and diagnostic quiz are ready.")
								: (isFa ? "آزمون تشخیصی آماده شد؛ در حال تکمیل فیلم آموزشی…" : "Diagnostic quiz ready; finishing overview video…"),
						}));
					} catch (err) {
						patchNotebookLMSession(chatId, (s) => ({
							...s,
							quiz: { status: "failed", error: err instanceof Error ? err.message : String(err) },
						}));
					}
				} else if (qArt && isFailedStatus(qArt.status)) {
					quizDone = true;
					patchNotebookLMSession(chatId, (s) => ({
						...s,
						quiz: { status: "failed", error: qArt.error ?? "NotebookLM quiz generation failed." },
					}));
				}
			}

			if (!videoDone) {
				const vArt = findArtifact(artifacts, videoArtifactId, "video");
				if (vArt && isCompletedStatus(vArt.status)) {
					videoDone = true;
					try {
						const relPath = `${chatId}/overview.mp4`;
						await client.downloadArtifact({
							notebookId,
							artifactType: "video",
							artifactId: vArt.id ?? videoArtifactId,
							outputPath: relPath,
							wait: true,
						});
						patchNotebookLMSession(chatId, (s) => ({
							...s,
							stage: s.stage === "handed_off" || s.stage === "quiz_active" ? s.stage : "video_ready",
							video: {
								artifactId: vArt.id ?? videoArtifactId,
								status: "completed",
								localFile: "overview.mp4",
								url: vArt.url,
								updatedAt: new Date().toISOString(),
							},
							statusMessage: isFa
								? "فیلم آموزشی آماده تماشاست."
								: "Overview video is ready to watch.",
						}));
					} catch (err) {
						patchNotebookLMSession(chatId, (s) => ({
							...s,
							video: { status: "failed", error: err instanceof Error ? err.message : String(err) },
						}));
					}
				} else if (vArt && isFailedStatus(vArt.status)) {
					videoDone = true;
					patchNotebookLMSession(chatId, (s) => ({
						...s,
						video: { status: "failed", error: vArt.error ?? "NotebookLM video generation failed." },
					}));
				}
			}
		}

		await summaryPromise;

		// Finalize stage honestly if timeout or partial completion happened
		const finalState = readNotebookLMSession(chatId);
		if (finalState && finalState.stage === "generating") {
			if (finalState.video.status === "completed") {
				patchNotebookLMSession(chatId, (s) => ({ ...s, stage: "video_ready" }));
			} else if (finalState.quiz.status === "completed") {
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					stage: "video_ready",
					statusMessage: isFa
						? "آزمون آماده است (تولید ویدیو با خطا یا تاخیر مواجه شد؛ می‌توانید خلاصه را بخوانید و آزمون را شروع کنید)."
						: "Quiz is ready (video timed out or failed; you can review the summary and start the quiz).",
				}));
			} else {
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					stage: "error",
					error: s.video.error ?? s.quiz.error ?? "NotebookLM studio generation timed out.",
					statusMessage: isFa ? "تولید محتوا در NotebookLM کامل نشد." : "NotebookLM generation did not complete.",
				}));
			}
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		patchNotebookLMSession(chatId, (s) => ({
			...s,
			stage: "error",
			error: msg,
			statusMessage: s.language === "fa" ? "خطا در ارتباط با NotebookLM MCP" : "NotebookLM MCP error",
		}));
	} finally {
		activePipelines.delete(chatId);
	}
}

async function pollAndImportResearch(
	client: ReturnType<typeof getNotebookLMClient>,
	notebookId: string,
	taskId: string,
	chatId: string,
	isFa: boolean,
): Promise<NotebookLMSourceItem[]> {
	const deadline = Date.now() + 6 * 60_000;
	let discovered: NotebookLMSourceItem[] = [];

	while (Date.now() < deadline) {
		await sleep(4_000);
		const st = await client.researchStatus(notebookId, taskId).catch(() => null);
		if (!st) continue;
		const statusStr = String(st.status ?? st.state ?? "").toLowerCase();
		const rawSources = Array.isArray(st.sources) ? st.sources : [];
		if (rawSources.length > 0) {
			discovered = rawSources
				.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
				.map((x, idx) => ({
					title: typeof x.title === "string" && x.title.trim() ? x.title.trim() : `Source ${idx + 1}`,
					type: "web_research" as const,
					url: typeof x.url === "string" ? x.url : undefined,
				}));
			patchNotebookLMSession(chatId, (s) => ({
				...s,
				sources: mergeSources(s.sources, discovered),
				statusMessage: isFa
					? `${discovered.length} منبع پیدا شد؛ در حال وارد کردن به نوتبوک…`
					: `Found ${discovered.length} sources; importing into notebook…`,
			}));
		}
		if (statusStr === "completed" || statusStr === "done" || statusStr === "ready") {
			await client.researchImport(notebookId, taskId).catch(() => undefined);
			return discovered;
		}
		if (statusStr === "failed" || statusStr === "error") {
			return discovered;
		}
	}
	return discovered;
}

function mergeSources(existing: readonly NotebookLMSourceItem[], incoming: readonly NotebookLMSourceItem[]): NotebookLMSourceItem[] {
	const seen = new Set(existing.map((s) => s.url ?? s.title));
	const out = [...existing];
	for (const item of incoming) {
		const key = item.url ?? item.title;
		if (!seen.has(key)) {
			seen.add(key);
			out.push(item);
		}
	}
	return out;
}

interface ParsedStudioArtifact {
	id?: string;
	type: string;
	status: string;
	url?: string;
	error?: string;
}

function extractArtifacts(raw: Record<string, unknown>): ParsedStudioArtifact[] {
	const list = Array.isArray(raw.artifacts)
		? raw.artifacts
		: Array.isArray(raw.items)
			? raw.items
			: raw.artifact && typeof raw.artifact === "object"
				? [raw.artifact]
				: [];
	return list
		.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
		.map((item) => ({
			id: typeof item.artifact_id === "string" ? item.artifact_id : typeof item.id === "string" ? item.id : undefined,
			type: String(item.type ?? item.artifact_type ?? "").toLowerCase(),
			status: String(item.status ?? item.state ?? "").toLowerCase(),
			url: typeof item.url === "string" ? item.url : typeof item.video_url === "string" ? item.video_url : undefined,
			error: typeof item.error === "string" ? item.error : undefined,
		}));
}

function findArtifact(artifacts: readonly ParsedStudioArtifact[], artifactId: string | undefined, kind: string): ParsedStudioArtifact | undefined {
	if (artifactId) {
		const exact = artifacts.find((a) => a.id === artifactId);
		if (exact) return exact;
	}
	return artifacts.find((a) => a.type.includes(kind));
}

function isCompletedStatus(status: string): boolean {
	return status === "completed" || status === "ready" || status === "done" || status === "succeeded";
}

function isFailedStatus(status: string): boolean {
	return status === "failed" || status === "error" || status === "cancelled";
}

/** Grounded Q&A against the session's NotebookLM notebook (0 LLM API tokens). */
export async function askNotebookLM(chatId: string, question: string): Promise<{ answer: string; exchangeId: string }> {
	const session = readNotebookLMSession(chatId);
	if (!session?.notebookId) {
		throw new Error("NotebookLM notebook is not ready yet for this session.");
	}
	const q = question.trim();
	if (!q) throw new Error("Question cannot be empty.");

	const res = await getNotebookLMClient().notebookQuery(session.notebookId, q);
	const exchange = {
		id: `qa_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
		question: q,
		answer: res.answer,
		at: new Date().toISOString(),
	};
	patchNotebookLMSession(chatId, (s) => ({
		...s,
		qaHistory: [...(s.qaHistory ?? []), exchange],
	}));
	return { answer: res.answer, exchangeId: exchange.id };
}

/**
 * Grade the post-video diagnostic quiz deterministically (0 tokens) and
 * optionally inject the native `probe_done` + `HANDOFF_TEXT` messages into
 * LearnHarness's ChatRecord so Teacher Agent plans a gap-focused DAG.
 */
export function submitDiagnosticQuiz(params: {
	chatId: string;
	submissions: DiagnosticQuizSubmissionItem[];
	handoff?: boolean;
}): { state: NotebookLMSessionState; mastery: DiagnosticMasterySummary; handedOff: boolean } {
	const session = readNotebookLMSession(params.chatId);
	if (!session) throw new Error("Unknown NotebookLM session");
	const questions = session.quiz.questions ?? [];
	if (questions.length === 0) throw new Error("No diagnostic quiz questions available yet.");

	const mastery = evaluateDiagnosticQuiz(questions, params.submissions);
	let handedOff = session.stage === "handed_off";

	if (params.handoff && !handedOff) {
		const chat = stores.chatStore.getChat(params.chatId);
		if (!chat) throw new Error(`Chat not found: ${params.chatId}`);
		if (!hasProbeDone(chat.messages)) {
			const syntheticMessages = buildSyntheticProbeDoneMessages({
				chatId: params.chatId,
				topic: session.topic,
				notebookId: session.notebookId,
				mastery,
				sources: session.sources,
				language: session.language,
			});
			stores.chatStore.saveMessages(params.chatId, [...chat.messages, ...syntheticMessages]);
			emit("record-changed", { chatId: params.chatId });
		}
		handedOff = true;
	}

	const next = writeNotebookLMSession({
		...session,
		quizSubmission: params.submissions,
		mastery,
		stage: handedOff ? "handed_off" : "quiz_active",
		statusMessage: handedOff
			? (session.language === "fa"
				? "نتیجه آزمون به موتور LearnHarness تحویل داده شد."
				: "Diagnostic mastery profile handed off to LearnHarness Teacher.")
			: (session.language === "fa"
				? `آزمون تصحیح شد: ${mastery.correctCount} از ${mastery.total} پاسخ صحیح.`
				: `Quiz graded: ${mastery.correctCount}/${mastery.total} correct.`),
	});

	return { state: next, mastery, handedOff };
}

/** Trigger a targeted NotebookLM reinforcement artifact for weak DAG nodes. */
export async function createNotebookLMReinforcement(
	chatId: string,
	kind: NotebookLMReinforcementKind,
	focusPrompt: string,
): Promise<NotebookLMReinforcementItem> {
	const session = readNotebookLMSession(chatId);
	if (!session?.notebookId) throw new Error("NotebookLM notebook is not linked to this session.");
	const notebookId = session.notebookId;
	const id = `reinf_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
	const item: NotebookLMReinforcementItem = {
		id,
		kind,
		focusPrompt: focusPrompt.trim(),
		status: "in_progress",
		createdAt: new Date().toISOString(),
	};
	patchNotebookLMSession(chatId, (s) => ({
		...s,
		reinforcements: [...(s.reinforcements ?? []), item],
	}));

	try {
		const client = getNotebookLMClient();
		const created = await client.studioCreate({
			notebookId,
			artifactType: kind,
			language: session.language,
			focusPrompt: item.focusPrompt,
			videoFormat: kind === "video" ? "brief" : undefined,
		});

		const updatedItem: NotebookLMReinforcementItem = {
			...item,
			artifactId: created.artifact_id,
		};
		patchNotebookLMSession(chatId, (s) => ({
			...s,
			reinforcements: (s.reinforcements ?? []).map((r) => (r.id === id ? updatedItem : r)),
		}));

		// Poll asynchronously so tool/API returns fast
		void pollReinforcementCompletion(chatId, notebookId, updatedItem);
		return updatedItem;
	} catch (err) {
		const failed: NotebookLMReinforcementItem = {
			...item,
			status: "failed",
			error: err instanceof Error ? err.message : String(err),
		};
		patchNotebookLMSession(chatId, (s) => ({
			...s,
			reinforcements: (s.reinforcements ?? []).map((r) => (r.id === id ? failed : r)),
		}));
		return failed;
	}
}

async function pollReinforcementCompletion(
	chatId: string,
	notebookId: string,
	item: NotebookLMReinforcementItem,
): Promise<void> {
	const client = getNotebookLMClient();
	const deadline = Date.now() + 8 * 60_000;
	while (Date.now() < deadline) {
		await sleep(8_000);
		const st = await client.studioStatus(notebookId, item.artifactId).catch(() => null);
		if (!st) continue;
		const art = findArtifact(extractArtifacts(st), item.artifactId, item.kind);
		if (!art) continue;
		if (isCompletedStatus(art.status)) {
			const ext = item.kind === "video" ? "mp4" : item.kind === "audio" ? "m4a" : "json";
			const filename = `${item.id}.${ext}`;
			try {
				await client.downloadArtifact({
					notebookId,
					artifactType: item.kind,
					artifactId: art.id ?? item.artifactId,
					outputPath: `${chatId}/${filename}`,
					outputFormat: ext === "json" ? "json" : undefined,
					wait: true,
				});
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					reinforcements: (s.reinforcements ?? []).map((r) =>
						r.id === item.id ? { ...r, status: "completed", localFile: filename } : r,
					),
				}));
			} catch (err) {
				patchNotebookLMSession(chatId, (s) => ({
					...s,
					reinforcements: (s.reinforcements ?? []).map((r) =>
						r.id === item.id ? { ...r, status: "failed", error: err instanceof Error ? err.message : String(err) } : r,
					),
				}));
			}
			return;
		}
		if (isFailedStatus(art.status)) {
			patchNotebookLMSession(chatId, (s) => ({
				...s,
				reinforcements: (s.reinforcements ?? []).map((r) =>
					r.id === item.id ? { ...r, status: "failed", error: art.error ?? "Generation failed." } : r,
				),
			}));
			return;
		}
	}
}

/** Build the dependency-injected tool port for LearnHarness Teacher/Prober agents. */
export function createNotebookLMToolPort(chatId: string): NotebookLMToolPort | undefined {
	const session = readNotebookLMSession(chatId);
	if (!session?.notebookId) return undefined;
	return {
		notebookTitle: session.notebookTitle ?? session.topic,
		sourceTitles: session.sources.map((s) => s.title),
		querySources: async (question: string) => {
			try {
				const res = await askNotebookLM(chatId, question);
				return { ok: true, answer: res.answer };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		},
		createReinforcement: async (kind, focusPrompt) => {
			try {
				const item = await createNotebookLMReinforcement(chatId, kind, focusPrompt);
				return item.status === "failed"
					? { ok: false, error: item.error ?? "Failed to create artifact" }
					: { ok: true, item };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		},
	};
}

/** Build turn-fresh system-prompt instructions describing the attached NotebookLM notebook. */
export function notebookLMSystemInstructionsFor(chatId: string): string | undefined {
	const session = readNotebookLMSession(chatId);
	if (!session?.notebookId) return undefined;
	const text = buildNotebookLMSystemInstructions(session);
	return text || undefined;
}

export { deleteNotebookLMSession };
