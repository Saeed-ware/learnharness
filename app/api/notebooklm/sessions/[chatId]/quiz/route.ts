import { submitDiagnosticQuiz } from "@/src/server";
import type { ConfidenceLevel, DiagnosticQuizSubmissionItem } from "@/src/core";

export const dynamic = "force-dynamic";

function parseSubmissions(raw: unknown): DiagnosticQuizSubmissionItem[] {
	if (!Array.isArray(raw)) return [];
	const out: DiagnosticQuizSubmissionItem[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const r = item as Record<string, unknown>;
		if (typeof r.questionId !== "string" || !r.questionId.trim()) continue;
		const confidence: ConfidenceLevel =
			r.confidence === "high" || r.confidence === "medium" || r.confidence === "low" ? r.confidence : "low";
		out.push({
			questionId: r.questionId.trim(),
			selectedOptionId: typeof r.selectedOptionId === "string" ? r.selectedOptionId : null,
			dontKnow: Boolean(r.dontKnow),
			confidence,
			...(typeof r.reasoning === "string" && r.reasoning.trim() ? { reasoning: r.reasoning.trim() } : {}),
		});
	}
	return out;
}

export async function POST(
	req: Request,
	context: { params: Promise<{ chatId: string }> },
) {
	const { chatId } = await context.params;
	let body: { submissions?: unknown; handoff?: unknown };
	try {
		body = (await req.json()) as { submissions?: unknown; handoff?: unknown };
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	const submissions = parseSubmissions(body.submissions);
	if (submissions.length === 0) {
		return Response.json({ error: "At least one quiz answer is required" }, { status: 400 });
	}

	try {
		const outcome = submitDiagnosticQuiz({
			chatId,
			submissions,
			handoff: Boolean(body.handoff),
		});
		return Response.json(outcome);
	} catch (err) {
		return Response.json(
			{ error: err instanceof Error ? err.message : "Could not grade diagnostic quiz" },
			{ status: 400 },
		);
	}
}
