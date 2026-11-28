/**
 * Typed MCP Client wrapper for `notebooklm-mcp` (stdio transport).
 *
 * Lives strictly in src/server/ (respecting eslint.config.mjs import law).
 * Anchored on globalThis so Next.js compiled route bundles share one child
 * process, with automatic reconnect on unexpected close and NOTEBOOKLM_DOWNLOAD_DIR
 * confined inside LH_DATA_DIR/notebooklm/downloads.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { NotebookLMAuthStatus } from "../../core/notebooklm.ts";
import { notebooklmDownloadDir, readNotebookLMConfig } from "../../store/notebooklm.ts";

export interface MCPCommandSpec {
	command: string;
	args: string[];
}

export interface NotebookLMServerInfoResult {
	version?: string;
	auth_status?: NotebookLMAuthStatus;
	active_profile?: string;
	message?: string;
	raw?: unknown;
}

/** Discover the installed `notebooklm-mcp` binary cleanly across OSes. */
export function resolveNotebookLMCommand(): MCPCommandSpec {
	const config = readNotebookLMConfig();
	if (config.command) {
		return { command: config.command, args: [] };
	}
	if (process.env.NOTEBOOKLM_MCP_COMMAND?.trim()) {
		return { command: process.env.NOTEBOOKLM_MCP_COMMAND.trim(), args: [] };
	}

	// Check Antigravity / Gemini global MCP config if present
	const mcpConfigs = [
		path.join(os.homedir(), ".gemini", "config", "mcp_config.json"),
		path.join(os.homedir(), ".gemini", "antigravity", "mcp_config.json"),
	];
	for (const cfgPath of mcpConfigs) {
		try {
			const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ cfgPath, "utf-8")) as {
				mcpServers?: Record<string, { command?: string; args?: string[] }>;
			};
			const entry = parsed.mcpServers?.["notebooklm-mcp"];
			if (entry?.command && fs.existsSync(/* turbopackIgnore: true */ entry.command)) {
				return { command: entry.command, args: Array.isArray(entry.args) ? entry.args : [] };
			}
		} catch {
			// continue discovery
		}
	}

	// Common user-local bin paths (uv / pipx)
	const localCandidates = [
		path.join(os.homedir(), ".local", "bin", "notebooklm-mcp.exe"),
		path.join(os.homedir(), ".local", "bin", "notebooklm-mcp"),
	];
	for (const candidate of localCandidates) {
		if (fs.existsSync(/* turbopackIgnore: true */ candidate)) return { command: candidate, args: [] };
	}

	return { command: "notebooklm-mcp", args: [] };
}

interface NotebookLMGlobalState {
	__lhNotebookLMClient?: NotebookLMMcpClient;
}

export class NotebookLMMcpError extends Error {
	readonly authRequired: boolean;
	constructor(message: string, authRequired = false) {
		super(message);
		this.name = "NotebookLMMcpError";
		this.authRequired = authRequired;
	}
}

export class NotebookLMMcpClient {
	private client: Client | null = null;
	private transport: StdioClientTransport | null = null;
	private connecting: Promise<Client> | null = null;
	private activeCommand: string | null = null;

	private async ensureConnected(): Promise<Client> {
		const spec = resolveNotebookLMCommand();
		if (this.client && this.activeCommand === spec.command) {
			return this.client;
		}
		if (this.client && this.activeCommand !== spec.command) {
			await this.disconnect();
		}
		if (this.connecting) return this.connecting;

		this.connecting = (async () => {
			const downloadDir = notebooklmDownloadDir();
			const env: Record<string, string> = {};
			for (const [k, v] of Object.entries(process.env)) {
				if (typeof v === "string") env[k] = v;
			}
			env.NOTEBOOKLM_DOWNLOAD_DIR = downloadDir;

			const transport = new StdioClientTransport({
				command: spec.command,
				args: spec.args,
				env,
				stderr: "pipe",
			});

			const client = new Client(
				{ name: "learnharness-notebooklm", version: "1.0.0" },
				{ capabilities: {} },
			);

			transport.onclose = () => {
				if (this.client === client) {
					this.client = null;
					this.transport = null;
					this.activeCommand = null;
				}
			};
			transport.onerror = (err) => {
				console.error("[notebooklm-mcp] transport error:", err);
			};

			await client.connect(transport);
			this.client = client;
			this.transport = transport;
			this.activeCommand = spec.command;
			return client;
		})();

		try {
			return await this.connecting;
		} finally {
			this.connecting = null;
		}
	}

	async disconnect(): Promise<void> {
		const transport = this.transport;
		this.client = null;
		this.transport = null;
		this.activeCommand = null;
		if (transport) {
			try {
				await transport.close();
			} catch {
				// ignore close errors
			}
		}
	}

	/** Call any tool on notebooklm-mcp and parse structured JSON or text output. */
	async callTool<T = Record<string, unknown>>(
		name: string,
		args: Record<string, unknown> = {},
		timeoutMs = 180_000,
	): Promise<T> {
		let client: Client;
		try {
			client = await this.ensureConnected();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			throw new NotebookLMMcpError(
				`Could not start notebooklm-mcp (${resolveNotebookLMCommand().command}): ${msg}`,
			);
		}

		const result = await client.callTool(
			{ name, arguments: args },
			undefined,
			{ timeout: timeoutMs },
		);

		const content = Array.isArray(result.content) ? result.content : [];
		const textParts = content
			.filter((c): c is { type: "text"; text: string } => c && typeof c === "object" && c.type === "text" && typeof c.text === "string")
			.map((c) => c.text);
		const rawText = textParts.join("\n").trim();

		let parsed: unknown = undefined;
		if (result.structuredContent && typeof result.structuredContent === "object") {
			parsed = result.structuredContent;
		} else if (rawText) {
			try {
				parsed = JSON.parse(rawText);
			} catch {
				parsed = { text: rawText };
			}
		}

		const isErr = Boolean(result.isError) ||
			(parsed && typeof parsed === "object" && (parsed as { status?: unknown }).status === "error");

		if (isErr) {
			const errMsg =
				(parsed && typeof parsed === "object" && typeof (parsed as { error?: unknown }).error === "string"
					? (parsed as { error: string }).error
					: rawText) || `NotebookLM tool ${name} failed.`;
			const authRequired = /auth|login|cookie|expired|stale|not_configured|unauthorized/i.test(errMsg);
			throw new NotebookLMMcpError(
				authRequired
					? `${errMsg} — Run \`nlm login\` in your terminal to refresh NotebookLM authentication.`
					: errMsg,
				authRequired,
			);
		}

		return (parsed ?? {}) as T;
	}

	async serverInfo(): Promise<NotebookLMServerInfoResult> {
		const res = await this.callTool<Record<string, unknown>>("server_info", {}, 30_000);
		return {
			version: typeof res.version === "string" ? res.version : undefined,
			auth_status: typeof res.auth_status === "string" ? (res.auth_status as NotebookLMAuthStatus) : "unverified",
			active_profile: typeof res.active_profile === "string" ? res.active_profile : undefined,
			message: typeof res.message === "string" ? res.message : undefined,
			raw: res,
		};
	}

	async notebookCreate(title: string): Promise<{ notebook_id: string; raw: Record<string, unknown> }> {
		const res = await this.callTool<Record<string, unknown>>("notebook_create", { title }, 60_000);
		const id = extractString(res, ["notebook_id", "id"]) ?? extractNestedId(res);
		if (!id) throw new NotebookLMMcpError("NotebookLM did not return a notebook_id.");
		return { notebook_id: id, raw: res };
	}

	async notebookList(maxResults = 100): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>("notebook_list", { max_results: maxResults }, 45_000);
	}

	async notebookGet(notebookId: string): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>("notebook_get", { notebook_id: notebookId }, 45_000);
	}

	async notebookDescribe(notebookId: string): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>("notebook_describe", { notebook_id: notebookId }, 45_000);
	}

	async researchStart(params: {
		query: string;
		mode: "fast" | "deep";
		source?: "web" | "drive";
		notebookId?: string;
		title?: string;
	}): Promise<{ notebook_id?: string; task_id?: string; raw: Record<string, unknown> }> {
		const res = await this.callTool<Record<string, unknown>>(
			"research_start",
			{
				query: params.query,
				mode: params.mode,
				source: params.source ?? "web",
				...(params.notebookId ? { notebook_id: params.notebookId } : {}),
				...(params.title ? { title: params.title } : {}),
			},
			60_000,
		);
		return {
			notebook_id: extractString(res, ["notebook_id"]) ?? extractNestedId(res),
			task_id: extractString(res, ["task_id", "research_id"]),
			raw: res,
		};
	}

	async researchStatus(notebookId: string, taskId?: string): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>(
			"research_status",
			{
				notebook_id: notebookId,
				...(taskId ? { task_id: taskId } : {}),
				max_wait: 0,
				compact: true,
			},
			30_000,
		);
	}

	async researchImport(notebookId: string, taskId: string): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>(
			"research_import",
			{ notebook_id: notebookId, task_id: taskId },
			90_000,
		);
	}

	async sourceAdd(params: {
		notebookId: string;
		sourceType: "url" | "text" | "file" | "drive";
		url?: string;
		text?: string;
		title?: string;
		filePath?: string;
		wait?: boolean;
	}): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>(
			"source_add",
			{
				notebook_id: params.notebookId,
				source_type: params.sourceType,
				...(params.url ? { url: params.url } : {}),
				...(params.text ? { text: params.text } : {}),
				...(params.title ? { title: params.title } : {}),
				...(params.filePath ? { file_path: params.filePath } : {}),
				wait: params.wait ?? true,
				wait_timeout: 120,
			},
			150_000,
		);
	}

	async chatConfigure(notebookId: string, customPrompt: string): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>(
			"chat_configure",
			{
				notebook_id: notebookId,
				goal: "custom",
				custom_prompt: customPrompt.slice(0, 9900),
				response_length: "default",
			},
			30_000,
		);
	}

	async studioCreate(params: {
		notebookId: string;
		artifactType: "video" | "audio" | "quiz" | "flashcards" | "mind_map" | "report" | "infographic" | "slide_deck";
		language?: string;
		focusPrompt?: string;
		videoFormat?: "explainer" | "brief";
		difficulty?: "easy" | "medium" | "hard";
		questionCount?: number;
		title?: string;
	}): Promise<{ artifact_id?: string; raw: Record<string, unknown> }> {
		const res = await this.callTool<Record<string, unknown>>(
			"studio_create",
			{
				notebook_id: params.notebookId,
				artifact_type: params.artifactType,
				confirm: true,
				...(params.language ? { language: params.language } : {}),
				...(params.focusPrompt ? { focus_prompt: params.focusPrompt } : {}),
				...(params.artifactType === "video" && params.videoFormat ? { video_format: params.videoFormat } : {}),
				...(params.artifactType === "quiz" && params.difficulty ? { difficulty: params.difficulty } : {}),
				...(params.artifactType === "quiz" && params.questionCount ? { question_count: params.questionCount } : {}),
				...(params.title ? { title: params.title } : {}),
			},
			60_000,
		);
		return {
			artifact_id: extractString(res, ["artifact_id", "id"]),
			raw: res,
		};
	}

	async studioStatus(notebookId: string, artifactId?: string): Promise<Record<string, unknown>> {
		return this.callTool<Record<string, unknown>>(
			"studio_status",
			{
				notebook_id: notebookId,
				...(artifactId ? { artifact_id: artifactId } : {}),
				include_details: true,
			},
			30_000,
		);
	}

	async downloadArtifact(params: {
		notebookId: string;
		artifactType: "video" | "audio" | "quiz" | "flashcards" | "mind_map" | "report";
		outputPath: string;
		artifactId?: string;
		outputFormat?: "json" | "markdown" | "html";
		wait?: boolean;
	}): Promise<{ savedPath?: string; raw: Record<string, unknown> }> {
		const res = await this.callTool<Record<string, unknown>>(
			"download_artifact",
			{
				notebook_id: params.notebookId,
				artifact_type: params.artifactType,
				output_path: params.outputPath,
				...(params.artifactId ? { artifact_id: params.artifactId } : {}),
				...(params.outputFormat ? { output_format: params.outputFormat } : {}),
				wait: params.wait ?? true,
				wait_timeout: 180,
			},
			210_000,
		);
		return {
			savedPath: extractString(res, ["path", "file_path", "output_path", "saved_path"]),
			raw: res,
		};
	}

	async notebookQuery(notebookId: string, query: string, conversationId?: string): Promise<{ answer: string; conversationId?: string; raw: Record<string, unknown> }> {
		const res = await this.callTool<Record<string, unknown>>(
			"notebook_query",
			{
				notebook_id: notebookId,
				query,
				...(conversationId ? { conversation_id: conversationId } : {}),
			},
			150_000,
		);
		const answer =
			extractString(res, ["answer", "response", "text", "content"]) ??
			(typeof res === "string" ? res : JSON.stringify(res));
		return {
			answer,
			conversationId: extractString(res, ["conversation_id"]),
			raw: res,
		};
	}
}

function extractString(obj: Record<string, unknown>, keys: string[]): string | undefined {
	for (const key of keys) {
		const val = obj[key];
		if (typeof val === "string" && val.trim()) return val.trim();
	}
	return undefined;
}

function extractNestedId(obj: Record<string, unknown>): string | undefined {
	const nb = obj.notebook;
	if (nb && typeof nb === "object" && !Array.isArray(nb)) {
		return extractString(nb as Record<string, unknown>, ["id", "notebook_id"]);
	}
	return undefined;
}

export function getNotebookLMClient(): NotebookLMMcpClient {
	const g = globalThis as typeof globalThis & NotebookLMGlobalState;
	if (!g.__lhNotebookLMClient) {
		g.__lhNotebookLMClient = new NotebookLMMcpClient();
	}
	return g.__lhNotebookLMClient;
}
