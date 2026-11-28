import { askNotebookLM } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(
	req: Request,
	context: { params: Promise<{ chatId: string }> },
) {
	const { chatId } = await context.params;
	let body: { question?: unknown };
	try {
		body = (await req.json()) as { question?: unknown };
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const question = typeof body.question === "string" ? body.question.trim() : "";
	if (!question) {
		return Response.json({ error: "Question is required" }, { status: 400 });
	}
	try {
		const res = await askNotebookLM(chatId, question);
		return Response.json(res);
	} catch (err) {
		return Response.json(
			{ error: err instanceof Error ? err.message : "NotebookLM query failed" },
			{ status: 500 },
		);
	}
}
