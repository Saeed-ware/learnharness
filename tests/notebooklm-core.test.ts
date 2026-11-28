import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	buildNotebookLMSystemInstructions,
	buildSyntheticProbeDoneMessages,
	detectTopicLanguage,
	evaluateDiagnosticQuiz,
	hasProbeDone,
	normalizeNotebookLMQuizJson,
	phaseAt3Lh,
	sanitizeNotebookLMConfig,
} from "../src/core/index.ts";

describe("NotebookLM core logic", () => {
	it("detects Persian and English topics automatically", () => {
		assert.equal(detectTopicLanguage("الگوریتم پس‌انتشار خطا در شبکه‌های عصبی", "auto"), "fa");
		assert.equal(detectTopicLanguage("Backpropagation in neural networks", "auto"), "en");
		assert.equal(detectTopicLanguage("Backpropagation", "fa"), "fa");
		assert.equal(detectTopicLanguage("یادگیری عمیق", "en"), "en");
	});

	it("normalizes NotebookLM answerOptions JSON quiz format", () => {
		const raw = {
			questions: [
				{
					question: "Why does gradient descent move in the negative gradient direction?",
					answerOptions: [
						{ text: "Because the gradient points toward steepest ascent", isCorrect: true, rationale: "Negating it yields steepest descent." },
						{ text: "Because derivatives are always negative", isCorrect: false, rationale: "Derivatives can have any sign." },
					],
				},
			],
		};
		const parsed = normalizeNotebookLMQuizJson(raw);
		assert.equal(parsed.length, 1);
		assert.equal(parsed[0]!.correctOptionId, "opt_0");
		assert.equal(parsed[0]!.options.length, 2);
		assert.match(parsed[0]!.explanation ?? "", /steepest descent/i);
	});

	it("classifies mastered, fragile (low-confidence correct), and gap answers deterministically", () => {
		const questions = [
			{
				id: "q_1",
				prompt: "Concept A?",
				concept: "Concept A",
				options: [{ id: "opt_0", text: "Right A" }, { id: "opt_1", text: "Wrong A" }],
				correctOptionId: "opt_0",
			},
			{
				id: "q_2",
				prompt: "Concept B?",
				concept: "Concept B",
				options: [{ id: "opt_0", text: "Right B" }, { id: "opt_1", text: "Wrong B" }],
				correctOptionId: "opt_0",
			},
			{
				id: "q_3",
				prompt: "Concept C?",
				concept: "Concept C",
				options: [{ id: "opt_0", text: "Right C" }, { id: "opt_1", text: "Wrong C" }],
				correctOptionId: "opt_0",
			},
		];

		const mastery = evaluateDiagnosticQuiz(questions, [
			{ questionId: "q_1", selectedOptionId: "opt_0", dontKnow: false, confidence: "high" },
			{ questionId: "q_2", selectedOptionId: "opt_0", dontKnow: false, confidence: "low", reasoning: "Was mostly guessing" },
			{ questionId: "q_3", selectedOptionId: "opt_1", dontKnow: false, confidence: "high", reasoning: "Confused sign" },
		]);

		assert.equal(mastery.total, 3);
		assert.equal(mastery.correctCount, 2);
		assert.equal(mastery.masteredCount, 1);
		assert.equal(mastery.fragileCount, 1);
		assert.equal(mastery.gapCount, 1);
		assert.equal(mastery.scorePercent, 67);
		assert.equal(mastery.items[0]!.bucket, "mastered");
		assert.equal(mastery.items[1]!.bucket, "fragile");
		assert.equal(mastery.items[2]!.bucket, "gap");
	});

	it("builds synthetic probe_done messages recognized natively by hasProbeDone and phaseAt3Lh", () => {
		const mastery = evaluateDiagnosticQuiz(
			[
				{
					id: "q_1",
					prompt: "What is backpropagation?",
					concept: "Chain rule in backprop",
					options: [{ id: "opt_0", text: "Reverse-mode autodiff" }, { id: "opt_1", text: "Random search" }],
					correctOptionId: "opt_0",
				},
			],
			[{ questionId: "q_1", selectedOptionId: "opt_1", dontKnow: false, confidence: "medium" }],
		);

		const messages = buildSyntheticProbeDoneMessages({
			chatId: "chat_test_1",
			topic: "Backpropagation",
			notebookId: "nb_123",
			mastery,
			sources: [{ title: "Deep Learning Book", type: "web_research" }],
			language: "en",
		});

		assert.equal(messages.length, 4);
		assert.equal(hasProbeDone(messages), true);
		assert.equal(phaseAt3Lh(messages), "plan");
	});

	it("sanitizes NotebookLMConfig safely", () => {
		const cfg = sanitizeNotebookLMConfig({
			defaultLanguage: "fa",
			researchMode: "deep",
			questionCount: 99,
			quizDifficulty: "hard",
			videoFormat: "brief",
		});
		assert.equal(cfg.defaultLanguage, "fa");
		assert.equal(cfg.researchMode, "deep");
		assert.equal(cfg.questionCount, 12);
		assert.equal(cfg.quizDifficulty, "hard");
		assert.equal(cfg.videoFormat, "brief");
	});

	it("builds clear agent system instructions naming attached NotebookLM notebook and sources", () => {
		const text = buildNotebookLMSystemInstructions({
			chatId: "chat_1",
			topic: "I want to learn physics",
			language: "en",
			researchMode: "fast",
			questionCount: 6,
			quizDifficulty: "medium",
			stage: "idle",
			statusMessage: "Attached",
			notebookId: "nb_abc",
			notebookTitle: "Intro to Modern Physics",
			sources: [
				{ title: "Lecture Notes 01.pdf", type: "file" },
				{ title: "مقدمه فیزیک مدرن", type: "file" },
			],
			video: { status: "pending" },
			quiz: { status: "pending" },
			qaHistory: [],
			reinforcements: [],
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		});
		assert.match(text, /Intro to Modern Physics/);
		assert.match(text, /Lecture Notes 01\.pdf/);
		assert.match(text, /مقدمه فیزیک مدرن/);
		assert.match(text, /notebooklm_query/);
	});
});
