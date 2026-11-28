import { listUserNotebooks } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET() {
	try {
		const notebooks = await listUserNotebooks(100);
		return Response.json({ notebooks });
	} catch (err) {
		return Response.json(
			{ error: err instanceof Error ? err.message : "Could not load NotebookLM notebooks" },
			{ status: 500 },
		);
	}
}
