"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
	BookOpenIcon,
	CheckIcon,
	ExternalLinkIcon,
	FileTextIcon,
	LinkIcon,
	RefreshCwIcon,
	SearchIcon,
	StickyNoteIcon,
	XIcon,
} from "lucide-react";
import type { NotebookLMNotebookDetail, NotebookLMNotebookSummary } from "@/src/core";
import { HostDialog } from "@/components/host-dialog";
import { BrailleSpinner } from "@/components/braille-spinner";
import { cn } from "@/lib/utils";

interface NotebookPickerDialogProps {
	open: boolean;
	onClose: () => void;
	onSelect: (notebook: NotebookLMNotebookDetail) => void | Promise<void>;
}

/**
 * Searchable two-pane NotebookLM notebook picker using LearnHarness's HostDialog.
 * Lists all notebooks from `notebooklm-mcp`, previews every source inside the
 * highlighted notebook, and attaches all of its sources to the LearnHarness session.
 */
export function NotebookPickerDialog({ open, onClose, onSelect }: NotebookPickerDialogProps) {
	const layerId = useId();
	const [notebooks, setNotebooks] = useState<NotebookLMNotebookSummary[]>([]);
	const [loadingList, setLoadingList] = useState(false);
	const [listError, setListError] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [detail, setDetail] = useState<NotebookLMNotebookDetail | null>(null);
	const [loadingDetail, setLoadingDetail] = useState(false);
	const [detailError, setDetailError] = useState<string | null>(null);
	const [attaching, setAttaching] = useState(false);

	const loadList = useCallback(async () => {
		setLoadingList(true);
		setListError(null);
		try {
			const res = await fetch("/api/notebooklm/notebooks", { cache: "no-store" });
			const body = (await res.json().catch(() => ({}))) as {
				notebooks?: NotebookLMNotebookSummary[];
				error?: string;
			};
			if (!res.ok) throw new Error(body.error ?? `Failed to load notebooks (${res.status})`);
			const list = body.notebooks ?? [];
			setNotebooks(list);
			setSelectedId((prev) => (prev && list.some((n) => n.id === prev) ? prev : (list[0]?.id ?? null)));
		} catch (err) {
			setListError(err instanceof Error ? err.message : "Could not load NotebookLM notebooks");
		} finally {
			setLoadingList(false);
		}
	}, []);

	useEffect(() => {
		if (open) {
			setQuery("");
			void loadList();
		}
	}, [open, loadList]);

	useEffect(() => {
		if (!open || !selectedId) {
			setDetail(null);
			return;
		}
		let cancelled = false;
		setLoadingDetail(true);
		setDetailError(null);
		fetch(`/api/notebooklm/notebooks/${encodeURIComponent(selectedId)}`, { cache: "no-store" })
			.then(async (res) => {
				const body = (await res.json().catch(() => ({}))) as {
					notebook?: NotebookLMNotebookDetail;
					error?: string;
				};
				if (!res.ok || !body.notebook) throw new Error(body.error ?? `Failed to load sources (${res.status})`);
				if (!cancelled) setDetail(body.notebook);
			})
			.catch((err) => {
				if (!cancelled) setDetailError(err instanceof Error ? err.message : "Could not load sources");
			})
			.finally(() => {
				if (!cancelled) setLoadingDetail(false);
			});
		return () => {
			cancelled = true;
		};
	}, [open, selectedId]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return notebooks;
		return notebooks.filter((n) => n.title.toLowerCase().includes(q));
	}, [notebooks, query]);

	if (!open) return null;

	const needsAuth = Boolean(listError && /nlm login|auth|stale|not_configured|expired/i.test(listError));

	const confirmAttach = async () => {
		if (!detail || attaching) return;
		setAttaching(true);
		try {
			await onSelect(detail);
			onClose();
		} finally {
			setAttaching(false);
		}
	};

	const frame = (
		<div
			tabIndex={-1}
			role="dialog"
			aria-modal="true"
			aria-label="Attach NotebookLM Notebook"
			data-testid="notebooklm-picker-dialog"
			onClick={(e) => e.stopPropagation()}
			className="settings-dialog-pop flex h-[540px] max-h-[85vh] w-[780px] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl"
		>
			{/* Header */}
			<header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
				<div className="flex items-center gap-2">
					<BookOpenIcon aria-hidden="true" className="size-4 text-foreground" />
					<h2 className="font-title text-lg tracking-tight text-foreground">Attach NotebookLM Notebook</h2>
				</div>
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						aria-label="Refresh notebooks"
						disabled={loadingList}
						onClick={() => void loadList()}
						className="flex size-7 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
					>
						<RefreshCwIcon aria-hidden="true" className={cn("size-3.5", loadingList && "animate-spin")} />
					</button>
					<button
						type="button"
						aria-label="Close notebook picker"
						onClick={onClose}
						className="flex size-7 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
					>
						<XIcon aria-hidden="true" className="size-4" />
					</button>
				</div>
			</header>

			{/* Body: 2-pane browser */}
			<div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[280px_1fr]">
				{/* Left: searchable notebook list */}
				<div className="flex min-h-0 flex-col border-b border-border md:border-b-0 md:border-e">
					<div className="border-b border-border/70 p-2.5">
						<div className="relative flex items-center">
							<SearchIcon aria-hidden="true" className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground" />
							<input
								type="search"
								name="notebook-search"
								aria-label="Filter NotebookLM notebooks"
								autoComplete="off"
								dir="auto"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Search notebooks…"
								className="h-8 w-full rounded-md border border-border bg-background pe-2.5 ps-8 font-ui text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
							/>
						</div>
					</div>

					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
						{loadingList ? (
							<div className="flex items-center gap-2 px-3 py-4 font-ui text-xs text-muted-foreground">
								<BrailleSpinner className="size-3.5" />
								<span>Loading notebooks…</span>
							</div>
						) : listError ? (
							<div role="alert" className="m-2 rounded-md border border-error/40 bg-error/5 p-3 text-xs text-error">
								<p>{listError}</p>
								{needsAuth && (
									<code dir="ltr" className="mt-2 block w-fit rounded-sm border border-border bg-background px-2 py-0.5 font-mono text-foreground">
										nlm login
									</code>
								)}
							</div>
						) : filtered.length === 0 ? (
							<p className="px-3 py-4 font-prose text-xs text-muted-foreground">
								{notebooks.length === 0 ? "No NotebookLM notebooks found." : "No matching notebooks."}
							</p>
						) : (
							<ul className="flex flex-col gap-0.5" role="listbox" aria-label="NotebookLM notebooks">
								{filtered.map((nb) => {
									const active = nb.id === selectedId;
									return (
										<li key={nb.id}>
											<button
												type="button"
												role="option"
												aria-selected={active}
												data-testid={`notebook-option-${nb.id}`}
												onClick={() => setSelectedId(nb.id)}
												className={cn(
													"flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start transition-colors focus-visible:ring-1 focus-visible:ring-ring",
													active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
												)}
											>
												<span dir="auto" className="min-w-0 flex-1 truncate font-prose text-sm">
													{nb.title}
												</span>
												<span className="shrink-0 rounded-sm border border-border/70 bg-background px-1.5 py-0.5 font-ui text-[11px] tabular-nums text-muted-foreground">
													{nb.sourceCount}
												</span>
											</button>
										</li>
									);
								})}
							</ul>
						)}
					</div>
				</div>

				{/* Right: sources preview inside the selected notebook */}
				<div className="flex min-h-0 flex-col bg-background/40">
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
						{!selectedId ? (
							<p className="font-prose text-sm text-muted-foreground">
								Select a notebook to inspect its sources.
							</p>
						) : loadingDetail ? (
							<div className="flex items-center gap-2 font-ui text-xs text-muted-foreground">
								<BrailleSpinner className="size-3.5" />
								<span>Loading notebook sources…</span>
							</div>
						) : detailError ? (
							<p role="alert" className="rounded-md border border-error/40 bg-error/5 p-3 text-xs text-error">
								{detailError}
							</p>
						) : detail ? (
							<div className="flex flex-col gap-3">
								<div>
									<h3 dir="auto" className="font-prose text-base font-semibold text-foreground">{detail.title}</h3>
									<p className="font-ui text-xs tabular-nums text-muted-foreground">
										{detail.sources.length} source{detail.sources.length === 1 ? "" : "s"} will be connected to LearnHarness
									</p>
								</div>

								{detail.summary && (
									<p dir="auto" className="rounded-md border border-border/70 bg-card p-3 font-prose text-xs leading-relaxed text-muted-foreground">
										{detail.summary}
									</p>
								)}

								{detail.sources.length === 0 ? (
									<p className="font-prose text-xs text-muted-foreground">
										This notebook currently has no sources.
									</p>
								) : (
									<ul className="flex flex-col gap-1.5">
										{detail.sources.map((src, idx) => (
											<li
												key={`${src.id ?? src.title}-${idx}`}
												className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-3 py-2"
											>
												<div className="flex min-w-0 items-center gap-2">
													{src.type === "url" ? (
														<LinkIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
													) : src.type === "text" ? (
														<StickyNoteIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
													) : (
														<FileTextIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
													)}
													<span dir="auto" className="min-w-0 truncate font-prose text-sm text-foreground">
														{src.title}
													</span>
												</div>
												{src.url && /^https?:\/\//.test(src.url) && (
													<a
														href={src.url}
														target="_blank"
														rel="noreferrer"
														aria-label={`Open ${src.title}`}
														className="shrink-0 text-muted-foreground hover:text-foreground"
													>
														<ExternalLinkIcon aria-hidden="true" className="size-3.5" />
													</a>
												)}
											</li>
										))}
									</ul>
								)}
							</div>
						) : null}
					</div>

					{/* Footer CTA */}
					<footer className="flex items-center justify-end gap-2 border-t border-border bg-card px-4 py-3">
						<button
							type="button"
							onClick={onClose}
							className="h-9 cursor-pointer rounded-md border border-border px-3 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
						>
							Cancel
						</button>
						<button
							type="button"
							data-testid="confirm-attach-notebook"
							disabled={!detail || loadingDetail || attaching}
							onClick={() => void confirmAttach()}
							className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-4 font-prose text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-1 focus-visible:ring-ring"
						>
							{attaching ? <BrailleSpinner className="size-3.5" /> : <CheckIcon aria-hidden="true" className="size-4" />}
							<span>
								{detail
									? `Attach notebook (${detail.sources.length} source${detail.sources.length === 1 ? "" : "s"})`
									: "Attach notebook"}
							</span>
						</button>
					</footer>
				</div>
			</div>
		</div>
	);

	return (
		<HostDialog
			open={open}
			layerId={layerId}
			ownerId={null}
			onClose={() => {
				onClose();
				return "closed";
			}}
			frame={frame}
			aria-label="Attach NotebookLM Notebook"
			backdropProps={{
				className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80",
				"data-testid": "notebooklm-picker-backdrop",
			}}
		>
			{frame.props.children}
		</HostDialog>
	);
}
