import { startNotebookLMSession } from "@/src/server";
import type { NotebookLMLanguage, NotebookLMQuizDifficulty, NotebookLMResearchMode, NotebookLMSourceItem } from "@/src/core";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
	let body: Record<string, unknown>;
	try {
		body = (await req.json()) as Record<string, unknown>;
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	const topic = typeof body.topic === "string" ? body.topic.trim() : "";
	if (!topic) {
		return Response.json({ error: "Topic is required" }, { status: 400 });
	}

	const urls = Array.isArray(body.urls)
		? body.urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
		: [];
	const filePaths = Array.isArray(body.filePaths)
		? body.filePaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
		: [];
	const rawText = typeof body.rawText === "string" ? body.rawText : undefined;
	const existingNotebookId = typeof body.existingNotebookId === "string" ? body.existingNotebookId.trim() : undefined;
	const existingNotebookTitle = typeof body.existingNotebookTitle === "string" ? body.existingNotebookTitle.trim() : undefined;
	const existingSources: NotebookLMSourceItem[] = Array.isArray(body.existingSources)
		? body.existingSources
				.filter((s): s is NotebookLMSourceItem => Boolean(s && typeof s === "object" && typeof (s as NotebookLMSourceItem).title === "string"))
		: [];

	try {
		const result = startNotebookLMSession({
			topic,
			language: body.language === "auto" || body.language === "fa" || body.language === "en"
				? (body.language as NotebookLMLanguage)
				: undefined,
			researchMode: body.researchMode === "fast" || body.researchMode === "deep"
				? (body.researchMode as NotebookLMResearchMode)
				: undefined,
			questionCount: typeof body.questionCount === "number" ? body.questionCount : undefined,
			quizDifficulty: body.quizDifficulty === "easy" || body.quizDifficulty === "medium" || body.quizDifficulty === "hard"
				? (body.quizDifficulty as NotebookLMQuizDifficulty)
				: undefined,
			urls,
			filePaths,
			rawText,
			...(existingNotebookId ? { existingNotebookId, existingNotebookTitle, existingSources } : {}),
		});
		return Response.json(result, { status: 201 });
	} catch (err) {
		return Response.json(
			{ error: err instanceof Error ? err.message : "Could not start NotebookLM session" },
			{ status: 500 },
		);
	}
}
