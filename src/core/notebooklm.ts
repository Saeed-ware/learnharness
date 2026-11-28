/**
 * NotebookLM × LearnHarness shared domain contracts and pure logic.
 *
 * Browser-safe: no Node builtins, no filesystem, no network.
 * Exported through src/core/index.ts so both components/ and src/server/
 * share one authoritative schema and deterministic grading logic.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { PROBE_DONE_ACK_TEXT, type ProbeAssessment, type ProbeStrand } from "./contracts/probe.ts";
import { newHandoffMessage, newMessageId, newUserMessage, type LhMessage } from "./native-messages.ts";

export type NotebookLMStage =
	| "idle"
	| "researching"
	| "generating"
	| "video_ready"
	| "quiz_active"
	| "handed_off"
	| "error";

export type NotebookLMLanguage = "auto" | "fa" | "en";
export type ResolvedNotebookLMLanguage = "fa" | "en";
export type NotebookLMResearchMode = "fast" | "deep";
export type NotebookLMQuizDifficulty = "easy" | "medium" | "hard";
export type NotebookLMVideoFormat = "explainer" | "brief";
export type NotebookLMReinforcementKind = "video" | "audio" | "flashcards" | "mind_map";

export interface NotebookLMConfig {
	/** Optional explicit path/command to notebooklm-mcp binary. Empty = auto-detect. */
	command?: string;
	defaultLanguage: NotebookLMLanguage;
	researchMode: NotebookLMResearchMode;
	questionCount: number;
	quizDifficulty: NotebookLMQuizDifficulty;
	videoFormat: NotebookLMVideoFormat;
}

export const DEFAULT_NOTEBOOKLM_CONFIG: NotebookLMConfig = {
	defaultLanguage: "auto",
	researchMode: "fast",
	questionCount: 6,
	quizDifficulty: "medium",
	videoFormat: "explainer",
};

export interface NotebookLMSourceItem {
	id?: string;
	title: string;
	type: "url" | "text" | "file" | "web_research";
	url?: string;
}

export interface NotebookLMNotebookSummary {
	id: string;
	title: string;
	sourceCount: number;
	updatedAt?: string;
}

export interface NotebookLMNotebookDetail {
	id: string;
	title: string;
	sources: NotebookLMSourceItem[];
	summary?: string;
}

export interface NotebookLMQuizOption {
	id: string;
	text: string;
	rationale?: string;
}

export interface NotebookLMQuizQuestion {
	id: string;
	prompt: string;
	options: NotebookLMQuizOption[];
	correctOptionId: string;
	explanation?: string;
	concept?: string;
}

export type ConfidenceLevel = "low" | "medium" | "high";
export type MasteryBucket = "mastered" | "fragile" | "gap";

export interface DiagnosticQuizSubmissionItem {
	questionId: string;
	selectedOptionId: string | null;
	dontKnow: boolean;
	confidence: ConfidenceLevel;
	reasoning?: string;
}

export interface DiagnosticQuestionResult {
	questionId: string;
	concept: string;
	prompt: string;
	isCorrect: boolean;
	dontKnow: boolean;
	confidence: ConfidenceLevel;
	bucket: MasteryBucket;
	selectedText: string | null;
	correctText: string;
	reasoning?: string;
	explanation?: string;
}

export interface DiagnosticMasterySummary {
	total: number;
	correctCount: number;
	masteredCount: number;
	fragileCount: number;
	gapCount: number;
	scorePercent: number;
	completedAt: string;
	items: DiagnosticQuestionResult[];
}

export interface NotebookLMArtifactState {
	artifactId?: string;
	status: "pending" | "in_progress" | "completed" | "failed";
	localFile?: string;
	url?: string;
	error?: string;
	updatedAt?: string;
}

export interface NotebookLMQuizArtifactState extends NotebookLMArtifactState {
	questions?: NotebookLMQuizQuestion[];
}

export interface NotebookLMQAExchange {
	id: string;
	question: string;
	answer: string;
	at: string;
}

export interface NotebookLMReinforcementItem {
	id: string;
	kind: NotebookLMReinforcementKind;
	focusPrompt: string;
	status: "in_progress" | "completed" | "failed";
	artifactId?: string;
	localFile?: string;
	error?: string;
	createdAt: string;
}

export interface NotebookLMSessionState {
	chatId: string;
	topic: string;
	language: ResolvedNotebookLMLanguage;
	researchMode: NotebookLMResearchMode;
	questionCount: number;
	quizDifficulty: NotebookLMQuizDifficulty;
	stage: NotebookLMStage;
	statusMessage: string;
	notebookId?: string;
	notebookTitle?: string;
	sources: NotebookLMSourceItem[];
	video: NotebookLMArtifactState;
	quiz: NotebookLMQuizArtifactState;
	summaryText?: string;
	quizSubmission?: DiagnosticQuizSubmissionItem[];
	mastery?: DiagnosticMasterySummary;
	qaHistory: NotebookLMQAExchange[];
	reinforcements: NotebookLMReinforcementItem[];
	error?: string;
	createdAt: string;
	updatedAt: string;
}

export type NotebookLMAuthStatus = "configured" | "not_configured" | "stale" | "unverified" | "error" | "unavailable";

export interface NotebookLMHealthSnapshot {
	connected: boolean;
	authStatus: NotebookLMAuthStatus;
	command?: string;
	version?: string;
	activeProfile?: string;
	message: string;
	config: NotebookLMConfig;
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

const PERSIAN_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** Detect Persian vs English when preference is "auto". */
export function detectTopicLanguage(topic: string, preferred: NotebookLMLanguage = "auto"): ResolvedNotebookLMLanguage {
	if (preferred === "fa" || preferred === "en") return preferred;
	return PERSIAN_ARABIC_RE.test(topic) ? "fa" : "en";
}

/** Sanitize untrusted NotebookLMConfig payloads (clamp-never-throw). */
export function sanitizeNotebookLMConfig(raw: unknown): NotebookLMConfig {
	const out: NotebookLMConfig = { ...DEFAULT_NOTEBOOKLM_CONFIG };
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	const r = raw as Record<string, unknown>;
	if (typeof r.command === "string") {
		const trimmed = r.command.trim();
		if (trimmed) out.command = trimmed;
	}
	if (r.defaultLanguage === "auto" || r.defaultLanguage === "fa" || r.defaultLanguage === "en") {
		out.defaultLanguage = r.defaultLanguage;
	}
	if (r.researchMode === "fast" || r.researchMode === "deep") {
		out.researchMode = r.researchMode;
	}
	if (typeof r.questionCount === "number" && Number.isFinite(r.questionCount)) {
		out.questionCount = Math.max(2, Math.min(12, Math.round(r.questionCount)));
	}
	if (r.quizDifficulty === "easy" || r.quizDifficulty === "medium" || r.quizDifficulty === "hard") {
		out.quizDifficulty = r.quizDifficulty;
	}
	if (r.videoFormat === "explainer" || r.videoFormat === "brief") {
		out.videoFormat = r.videoFormat;
	}
	return out;
}

/**
 * Normalize NotebookLM's exported quiz JSON into a strict NotebookLMQuizQuestion[].
 * Supports the known NotebookLM export shapes:
 *  - { questions: [{ question, answerOptions: [{ text, isCorrect, rationale }], hint }] }
 *  - { quiz: [...] }
 *  - Array of { prompt/question, options: [{ id, text, isCorrect }], correctAnswer/answer }
 */
export function normalizeNotebookLMQuizJson(raw: unknown): NotebookLMQuizQuestion[] {
	let list: unknown[] = [];
	if (Array.isArray(raw)) {
		list = raw;
	} else if (raw && typeof raw === "object") {
		const obj = raw as Record<string, unknown>;
		if (Array.isArray(obj.questions)) list = obj.questions;
		else if (Array.isArray(obj.quiz)) list = obj.quiz;
		else if (Array.isArray(obj.items)) list = obj.items;
	}

	const normalized: NotebookLMQuizQuestion[] = [];
	for (let qi = 0; qi < list.length; qi++) {
		const item = list[qi];
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const rec = item as Record<string, unknown>;
		const prompt = firstString(rec.question, rec.prompt, rec.text, rec.stem);
		if (!prompt) continue;

		const rawOptions = Array.isArray(rec.answerOptions)
			? rec.answerOptions
			: Array.isArray(rec.options)
				? rec.options
				: Array.isArray(rec.choices)
					? rec.choices
					: [];

		const options: NotebookLMQuizOption[] = [];
		let correctOptionId = "";
		let fallbackExplanation = firstString(rec.explanation, rec.rationale, rec.hint);

		for (let oi = 0; oi < rawOptions.length; oi++) {
			const opt = rawOptions[oi];
			const optId = `opt_${oi}`;
			if (typeof opt === "string") {
				const text = opt.trim();
				if (!text) continue;
				options.push({ id: optId, text });
			} else if (opt && typeof opt === "object" && !Array.isArray(opt)) {
				const o = opt as Record<string, unknown>;
				const text = firstString(o.text, o.label, o.option, o.value);
				if (!text) continue;
				const rationale = firstString(o.rationale, o.explanation);
				options.push({ id: optId, text, ...(rationale ? { rationale } : {}) });
				if (o.isCorrect === true || o.correct === true) {
					correctOptionId = optId;
					if (rationale && !fallbackExplanation) fallbackExplanation = rationale;
				}
			}
		}

		if (options.length < 2) continue;

		// Resolve correctOptionId if supplied as index, letter, or answer text
		if (!correctOptionId) {
			const rawAnswer = rec.correctAnswer ?? rec.correctOptionId ?? rec.answer ?? rec.correctIndex;
			if (typeof rawAnswer === "number" && rawAnswer >= 0 && rawAnswer < options.length) {
				correctOptionId = options[rawAnswer]!.id;
			} else if (typeof rawAnswer === "string") {
				const trimmed = rawAnswer.trim();
				const byId = options.find((o) => o.id === trimmed);
				if (byId) {
					correctOptionId = byId.id;
				} else if (/^[A-Za-z]$/.test(trimmed)) {
					const idx = trimmed.toUpperCase().charCodeAt(0) - 65;
					if (idx >= 0 && idx < options.length) correctOptionId = options[idx]!.id;
				} else {
					const byText = options.find((o) => o.text.toLowerCase() === trimmed.toLowerCase());
					if (byText) correctOptionId = byText.id;
				}
			}
		}

		if (!correctOptionId) correctOptionId = options[0]!.id;

		const concept = firstString(rec.concept, rec.topic, rec.tag) ?? deriveConceptLabel(prompt, qi + 1);
		normalized.push({
			id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `q_${qi + 1}`,
			prompt,
			options,
			correctOptionId,
			...(fallbackExplanation ? { explanation: fallbackExplanation } : {}),
			concept,
		});
	}

	return normalized;
}

function firstString(...values: unknown[]): string | undefined {
	for (const v of values) {
		if (typeof v === "string" && v.trim()) return v.trim();
	}
	return undefined;
}

function deriveConceptLabel(prompt: string, index: number): string {
	const cleaned = prompt.replace(/[؟?!.:\n]+/g, " ").trim();
	const words = cleaned.split(/\s+/).slice(0, 6).join(" ");
	return words ? `${words}${cleaned.split(/\s+/).length > 6 ? "…" : ""}` : `Concept ${index}`;
}

/**
 * Deterministic Mastery & Blind-Spot Matrix evaluator (0 LLM tokens).
 * Classifies every diagnostic quiz item into:
 *  - "mastered": correct answer + high/medium confidence
 *  - "fragile":  correct answer + low confidence (lucky guess / shaky intuition)
 *  - "gap":      wrong answer or explicit "I don't know"
 */
export function evaluateDiagnosticQuiz(
	questions: readonly NotebookLMQuizQuestion[],
	submissions: readonly DiagnosticQuizSubmissionItem[],
): DiagnosticMasterySummary {
	const subMap = new Map(submissions.map((s) => [s.questionId, s]));
	const items: DiagnosticQuestionResult[] = [];
	let correctCount = 0;
	let masteredCount = 0;
	let fragileCount = 0;
	let gapCount = 0;

	for (const q of questions) {
		const sub = subMap.get(q.id);
		const dontKnow = sub ? sub.dontKnow || sub.selectedOptionId === null : true;
		const confidence: ConfidenceLevel = sub?.confidence ?? "low";
		const selectedOption = !dontKnow && sub?.selectedOptionId
			? q.options.find((o) => o.id === sub.selectedOptionId)
			: undefined;
		const correctOption = q.options.find((o) => o.id === q.correctOptionId) ?? q.options[0]!;
		const isCorrect = !dontKnow && selectedOption?.id === q.correctOptionId;

		let bucket: MasteryBucket;
		if (!isCorrect) {
			bucket = "gap";
			gapCount++;
		} else if (confidence === "low") {
			bucket = "fragile";
			correctCount++;
			fragileCount++;
		} else {
			bucket = "mastered";
			correctCount++;
			masteredCount++;
		}

		const rationale = selectedOption?.rationale && !isCorrect
			? `${selectedOption.rationale}${q.explanation ? ` — ${q.explanation}` : ""}`
			: (q.explanation ?? correctOption.rationale);

		items.push({
			questionId: q.id,
			concept: q.concept ?? deriveConceptLabel(q.prompt, items.length + 1),
			prompt: q.prompt,
			isCorrect,
			dontKnow,
			confidence,
			bucket,
			selectedText: selectedOption?.text ?? null,
			correctText: correctOption.text,
			...(sub?.reasoning?.trim() ? { reasoning: sub.reasoning.trim() } : {}),
			...(rationale ? { explanation: rationale } : {}),
		});
	}

	const total = items.length;
	const scorePercent = total > 0 ? Math.round((correctCount / total) * 100) : 0;

	return {
		total,
		correctCount,
		masteredCount,
		fragileCount,
		gapCount,
		scorePercent,
		completedAt: new Date().toISOString(),
		items,
	};
}

/**
 * Convert a completed post-video DiagnosticMasterySummary into LearnHarness's
 * canonical ProbeAssessment (used as the input of `probe_done` so Teacher Agent
 * plans a gap-focused DAG immediately via `plan_init`).
 */
export function buildProbeAssessmentFromMastery(
	topic: string,
	mastery: DiagnosticMasterySummary,
	sources: readonly NotebookLMSourceItem[],
	language: ResolvedNotebookLMLanguage = "en",
): ProbeAssessment {
	const strands: ProbeStrand[] = [];

	const gaps = mastery.items.filter((i) => i.bucket === "gap");
	const fragiles = mastery.items.filter((i) => i.bucket === "fragile");
	const mastered = mastery.items.filter((i) => i.bucket === "mastered");

	for (const item of gaps) {
		const parts = [
			`Observed gap after watching the NotebookLM overview video.`,
			`Question: "${item.prompt}"`,
			item.dontKnow
				? `Learner explicitly reported "I don't know" (confidence: ${item.confidence}).`
				: `Learner chose "${item.selectedText ?? "?"}" (confidence: ${item.confidence}) instead of "${item.correctText}".`,
		];
		if (item.reasoning) parts.push(`Learner's reasoning: "${item.reasoning}"`);
		if (item.explanation) parts.push(`Grounded reference: ${item.explanation}`);
		strands.push({
			strand: `[GAP] ${item.concept}`,
			assessment: parts.join(" "),
		});
	}

	for (const item of fragiles) {
		const parts = [
			`Fragile / low-confidence correct answer after watching the overview video.`,
			`Question: "${item.prompt}" — answered "${item.correctText}" with LOW confidence.`,
		];
		if (item.reasoning) parts.push(`Learner's reasoning: "${item.reasoning}"`);
		parts.push(`Needs a quick active prediction/explanation check so understanding becomes self-evident rather than a guess.`);
		strands.push({
			strand: `[FRAGILE] ${item.concept}`,
			assessment: parts.join(" "),
		});
	}

	if (mastered.length > 0) {
		strands.push({
			strand: "[MASTERED] Solid baseline from video overview",
			assessment:
				`Learner answered ${mastered.length}/${mastery.total} concepts accurately with ${mastered.map((m) => m.confidence).includes("high") ? "solid" : "moderate"} confidence: ` +
				mastered.map((m) => `"${m.concept}"`).join(", ") +
				`. Treat these as established floor nodes in the DAG and build directly from them.`,
		});
	}

	if (strands.length === 0) {
		strands.push({
			strand: topic,
			assessment: "Completed NotebookLM overview video. Ready for dependency-mapped teaching from first principles.",
		});
	}

	const sourceList = sources.slice(0, 6).map((s) => s.title).join(", ");
	const langInstruction = language === "fa"
		? "Conduct the lesson, plan node titles, explanations, and quizzes in natural Persian (فارسی), preserving standard technical terms where helpful."
		: "Conduct the lesson in clear English.";

	const summary = [
		`Post-video NotebookLM diagnostic completed for "${topic}" (${mastery.correctCount}/${mastery.total} correct — ${mastery.scorePercent}%).`,
		`Mastered: ${mastery.masteredCount}, Fragile (low-confidence): ${mastery.fragileCount}, Gaps/Misconceptions: ${mastery.gapCount}.`,
		sourceList ? `Grounded NotebookLM sources: ${sourceList}.` : "",
		`Prioritize [GAP] strands first in plan_init, reinforce [FRAGILE] strands with active prediction checks, and skip re-lecturing [MASTERED] basics. Use notebooklm_query whenever exact definitions, examples, or citations from the learner's sources help.`,
		langInstruction,
	].filter(Boolean).join(" ");

	return { strands, summary };
}

/**
 * Construct authentic native LearnHarness messages representing the completed
 * NotebookLM Video + Diagnostic Quiz probe handoff:
 *  1. User message stating the learning goal
 *  2. Synthetic assistant message invoking `probe_done` with the mastery assessment
 *  3. ToolResult ack (`details: { ok: true }`) -> flips `hasProbeDone` to true!
 *  4. Canonical `probe-handoff` marker -> cues Teacher Agent to call `plan_init`!
 */
export function buildSyntheticProbeDoneMessages(params: {
	chatId: string;
	topic: string;
	notebookId?: string;
	mastery: DiagnosticMasterySummary;
	sources: readonly NotebookLMSourceItem[];
	language: ResolvedNotebookLMLanguage;
}): LhMessage[] {
	const { chatId, topic, notebookId, mastery, sources, language } = params;
	const assessment = buildProbeAssessmentFromMastery(topic, mastery, sources, language);
	const now = Date.now();
	const callId = `call_nlm_probe_${chatId}`;

	const introLine = language === "fa"
		? `می‌خواهم مبحث «${topic}» را یاد بگیرم. فیلم آموزشی NotebookLM را دیدم و آزمون تشخیصی را انجام دادم (نتیجه: ${mastery.correctCount} از ${mastery.total} — ${mastery.gapCount} شکاف یادگیری و ${mastery.fragileCount} مورد کم‌اطمینان). لطفاً بر اساس نقاط ضعفم نقشه یادگیری (DAG) بساز و مرحله‌به‌مرحله آموزش بده.`
		: `I want to learn "${topic}". I watched the NotebookLM overview video and completed the diagnostic quiz (${mastery.correctCount}/${mastery.total} correct — ${mastery.gapCount} gaps, ${mastery.fragileCount} low-confidence). Please build a focused DAG plan around my weak spots and teach me step by step.`;

	const userMsg = newUserMessage(introLine);

	const syntheticAssistant: LhMessage & AssistantMessage = {
		id: newMessageId(),
		role: "assistant",
		content: [
			{
				type: "toolCall",
				id: callId,
				name: "probe_done",
				arguments: {
					assessment: {
						strands: assessment.strands.map((s) => ({ strand: s.strand, assessment: s.assessment })),
						...(assessment.summary ? { summary: assessment.summary } : {}),
					},
				},
			},
		],
		api: "faux",
		provider: "synthetic",
		model: "notebooklm-diagnostic",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: now + 1,
	};

	const probeResult: LhMessage & ToolResultMessage = {
		id: newMessageId(),
		role: "toolResult",
		toolCallId: callId,
		toolName: "probe_done",
		content: [{ type: "text", text: PROBE_DONE_ACK_TEXT }],
		details: { ok: true, source: "notebooklm", ...(notebookId ? { notebookId } : {}) },
		isError: false,
		timestamp: now + 2,
	};

	const handoff = newHandoffMessage(chatId);
	handoff.timestamp = now + 3;

	return [userMsg, syntheticAssistant, probeResult, handoff];
}

/**
 * Build concise, authoritative system-prompt instructions informing LearnHarness's
 * Prober, Teacher, and Practice agents about the attached NotebookLM notebook
 * and all of its sources. Composed fresh per turn so mid-chat attachments take
 * effect immediately without mutating transcript history.
 */
export function buildNotebookLMSystemInstructions(session: NotebookLMSessionState): string {
	if (!session.notebookId) return "";
	const title = session.notebookTitle?.trim() || session.topic || "Attached NotebookLM Notebook";
	const sourceLines =
		session.sources.length > 0
			? session.sources.map((s) => `- ${s.title} (${s.type})`).join("\n")
			: "- (Sources exist inside the connected NotebookLM notebook — call `notebooklm_query` to inspect them.)";

	const lines = [
		"## Attached NotebookLM Notebook (Active Grounded Study Sources)",
		"The learner has ALREADY attached a NotebookLM notebook directly to this session:",
		`- **Notebook title:** ${title}`,
		`- **Attached sources (${session.sources.length}):**`,
		sourceLines,
	];

	if (session.summaryText?.trim()) {
		lines.push("", `**Notebook overview:** ${session.summaryText.trim().slice(0, 1200)}`);
	}

	lines.push(
		"",
		"**Mandatory rules for this attached notebook:**",
		"1. NEVER tell the learner you cannot see the attached notebook or ask them which notebook/files they mean — it is already attached above.",
		"2. Call `notebooklm_query` IMMEDIATELY whenever you need the outline, chapters, key concepts, definitions, study guide items, or details from these sources before probing, planning (`plan_init`), or teaching.",
		"3. Keep your probing questions, DAG plan, and explanations strictly grounded in these attached NotebookLM sources.",
		"4. You may also call `notebooklm_create_artifact` (`flashcards`, `video`, `audio`, `mind_map`) when targeted reinforcement on weak concepts would help the learner.",
	);

	return lines.join("\n");
}

