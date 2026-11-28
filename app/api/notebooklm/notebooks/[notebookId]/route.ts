import { getNotebookWithSources } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(
	_req: Request,
	context: { params: Promise<{ notebookId: string }> },
) {
	const { notebookId } = await context.params;
	if (!notebookId?.trim()) {
		return Response.json({ error: "notebookId is required" }, { status: 400 });
	}
	try {
		const notebook = await getNotebookWithSources(notebookId.trim());
		return Response.json({ notebook });
	} catch (err) {
		return Response.json(
			{ error: err instanceof Error ? err.message : "Could not load notebook sources" },
			{ status: 500 },
		);
	}
}
