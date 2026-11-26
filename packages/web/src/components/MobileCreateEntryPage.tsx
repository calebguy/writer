"use client";

import { Check } from "@/components/icons/Check";
import { Lock } from "@/components/icons/Lock";
import { Unlock } from "@/components/icons/Unlock";
import { MarkdownHelpLink } from "@/components/markdown/MarkdownGuide";
import { useComposeHeaderActions } from "@/components/writer/ComposeHeaderActionsContext";
import { useEncryptedDraftAutosave } from "@/hooks/useEncryptedDraftAutosave";
import {
	useUnsavedChangesNavigation,
	useUnsavedChangesWarning,
} from "@/hooks/useUnsavedChangesWarning";
import {
	WRITER_QUERY_STALE_TIME,
	type Writer,
	getWriter,
	writerQueryKey,
} from "@/utils/api";
import {
	PartialEntryCreationError,
	createChunkedEntry,
} from "@/utils/chunkedEntry";
import { buildEntryDraftId } from "@/utils/encryptedDrafts";
import { cn } from "@/utils/cn";
import { useTargetWallet } from "@/utils/hooks";
import { getCachedDerivedKey } from "@/utils/keyCache";
import {
	PENDING_PRIVATE_ENTRY_RAW,
	PENDING_PUBLIC_ENTRY_RAW,
	buildOptimisticEntry,
	prependOptimisticEntry,
	replaceOptimisticEntryRaw,
} from "@/utils/optimisticEntry";
import { compress, encrypt } from "@/utils/utils";
import type { MDXEditorMethods } from "@mdxeditor/editor";
import { type ConnectedWallet, usePrivy } from "@privy-io/react-auth";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";

const MDX = dynamic(() => import("./markdown/MDX"), { ssr: false });

type CreateEntrySubmission = {
	optimisticEntryId: number;
	markdown: string;
	encrypted: boolean;
	writer: Writer;
	wallet: ConnectedWallet;
	previousWriter: Writer;
	draftBackup: Promise<void>;
};

export function MobileCreateEntryPage({ address }: { address: string }) {
	const router = useRouter();
	const queryClient = useQueryClient();
	const normalizedAddress = address.toLowerCase();
	const [wallet] = useTargetWallet();
	const { getAccessToken } = usePrivy();
	const { setActions } = useComposeHeaderActions();
	const [markdown, setMarkdown] = useState("");
	const [encrypted, setEncrypted] = useState(false);
	const [isSigning, setIsSigning] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const editorRef = useRef<MDXEditorMethods>(null);
	const nextOptimisticEntryIdRef = useRef(-1);
	const isExternalWallet = !!wallet && wallet.walletClientType !== "privy";
	const hasUnsavedChanges = markdown.trim() !== "";
	const confirmNavigation = useUnsavedChangesNavigation();
	const createEntryDraftId = wallet
		? buildEntryDraftId({
				kind: "create-entry",
				userAddress: wallet.address,
				writerAddress: normalizedAddress,
			})
		: undefined;
	const restoreDraft = useCallback(
		(draft: { markdown: string; encrypted: boolean }) => {
			editorRef.current?.setMarkdown(draft.markdown);
			setMarkdown(draft.markdown);
			setEncrypted(draft.encrypted);
		},
		[],
	);
	const { clearDraft, saveDraft } = useEncryptedDraftAutosave({
		draftId: createEntryDraftId,
		markdown,
		encrypted,
		onRestore: restoreDraft,
	});
	const unsavedChangesPrompt = useMemo(() => {
		if (!createEntryDraftId) return "Discard Entry";
		return {
			title: "Draft autosave",
			onConfirm: saveDraft,
			autoConfirm: true,
		};
	}, [createEntryDraftId, saveDraft]);
	useUnsavedChangesWarning(hasUnsavedChanges, unsavedChangesPrompt);

	const clearEditor = useCallback(() => {
		editorRef.current?.setMarkdown("");
		setMarkdown("");
	}, []);
	const queryKey = writerQueryKey(normalizedAddress);
	const { data: writer } = useQuery<Writer>({
		queryKey,
		queryFn: ({ signal }) => getWriter(normalizedAddress as Hex, signal),
		staleTime: WRITER_QUERY_STALE_TIME,
	});

	const { mutate, mutateAsync } = useMutation({
		mutationFn: async ({
			optimisticEntryId,
			markdown,
			encrypted,
			writer,
			wallet,
		}: CreateEntrySubmission) => {
			const compressedContent = await compress(markdown);
			let encodedContent = `br:${compressedContent}`;
			if (encrypted) {
				const key = await getCachedDerivedKey(wallet, "v5", writer.storageId);
				const encryptedContent = await encrypt(key, compressedContent);
				encodedContent = `enc:v5:br:${encryptedContent}`;
			}

			queryClient.setQueryData<Writer>(queryKey, (current) =>
				current
					? replaceOptimisticEntryRaw(
							current,
							optimisticEntryId,
							encodedContent,
						)
					: current,
			);

			const authToken = await getAccessToken();
			if (!authToken) {
				throw new Error("No auth token found");
			}

			return createChunkedEntry({
				wallet,
				address: writer.address as Hex,
				legacyDomain: writer.legacyDomain,
				encodedContent,
				authToken,
				onSigningChange: isExternalWallet ? setIsSigning : undefined,
				decompressed: markdown,
				author: wallet.address,
			});
		},
		mutationKey: ["create-with-chunk", normalizedAddress],
		onError: (error, submission) => {
			console.error("Create entry failed:", error);
			if (!(error instanceof PartialEntryCreationError)) {
				queryClient.setQueryData(queryKey, submission.previousWriter);
			}
			setIsSubmitting(false);
		},
		onSuccess: async (_result, submission) => {
			await submission.draftBackup;
			await clearDraft();
			router.refresh();
		},
		onSettled: () => {
			queryClient.invalidateQueries({ queryKey });
		},
	});

	const handleExit = useCallback(async () => {
		if (hasUnsavedChanges && !(await confirmNavigation())) return;
		router.push(`/writer/${address}`);
	}, [address, confirmNavigation, hasUnsavedChanges, router]);

	useEffect(() => {
		router.prefetch(`/writer/${address}`);
	}, [address, router]);

	const handleCreate = useCallback(async () => {
		if (!markdown.trim() || !writer || !wallet || isSubmitting) return;
		setIsSubmitting(true);

		void queryClient.cancelQueries({ queryKey });
		const optimisticEntryId = nextOptimisticEntryIdRef.current--;
		const previousWriter = queryClient.getQueryData<Writer>(queryKey) ?? writer;
		const optimisticEntry = buildOptimisticEntry(previousWriter, {
			id: optimisticEntryId,
			markdown,
			raw: encrypted ? PENDING_PRIVATE_ENTRY_RAW : PENDING_PUBLIC_ENTRY_RAW,
			author: wallet.address,
		});
		queryClient.setQueryData<Writer>(queryKey, (current) =>
			current ? prependOptimisticEntry(current, optimisticEntry) : current,
		);

		const draftBackup = saveDraft().catch((error) => {
			console.error("Could not preserve entry draft during submission:", error);
		});

		const submission: CreateEntrySubmission = {
			optimisticEntryId,
			markdown,
			encrypted,
			writer,
			wallet,
			previousWriter,
			draftBackup,
		};

		if (!isExternalWallet) {
			mutate(submission);
			clearEditor();
			router.push(`/writer/${address}`);
			return;
		}

		try {
			await mutateAsync(submission);
			clearEditor();
			router.push(`/writer/${address}`);
		} catch {
			// Mutation callbacks restore the cache and preserve the draft.
		}
	}, [
		address,
		clearEditor,
		encrypted,
		isExternalWallet,
		isSubmitting,
		markdown,
		mutate,
		mutateAsync,
		queryClient,
		queryKey,
		router,
		saveDraft,
		wallet,
		writer,
	]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				handleExit();
			}
			if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				void handleCreate();
			}
		};

		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [handleCreate, handleExit]);

	useEffect(() => {
		setActions(
			<>
				<button
					type="button"
					aria-label={encrypted ? "Make public" : "Make private"}
					onClick={() => setEncrypted(!encrypted)}
					className="p-1 text-neutral-500 dark:text-neutral-400 hover:text-primary cursor-pointer"
				>
					{encrypted ? (
						<Lock className="h-4 w-4" />
					) : (
						<Unlock className="h-4 w-4" />
					)}
				</button>
				<button
					type="button"
					aria-label="Create Entry"
					onClick={() => void handleCreate()}
					disabled={!markdown.trim() || !writer || !wallet || isSubmitting}
					className={cn(
						"text-primary hover:text-secondary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
					)}
				>
					{isSigning ? (
						<span className="font-mono text-sm">sign</span>
					) : (
						<Check className="w-7 h-7" />
					)}
				</button>
			</>,
		);
		return () => setActions(null);
	}, [
		encrypted,
		isSigning,
		isSubmitting,
		markdown,
		writer,
		wallet,
		handleCreate,
		setActions,
	]);

	return (
		<div className="grow flex flex-col min-h-0">
			<div className="relative grow min-h-0 flex flex-col rounded-xs border border-dashed border-primary bg-surface overflow-hidden">
				<MDX
					ref={editorRef}
					markdown={markdown}
					autoFocus
					aspectSquare={false}
					placeholder={writer ? `Write in\n\n${writer.title}` : "Write"}
					renderPlaceholderAsMarkdown={!!writer}
					onChange={setMarkdown}
					className="bg-transparent text-black dark:text-white h-full flex w-full p-2! create-input-mdx"
				/>
				<MarkdownHelpLink className="absolute right-2 bottom-2 z-20" />
			</div>
		</div>
	);
}
