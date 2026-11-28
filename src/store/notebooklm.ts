/**
 * Local filesystem persistence for NotebookLM × LearnHarness sessions, config,
 * and downloaded media/quiz artifacts under LH_DATA_DIR/notebooklm/.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import {
	DEFAULT_NOTEBOOKLM_CONFIG,
	sanitizeNotebookLMConfig,
	type NotebookLMConfig,
	type NotebookLMSessionState,
} from "../core/notebooklm.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";

const SESSIONS_DIR = () => path.join(/* turbopackIgnore: true */ PATHS.notebooklm, "sessions");
const DOWNLOADS_DIR = () => path.join(/* turbopackIgnore: true */ PATHS.notebooklm, "downloads");
const CONFIG_FILE = () => path.join(/* turbopackIgnore: true */ PATHS.notebooklm, "config.json");

function validateChatId(chatId: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(chatId)) throw new Error(`Invalid chat id: ${chatId}`);
	return chatId;
}

function sessionFile(chatId: string): string {
	return path.join(/* turbopackIgnore: true */ SESSIONS_DIR(), `${validateChatId(chatId)}.json`);
}

export function notebooklmDownloadDir(): string {
	const dir = DOWNLOADS_DIR();
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}

export function resolveNotebookLMMediaPath(chatId: string, filename: string): string | null {
	validateChatId(chatId);
	if (!filename || filename.includes("..") || filename.includes("/") || filename.includes("\\")) return null;
	const root = path.resolve(notebooklmDownloadDir());
	const sessionFolder = path.resolve(root, chatId);
	const candidate = path.resolve(sessionFolder, filename);
	if (!candidate.startsWith(sessionFolder + path.sep)) return null;
	if (fs.existsSync(candidate)) return candidate;
	// Fallback: allow flat file inside downloads root if referenced by exact basename
	const flat = path.resolve(root, filename);
	if (flat.startsWith(root + path.sep) && fs.existsSync(flat)) return flat;
	return null;
}

export function readNotebookLMConfig(): NotebookLMConfig {
	try {
		const raw = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ CONFIG_FILE(), "utf-8"));
		return sanitizeNotebookLMConfig(raw);
	} catch {
		return { ...DEFAULT_NOTEBOOKLM_CONFIG };
	}
}

export function writeNotebookLMConfig(raw: unknown): NotebookLMConfig {
	const clean = sanitizeNotebookLMConfig(raw);
	fs.mkdirSync(PATHS.notebooklm, { recursive: true });
	writeFileAtomicSync(CONFIG_FILE(), JSON.stringify(clean, null, "\t"), { allowInPlaceFallback: true });
	return clean;
}

export function readNotebookLMSession(chatId: string): NotebookLMSessionState | null {
	try {
		const raw = fs.readFileSync(/* turbopackIgnore: true */ sessionFile(chatId), "utf-8");
		return JSON.parse(raw) as NotebookLMSessionState;
	} catch {
		return null;
	}
}

export function writeNotebookLMSession(state: NotebookLMSessionState): NotebookLMSessionState {
	const next: NotebookLMSessionState = {
		...state,
		updatedAt: new Date().toISOString(),
	};
	fs.mkdirSync(SESSIONS_DIR(), { recursive: true });
	writeFileAtomicSync(sessionFile(state.chatId), JSON.stringify(next, null, "\t"), { allowInPlaceFallback: true });
	emit("notebooklm-changed", { chatId: state.chatId });
	return next;
}

export function patchNotebookLMSession(
	chatId: string,
	updater: (current: NotebookLMSessionState) => NotebookLMSessionState,
): NotebookLMSessionState | null {
	const current = readNotebookLMSession(chatId);
	if (!current) return null;
	return writeNotebookLMSession(updater(current));
}

export function deleteNotebookLMSession(chatId: string): void {
	try {
		const file = sessionFile(chatId);
		if (fs.existsSync(file)) fs.unlinkSync(file);
		removeLeftoverTemps(file);
	} catch {
		// ignore cleanup errors
	}
}

export function listNotebookLMSessions(): NotebookLMSessionState[] {
	try {
		const dir = SESSIONS_DIR();
		if (!fs.existsSync(dir)) return [];
		return fs
			.readdirSync(dir)
			.filter((f) => f.endsWith(".json"))
			.map((f) => readNotebookLMSession(f.slice(0, -5)))
			.filter((s): s is NotebookLMSessionState => s !== null)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	} catch {
		return [];
	}
}
