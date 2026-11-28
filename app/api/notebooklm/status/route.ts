import { getNotebookLMHealth, updateNotebookLMConfig } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	const health = await getNotebookLMHealth();
	return Response.json(health);
}

export async function PUT(req: Request) {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const config = updateNotebookLMConfig(body);
	return Response.json({ config });
}
