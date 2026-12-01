"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Check, ExternalLink, LifeBuoy, Loader2, X } from "lucide-react";
import { formatNumberAsThousands, formatThousandsInput, parseThousandsInput } from "@/lib/formatThousands";
import { isTenderOrNegotiationStage, isWonStage, type SalesStage } from "@/lib/salesStage";

type HandoverDefaults = {
  projectName: string;
  customerName: string;
  contractValue: number;
  scopeSummary: string;
  targetDeliveryDate: string;
};

function platformHref(base: string, path: string) {
  return `${base.replace(/\/+$/, "")}${path}`;
}

function formatLinkedDate(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function PipelineProjectHandover({
  pipelineId,
  salesStage,
  projectId,
  convertedAt,
  platformUrl,
  salesPicEmail,
  defaults,
}: {
  pipelineId: string;
  salesStage: SalesStage;
  projectId: string | null;
  convertedAt: string | null;
  platformUrl: string | null;
  salesPicEmail: string | null;
  defaults: HandoverDefaults;
}) {
  const router = useRouter();
  const [linkedId, setLinkedId] = useState(projectId);
  const [linkedAt, setLinkedAt] = useState(convertedAt);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState(defaults.projectName);
  const [customerName, setCustomerName] = useState(defaults.customerName);
  const [valueDisplay, setValueDisplay] = useState(formatNumberAsThousands(defaults.contractValue));
  const [scopeSummary, setScopeSummary] = useState(defaults.scopeSummary);
  const [targetDeliveryDate, setTargetDeliveryDate] = useState(defaults.targetDeliveryDate);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!successNotice) return;
    const timer = window.setTimeout(() => setSuccessNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [successNotice]);

  useEffect(() => {
    setLinkedId(projectId);
    setLinkedAt(convertedAt);
  }, [projectId, convertedAt]);

  useEffect(() => {
    if (!open) return;
    setProjectName(defaults.projectName);
    setCustomerName(defaults.customerName);
    setValueDisplay(formatNumberAsThousands(defaults.contractValue));
    setScopeSummary(defaults.scopeSummary);
    setTargetDeliveryDate(defaults.targetDeliveryDate);
    setError(null);
    // Reset only when the dialog opens, so typing is not wiped by a parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, busy]);

  const won = isWonStage(salesStage);
  const inTender = isTenderOrNegotiationStage(salesStage);
  if (!won && !inTender) return null;

  const supportUrl = platformUrl
    ? platformHref(platformUrl, `/requests/new?pipeline_id=${encodeURIComponent(pipelineId)}`)
    : null;
  const projectUrl =
    platformUrl && linkedId
      ? platformHref(platformUrl, `/projects/${encodeURIComponent(linkedId)}`)
      : null;
  const linkedLabel = formatLinkedDate(linkedAt);

  async function viewProject() {
    setOpening(true);
    setLinkNote(null);
    setError(null);
    try {
      const response = await fetch(
        `/api/projects/open?pipeline_id=${encodeURIComponent(pipelineId)}`
      );
      const data = (await response.json().catch(() => null)) as {
        available?: boolean;
        url?: string;
        error?: string;
      } | null;

      if (data?.available && data.url) {
        window.open(data.url, "_blank", "noopener,noreferrer");
        return;
      }

      if (data && data.available === false) {
        setLinkedId(null);
        setLinkedAt(null);
        setLinkNote("That project was deleted, so the view link was removed.");
        router.refresh();
        return;
      }

      setError(data?.error || "Could not open the project. Try again.");
    } catch {
      setError("Could not confirm the project. Try again.");
    } finally {
      setOpening(false);
    }
  }

  async function confirmHandover() {
    const contractValue = parseThousandsInput(valueDisplay);
    if (!projectName.trim()) {
      setError("Project name is required.");
      return;
    }
    if (!customerName.trim()) {
      setError("Customer is required.");
      return;
    }
    if (contractValue == null) {
      setError("Contract value is required.");
      return;
    }
    if (!targetDeliveryDate) {
      setError("Target delivery date is required.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/projects/convert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pipeline_id: pipelineId,
          project_name: projectName.trim(),
          customer_name: customerName.trim(),
          contract_value: contractValue,
          scope_summary: scopeSummary.trim(),
          target_delivery_date: targetDeliveryDate,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        project_id?: string;
        converted_to_project_at?: string | null;
      } | null;

      if (data?.project_id) {
        const sameProject = Boolean(linkedId) && data.project_id === linkedId;
        setLinkedId(data.project_id);
        setLinkedAt(data.converted_to_project_at ?? linkedAt);
        if (sameProject && response.ok) {
          setError(
            "Project Platform still has this project, so the same link was kept. Delete it there, then convert again."
          );
          return;
        }
        setOpen(false);
        if (!response.ok) {
          setError(data.error || "Conversion failed. Try again.");
        } else {
          setError(null);
          setLinkNote(null);
          setSuccessNotice("Converted to Project.");
        }
        router.refresh();
        return;
      }

      setError(data?.error || "Conversion failed. Try again.");
    } catch {
      setError("Could not reach Sales. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">Project Platform</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
            {linkedId
              ? `Handed over${linkedLabel ? ` ${linkedLabel}` : ""}. Convert again after that project is deleted.`
              : won
                ? "This win can be opened as a project."
                : "Ask engineering to review this tender."}
          </p>
          {linkNote && !open && <p className="mt-1 text-xs text-slate-500">{linkNote}</p>}
          {error && !open && <p className="mt-1 text-xs text-red-600">{error}</p>}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {inTender &&
            (supportUrl ? (
              <a
                href={supportUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary w-full sm:w-auto"
              >
                <LifeBuoy className="h-4 w-4" />
                Request Technical Support
              </a>
            ) : (
              <p className="text-xs text-slate-500">
                Technical support link needs NEXT_PUBLIC_PROJECT_PLATFORM_URL.
              </p>
            ))}

          {won && linkedId && (
            <>
              <span className="badge border border-emerald-200 bg-emerald-50 text-emerald-800">
                Converted to Project
              </span>
              {projectUrl ? (
                <button
                  type="button"
                  className="btn-secondary w-full sm:w-auto"
                  onClick={() => void viewProject()}
                  disabled={opening}
                >
                  {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                  {opening ? "Checking…" : "View in Project Platform"}
                </button>
              ) : (
                <span className="text-xs text-slate-500">Project link is not configured.</span>
              )}
            </>
          )}

          {won && (
            <button
              type="button"
              className={`${linkedId ? "btn-secondary" : "btn-primary"} w-full sm:w-auto`}
              onClick={() => setOpen(true)}
            >
              <ArrowRightLeft className="h-4 w-4" />
              Convert to Project
            </button>
          )}
        </div>
      </div>

      {mounted &&
        successNotice &&
        createPortal(
          <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[220] flex justify-center px-4 safe-pb">
            <div
              role="status"
              className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3 shadow-elevated"
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
              </span>
              <p className="min-w-0 flex-1 pt-0.5 text-sm font-medium text-slate-900">
                {successNotice}
              </p>
              <button
                type="button"
                className="btn-ghost h-8 w-8 shrink-0 px-0 text-slate-400"
                aria-label="Dismiss"
                onClick={() => setSuccessNotice(null)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>,
          document.body
        )}

      {mounted &&
        open &&
        createPortal(
          <div className="fixed inset-0 z-[200] flex items-end justify-center sm:items-center sm:p-4">
            <button
              type="button"
              className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px]"
              aria-label="Close"
              disabled={busy}
              onClick={() => {
                if (!busy) setOpen(false);
              }}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="convert-project-title"
              aria-busy={busy}
              className="relative z-10 flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-elevated animate-slide-up safe-pb sm:rounded-2xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2 id="convert-project-title" className="text-base font-semibold text-slate-900">
                    Convert to Project
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    {linkedId
                      ? "Delete the previous project in Project Platform first. This sends a new handover."
                      : "Check the handover, then send it to Project Platform."}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-ghost h-9 w-9 shrink-0 px-0"
                  aria-label="Close"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form
                className="space-y-4 overflow-y-auto px-5 py-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy) void confirmHandover();
                }}
              >
                <div className="pipeline-field">
                  <label className="pipeline-label" htmlFor="handover-project-name">
                    Project name
                  </label>
                  <input
                    id="handover-project-name"
                    className="input-field"
                    value={projectName}
                    onChange={(event) => setProjectName(event.target.value)}
                    disabled={busy}
                    required
                    maxLength={200}
                  />
                </div>
                <div className="pipeline-field">
                  <label className="pipeline-label" htmlFor="handover-customer">
                    Customer
                  </label>
                  <input
                    id="handover-customer"
                    className="input-field"
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                    disabled={busy}
                    required
                    maxLength={200}
                  />
                </div>
                <div className="pipeline-field">
                  <label className="pipeline-label" htmlFor="handover-value">
                    Contract value
                  </label>
                  <div className="pipeline-currency-wrap">
                    <span className="pipeline-currency-affix">Rp</span>
                    <input
                      id="handover-value"
                      className="input-field tabular-nums"
                      inputMode="numeric"
                      autoComplete="off"
                      value={valueDisplay}
                      onChange={(event) => setValueDisplay(formatThousandsInput(event.target.value))}
                      disabled={busy}
                      required
                    />
                  </div>
                </div>
                <div className="pipeline-field">
                  <label className="pipeline-label" htmlFor="handover-scope">
                    Scope / PO summary
                  </label>
                  <textarea
                    id="handover-scope"
                    className="input-field min-h-[6.5rem] resize-y"
                    value={scopeSummary}
                    onChange={(event) => setScopeSummary(event.target.value)}
                    disabled={busy}
                    maxLength={4000}
                    rows={4}
                  />
                </div>
                <div className="pipeline-field">
                  <label className="pipeline-label" htmlFor="handover-delivery">
                    Target delivery date
                  </label>
                  <input
                    id="handover-delivery"
                    type="date"
                    className="input-field"
                    value={targetDeliveryDate}
                    onChange={(event) => setTargetDeliveryDate(event.target.value)}
                    disabled={busy}
                    required
                  />
                </div>
                <p className="text-xs leading-relaxed text-slate-500">
                  {salesPicEmail
                    ? `Sales PIC sent with this handover: ${salesPicEmail}`
                    : "This pipeline has no sales email, so the handover cannot be sent."}
                </p>
                {error && <p className="text-sm text-red-600">{error}</p>}
                {busy && (
                  <p className="text-sm text-slate-600">Sending the handover to Project Platform…</p>
                )}

                <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    className="btn-secondary w-full sm:w-auto"
                    disabled={busy}
                    onClick={() => setOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary w-full sm:w-auto"
                    disabled={busy || !salesPicEmail}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {busy ? "Converting…" : "Confirm handover"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
