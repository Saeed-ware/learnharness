import {
	createNotebookLMReinforcement,
	readNotebookLMSession,
	retryNotebookLMSession,
} from "@/src/server";
import type { NotebookLMReinforcementKind } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET(
	_req: Request,
	context: { params: Promise<{ chatId: string }> },
) {
	const { chatId } = await context.params;
	const state = readNotebookLMSession(chatId);
	if (!state) return Response.json({ state: null }, { status: 200 });
	return Response.json({ state });
}

export async function POST(
	req: Request,
	context: { params: Promise<{ chatId: string }> },
) {
	const { chatId } = await context.params;
	let body: Record<string, unknown>;
	try {
		body = (await req.json()) as Record<string, unknown>;
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	if (body.action === "retry") {
		const state = retryNotebookLMSession(chatId);
		if (!state) return Response.json({ error: "NotebookLM session not found" }, { status: 404 });
		return Response.json({ state });
	}

	if (body.action === "reinforce") {
		const kind = body.kind;
		const focusPrompt = typeof body.focusPrompt === "string" ? body.focusPrompt.trim() : "";
		if (kind !== "video" && kind !== "audio" && kind !== "flashcards" && kind !== "mind_map") {
			return Response.json({ error: "Invalid reinforcement kind" }, { status: 400 });
		}
		if (!focusPrompt) {
			return Response.json({ error: "focusPrompt is required" }, { status: 400 });
		}
		try {
			const item = await createNotebookLMReinforcement(chatId, kind as NotebookLMReinforcementKind, focusPrompt);
			return Response.json({ item });
		} catch (err) {
			return Response.json({ error: err instanceof Error ? err.message : "Reinforcement failed" }, { status: 500 });
		}
	}

	return Response.json({ error: "Unsupported action" }, { status: 400 });
}
