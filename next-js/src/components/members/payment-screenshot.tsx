"use client";
import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import { Button } from "@/components/ui/controls";
import { CriteriaDialogButton } from "@/components/ui/criteria-dialog";
import { CameraIcon, ClipboardIcon, ImageIcon, TrashIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import type { CheckoutEvidenceCheck } from "@/domain/checkout";
import { inspectPaymentScreenshot, screenshotOcrUncertainFields, type ScreenshotMetadata } from "@/domain/payment-screenshot";
import { CheckoutDialog, CheckoutEvidenceField, CheckoutScreenshot } from "./checkout-parts";
import { CheckoutEvidenceMessage } from "./checkout-details-styles";
import { readCheckoutEvidence } from "./checkout-evidence-entry";
import { Preview } from "./subscribe-styles";
import { preparePaymentImage } from "./payment-image";
import { readPaymentScreenshot } from "./payment-ocr";
import { sendCheckout } from "./checkout-client";
import { PaymentImagePreview } from "./payment-image-preview";
import { PaymentCamera } from "./payment-camera";

export async function screenshotDigest(blob: Blob) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
type Candidate = { image: Blob; ocrImage: Blob; sourceSha256: string; imageSha256: string };
type Picked = { file: File; url: string };
type Dialog = { title: string; message: string; kind: "duplicate" | "replace" | "pick" | "reuse";
  candidate?: Candidate; text?: string; metadata?: ScreenshotMetadata; files?: Picked[] };

export function PaymentScreenshot({ image, metadata, provider, submissionId, requestKey, disabled, onAccept, onRemove, onBusyChange }: {
  image: Blob | null; metadata?: ScreenshotMetadata | null; provider: "mtn" | "airtel";
  submissionId: string | null; requestKey?: string | null; disabled: boolean; onAccept: (image: Blob, metadata: ScreenshotMetadata, text: string) => void;
  onRemove: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const id = useId(), input = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), abort = useRef<AbortController | null>(null), running = useRef(false);
  const field = useRef<HTMLDivElement>(null), pasteGeneration = useRef(0);
  const invalidatePaste = useCallback(() => { pasteGeneration.current++; }, []);
  const [processing, setProcessing] = useState(false), [dialog, setDialog] = useState<Dialog | null>(null);
  const [hint, setHint] = useState("");
  const [cancellable, setCancellable] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const cameraButton = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<number | null>(null), urls = useRef<string[]>([]), mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; invalidatePaste(); abort.current?.abort(); urls.current.forEach(url => URL.revokeObjectURL(url)); onBusyChange(false); };
  }, [invalidatePaste, onBusyChange]);
  function close() { urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current = []; setDialog(null); setSelected(null); }
  function duplicate() { setDialog({ kind: "duplicate", title: "Screenshot already added", message: "This screenshot is already attached to this transaction. No second copy has been added." }); }
  function accept(candidate: Candidate, meta: ScreenshotMetadata, text: string) { close(); setHint(""); onAccept(candidate.image, meta, text); }
  async function read(candidate: Candidate) {
    if (!mounted.current || running.current || disabled) return;
    running.current = true; close(); setHint(""); onBusyChange(true); setProcessing(true);
    const controller = new AbortController(); abort.current = controller;
    setCancellable(true);
    const meta: ScreenshotMetadata = { version: 1, provider, sourceSha256: candidate.sourceSha256,
      imageSha256: candidate.imageSha256, transactionId: "" };
    let checking = false;
    try {
      const { text, ...ocr } = await readPaymentScreenshot(candidate.ocrImage, undefined, controller.signal);
      if (controller.signal.aborted || !mounted.current) return;
      const checked = inspectPaymentScreenshot(text, ocr);
      if (!checked.ok) { accept(candidate, meta, ""); return; }
      const transactionId = readCheckoutEvidence(text, ocr.confidence).transactionId ?? "";
      const recognized = { ...meta, transactionId, ocr };
      // A partial reading can be corrected in Details. The final entered ID and
      // image hash still pass duplicate/ownership checks before submission.
      if (!transactionId || screenshotOcrUncertainFields(text, ocr).includes("transactionId")) { accept(candidate, recognized, text); return; }
      checking = true;
      const result = await sendCheckout<CheckoutEvidenceCheck>({ action: "check-evidence", evidence: { provider, transactionId,
        submissionId, requestKey, imageSha256: candidate.imageSha256 } }, null, controller.signal);
      if (controller.signal.aborted || !mounted.current) return;
      if (result.reuse === "own") {
        setDialog({ kind: "duplicate", title: "Payment already reported", message: `This transaction is already linked to your request ${result.reference ?? ""}. Use that existing request; it cannot be paid into your account twice.` }); return;
      }
      if (result.reuse === "reported" || result.imageRepeated) {
        setDialog({ kind: "reuse", title: result.reuse === "reported" ? "Transaction already reported" : "Screenshot previously uploaded", candidate, text, metadata: recognized,
          message: "Use another screenshot, or keep it for review if this is your payment." }); return;
      }
      accept(candidate, recognized, text);
    } catch {
      if (!controller.signal.aborted && mounted.current) {
        if (checking) setHint("Couldn't check this payment. Try again.");
        else accept(candidate, meta, "");
      }
    } finally {
      running.current = false;
      abort.current = null;
      if (mounted.current) { setProcessing(false); setCancellable(false); onBusyChange(false); }
    }
  }
  async function prepare(file: File, recheck = false) {
    if (!mounted.current || running.current || disabled) return;
    running.current = true; abort.current = null; setHint(""); onBusyChange(true); setProcessing(true);
    let candidate: Candidate | null = null;
    try {
      if (!file.size || file.size > 25_000_000 || !file.type.startsWith("image/")) { setHint("Choose an image under 25 MB."); return; }
      const sourceSha256 = await screenshotDigest(file);
      if (!recheck && image && sourceSha256 === metadata?.sourceSha256) { duplicate(); return; }
      const prepared = await preparePaymentImage(file), imageSha256 = await screenshotDigest(prepared);
      if (!mounted.current) return;
      if (!recheck && image && imageSha256 === (metadata?.imageSha256 ?? await screenshotDigest(image))) { duplicate(); return; }
      // OCR reads the source before upload compression; only the prepared image
      // is retained in checkout evidence after the reading finishes.
      candidate = { image: prepared, ocrImage: file, sourceSha256, imageSha256 };
      if (image && !recheck) {
        setDialog({ kind: "replace", title: "Replace screenshot?", message: "Only one screenshot can be attached to this transaction. Your current screenshot stays until the replacement passes its checks.", candidate }); return;
      }
    } catch { if (mounted.current) setHint("Choose a different image or add a message."); }
    finally { running.current = false; if (mounted.current) { setProcessing(false); onBusyChange(false); } }
    if (candidate && mounted.current) await read(candidate);
  }
  async function choose(files: File[]) {
    if (!mounted.current || disabled || running.current) return;
    invalidatePaste(); close(); setHint("");
    if (files.length === 1) { await prepare(files[0]!); return; }
    if (!files.length) { setHint("Copy or upload a photo."); return; }
    if (files.length > 8 || files.some(file => file.size > 25_000_000)) { setHint("Choose an image under 25 MB."); return; }
    running.current = true; onBusyChange(true); setProcessing(true);
    try {
      const unique: File[] = [], hashes = new Set<string>();
      for (const file of files) { const hash = await screenshotDigest(file); if (!hashes.has(hash)) { unique.push(file); hashes.add(hash); } }
      if (!mounted.current) return;
      const picked = unique.map(file => { const url = URL.createObjectURL(file); urls.current.push(url); return { file, url }; });
      setDialog({ kind: "pick", title: "Choose one screenshot", message: `One screenshot is allowed per transaction.${unique.length < files.length ? " Repeated copies were removed." : ""} Select the image you want to use.`, files: picked });
    } catch { if (mounted.current) setHint("Choose a different image or add a message."); }
    finally { running.current = false; if (mounted.current) { onBusyChange(false); setProcessing(false); } }
  }
  async function paste() {
    const generation = ++pasteGeneration.current;
    setHint("");
    try {
      const items = await navigator.clipboard?.read?.() ?? [], files: File[] = [];
      for (const item of items) {
        const type = item.types.find(type => type.startsWith("image/"));
        if (type) files.push(new File([await item.getType(type)], "Pasted screenshot", { type }));
      }
      if (files.length) { if (generation === pasteGeneration.current) await choose(files); return; }
    } catch { /* Pasting with the browser or uploading may still work. */ }
    if (generation === pasteGeneration.current) {
      field.current?.focus();
      setHint("Paste here or upload a photo.");
    }
  }
  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    const files = [...event.clipboardData?.items ?? []].filter(item => item.kind === "file" && item.type.startsWith("image/")).flatMap(item => item.getAsFile() ?? []);
    if (files.length) { event.preventDefault(); void choose(files); }
  }
  function takePhoto() {
    invalidatePaste();
    if (/Android|iPhone|iPad|iPod|GoalHintNative\/android/iu.test(navigator.userAgent)) camera.current?.click();
    else setCameraOpen(true);
  }
  function closeCamera() { setCameraOpen(false); requestAnimationFrame(() => cameraButton.current?.focus()); }
  const busy = disabled || processing;
  const ready = !!image && metadata?.version === 1;
  return <CheckoutEvidenceField>
    <header><label htmlFor={`${id}-file`}>Payment screenshot</label></header>
    <VisuallyHidden as="input" ref={input} id={`${id}-file`} type="file" accept="image/*" disabled={busy}
      onChange={event => { const files = [...event.currentTarget.files ?? []]; event.currentTarget.value = ""; if (files.length) void choose(files); }} />
    <VisuallyHidden as="input" ref={camera} type="file" accept="image/*" capture="environment" disabled={busy} aria-label="Take a payment photo"
      onChange={event => { const files = [...event.currentTarget.files ?? []]; event.currentTarget.value = ""; if (files.length) void choose(files); }} />
    <CheckoutScreenshot ref={field} role="group" tabIndex={0} aria-label="Choose or paste a payment screenshot" aria-describedby={hint ? `${id}-hint` : undefined} onPaste={onPaste}>
      <div data-screenshot-actions aria-busy={processing}><Button ref={cameraButton} variant="secondary" disabled={busy} onClick={takePhoto}><CameraIcon />Take photo</Button>
        <Button variant="secondary" disabled={busy} onClick={() => { invalidatePaste(); input.current?.click(); }}><ImageIcon />Upload photo</Button>
        <Button variant="quiet" disabled={busy} onClick={() => void paste()}><ClipboardIcon />Paste photo</Button></div>
      {image && <div data-screenshot-preview><PaymentImagePreview image={image} disabled={busy} compact />
        <Button variant="quiet" disabled={busy} onClick={() => { invalidatePaste(); setHint(""); onRemove(); }}><TrashIcon />Remove</Button></div>}
      {image && !ready && !processing && <Button variant="secondary" disabled={disabled} onClick={() => void prepare(new File([image], "Saved screenshot", { type: image.type }), true)}>Recheck saved screenshot</Button>}
      {processing && <CheckoutEvidenceMessage role="status">Reading payment details…</CheckoutEvidenceMessage>}
      {cancellable && <Button variant="quiet" onClick={() => abort.current?.abort()}>Cancel reading</Button>}
      {hint && <CheckoutEvidenceMessage id={`${id}-hint`} role="status">{hint}</CheckoutEvidenceMessage>}
    </CheckoutScreenshot>
    {cameraOpen && <PaymentCamera onClose={closeCamera}
      onCapture={file => { closeCamera(); void choose([file]); }}
      onChoose={() => { closeCamera(); input.current?.click(); }} />}
    {dialog && <CheckoutDialog id={`${id}-dialog`} title={dialog.title} open onCancel={close} closeLabel="Close screenshot message"
      footer={dialog.kind === "replace" ? <><CriteriaDialogButton variant="secondary" onClick={close}>Keep current</CriteriaDialogButton>
        <CriteriaDialogButton onClick={() => { const candidate = dialog.candidate!; close(); void read(candidate); }}>Replace screenshot</CriteriaDialogButton></>
        : dialog.kind === "pick" ? <><CriteriaDialogButton variant="secondary" onClick={close}>Cancel</CriteriaDialogButton>
          <CriteriaDialogButton disabled={selected === null} onClick={() => { const file = dialog.files![selected!]!.file; close(); void prepare(file); }}>Use selected screenshot</CriteriaDialogButton></>
        : dialog.kind === "reuse" ? <><CriteriaDialogButton variant="secondary" onClick={() => { close(); input.current?.click(); }}>Try another screenshot</CriteriaDialogButton>
          <CriteriaDialogButton onClick={() => accept(dialog.candidate!, dialog.metadata!, dialog.text!)}>Keep for review</CriteriaDialogButton></>
        : <CriteriaDialogButton onClick={close}>OK</CriteriaDialogButton>}>
      <p>{dialog.message}</p>
      {dialog.kind === "pick" && dialog.files?.map((picked, index) => <label key={picked.url} style={{ display: "flex", alignItems: "center", gap: "var(--gh-spacing-2)", marginBlock: "var(--gh-spacing-2)" }}>
        <input type="radio" name={`${id}-choice`} checked={selected === index} onChange={() => setSelected(index)} />
        <Preview src={picked.url} alt={`Screenshot ${index + 1}`} style={{ maxWidth: "var(--gh-size-20)", maxHeight: "var(--gh-size-20)" }} />Screenshot {index + 1}
      </label>)}
    </CheckoutDialog>}
  </CheckoutEvidenceField>;
}
