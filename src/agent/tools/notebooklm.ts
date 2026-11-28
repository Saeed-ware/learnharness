/**
 * NotebookLM agent tools (dependency-injected via NotebookLMToolPort).
 *
 * Lives strictly in src/agent/ (never imports src/server or src/store).
 * Only registered when the active session is linked to a NotebookLM notebook,
 * keeping standard LearnHarness sessions untouched and LLM token usage low.
 */

import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { toToolResult } from "../tool-execute.ts";
import type { NotebookLMReinforcementItem, NotebookLMReinforcementKind } from "../../core/notebooklm.ts";

export interface NotebookLMToolPort {
	notebookTitle?: string;
	sourceTitles?: readonly string[];
	querySources: (question: string) => Promise<{ ok: boolean; answer?: string; error?: string }>;
	createReinforcement: (
		kind: NotebookLMReinforcementKind,
		focusPrompt: string,
	) => Promise<{ ok: boolean; item?: NotebookLMReinforcementItem; error?: string }>;
}

const NOTEBOOKLM_TOOL_TIMEOUT_MS = 120_000;

async function runWithNotebookTimeout<T>(
	toolName: string,
	run: () => Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	if (signal?.aborted) throw new Error("Operation aborted");
	let timer: ReturnType<typeof setTimeout> | undefined;
	return await new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(new Error("Operation aborted"));
		signal?.addEventListener("abort", onAbort, { once: true });
		timer = setTimeout(() => {
			reject(new Error(`Tool "${toolName}" timed out after 120s.`));
		}, NOTEBOOKLM_TOOL_TIMEOUT_MS);
		run().then(
			(val) => resolve(val),
			(err) => reject(err),
		);
	}).finally(() => {
		if (timer) clearTimeout(timer);
	});
}

const querySchema = Type.Object({
	question: Type.String({
		minLength: 2,
		description:
			"Focused question to ask the session's attached NotebookLM notebook sources (for example: 'List all main topics, periods, and key concepts covered in these sources' or a specific concept/citation question).",
	}),
});

const reinforcementSchema = Type.Object({
	kind: Type.Union([
		Type.Literal("flashcards"),
		Type.Literal("video"),
		Type.Literal("audio"),
		Type.Literal("mind_map"),
	], {
		description: "Type of targeted NotebookLM reinforcement artifact to generate for weak concepts.",
	}),
	focusPrompt: Type.String({
		minLength: 5,
		description: "Specific weak concepts, misconceptions, or DAG nodes this reinforcement artifact should focus on.",
	}),
});

export function notebooklmTools(port: NotebookLMToolPort): Record<string, AgentTool<any>> {
	const notebookHint = port.notebookTitle
		? ` Connected notebook: "${port.notebookTitle}"${port.sourceTitles?.length ? ` (sources: ${port.sourceTitles.slice(0, 6).join(", ")})` : ""}.`
		: "";

	const queryTool: AgentTool<typeof querySchema> = {
		name: "notebooklm_query",
		label: "notebooklm_query",
		description:
			"Query the learner's attached NotebookLM notebook sources directly for outlines, topics, facts, definitions, examples, or citations without loading raw documents into context." +
			notebookHint +
			" Always use this to read the attached study material instead of asking the learner what is inside the notebook.",
		parameters: querySchema,
		execute: async (_toolCallId, input, signal) => {
			const res = await runWithNotebookTimeout(
				"notebooklm_query",
				() => port.querySources(input.question),
				signal,
			);
			if (!res.ok || !res.answer) {
				return toToolResult({ ok: false, error: res.error ?? "NotebookLM source query failed." });
			}
			return toToolResult({
				text: res.answer,
				details: { ok: true, question: input.question },
			});
		},
	};

	const artifactTool: AgentTool<typeof reinforcementSchema> = {
		name: "notebooklm_create_artifact",
		label: "notebooklm_create_artifact",
		description:
			"Generate a targeted NotebookLM study artifact (flashcards, brief explainer video, audio overview, or mind_map) focused specifically on concepts the learner struggled with in this session." +
			notebookHint,
		parameters: reinforcementSchema,
		execute: async (_toolCallId, input, signal) => {
			const res = await runWithNotebookTimeout(
				"notebooklm_create_artifact",
				() => port.createReinforcement(input.kind, input.focusPrompt),
				signal,
			);
			if (!res.ok || !res.item) {
				return toToolResult({ ok: false, error: res.error ?? "Could not start NotebookLM reinforcement artifact." });
			}
			return toToolResult({
				text: `Started generating targeted NotebookLM ${input.kind} artifact (id: ${res.item.id}) focused on: ${input.focusPrompt}. It will appear in the session's NotebookLM Studio panel once ready.`,
				details: { ok: true, artifact: res.item },
			});
		},
	};

	return {
		notebooklm_query: queryTool,
		notebooklm_create_artifact: artifactTool,
	};
}
