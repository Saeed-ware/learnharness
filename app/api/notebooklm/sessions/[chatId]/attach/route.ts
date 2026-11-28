import { attachNotebookToChat } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(
	req: Request,
	context: { params: Promise<{ chatId: string }> },
) {
	const { chatId } = await context.params;
	let body: { notebookId?: unknown; generateStudio?: unknown };
	try {
		body = (await req.json()) as { notebookId?: unknown; generateStudio?: unknown };
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const notebookId = typeof body.notebookId === "string" ? body.notebookId.trim() : "";
	if (!notebookId) {
		return Response.json({ error: "notebookId is required" }, { status: 400 });
	}
	try {
		const res = await attachNotebookToChat({
			chatId,
			notebookId,
			generateStudio: Boolean(body.generateStudio),
		});
		return Response.json(res);
	} catch (err) {
		return Response.json(
			{ error: err instanceof Error ? err.message : "Could not attach NotebookLM notebook" },
			{ status: 500 },
		);
	}
}
