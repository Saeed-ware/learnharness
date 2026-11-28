import * as fs from "node:fs";
import * as path from "node:path";
import { Readable } from "node:stream";
import { resolveNotebookLMMediaPath } from "@/src/server";

export const dynamic = "force-dynamic";

function mimeForExt(filename: string): string {
	switch (path.extname(filename).toLowerCase()) {
		case ".mp4":
			return "video/mp4";
		case ".m4a":
		case ".mp3":
			return "audio/mp4";
		case ".wav":
			return "audio/wav";
		case ".json":
			return "application/json; charset=utf-8";
		case ".pdf":
			return "application/pdf";
		default:
			return "application/octet-stream";
	}
}

/**
 * Stream local NotebookLM media artifacts (MP4/M4A/JSON) with full HTTP Range
 * (206 Partial Content) support so HTML5 video scrubbing works smoothly.
 */
export async function GET(
	req: Request,
	context: { params: Promise<{ chatId: string; filename: string }> },
) {
	const { chatId, filename } = await context.params;
	let filePath: string | null;
	try {
		filePath = resolveNotebookLMMediaPath(chatId, filename);
	} catch {
		return new Response("Invalid path", { status: 400 });
	}
	if (!filePath) {
		return new Response("Media not found", { status: 404 });
	}

	const stat = fs.statSync(filePath);
	const total = stat.size;
	const contentType = mimeForExt(filename);
	const rangeHeader = req.headers.get("range");

	if (rangeHeader) {
		const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
		if (!match) {
			return new Response("Malformed Range header", { status: 416 });
		}
		const start = match[1] ? Number.parseInt(match[1], 10) : 0;
		const end = match[2] ? Math.min(Number.parseInt(match[2], 10), total - 1) : total - 1;
		if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
			return new Response("Range Not Satisfiable", {
				status: 416,
				headers: { "Content-Range": `bytes */${total}` },
			});
		}
		const chunkSize = end - start + 1;
		const stream = fs.createReadStream(filePath, { start, end });
		return new Response(Readable.toWeb(stream) as ReadableStream, {
			status: 206,
			headers: {
				"Content-Type": contentType,
				"Content-Length": String(chunkSize),
				"Content-Range": `bytes ${start}-${end}/${total}`,
				"Accept-Ranges": "bytes",
				"Cache-Control": "private, max-age=3600",
			},
		});
	}

	const stream = fs.createReadStream(filePath);
	return new Response(Readable.toWeb(stream) as ReadableStream, {
		status: 200,
		headers: {
			"Content-Type": contentType,
			"Content-Length": String(total),
			"Accept-Ranges": "bytes",
			"Cache-Control": "private, max-age=3600",
		},
	});
}
