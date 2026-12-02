"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SALES_STAGES } from "@/lib/salesStage";
import { Search, X } from "lucide-react";

interface SalesOption {
  id: string;
  display_name: string;
}

export function PipelinesFilters({
  q,
  salesStage,
  salesId,
  sortBy,
  sortOrder,
  salesOptions,
  showSalesFilter = true,
  showStageFilter = true,
  salesStageOptions = SALES_STAGES,
  basePath = "/dashboard",
}: {
  q?: string;
  salesStage?: string;
  salesId?: string;
  sortBy?: string;
  sortOrder?: string;
  salesOptions: SalesOption[];
  showSalesFilter?: boolean;
  showStageFilter?: boolean;
  salesStageOptions?: readonly string[];
  basePath?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchKey = searchParams.toString();
  const [searchDraft, setSearchDraft] = useState(q ?? "");

  useEffect(() => {
    setSearchDraft(q ?? "");
  }, [q]);

  useEffect(() => {
    const trimmed = searchDraft.trim();
    const current = (q ?? "").trim();
    if (trimmed === current) return;

    const handle = window.setTimeout(() => {
      const next = new URLSearchParams(searchKey);
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      next.delete("page");
      const qs = next.toString();
      const href = qs ? `${basePath}?${qs}` : basePath;
      const here = searchKey ? `${basePath}?${searchKey}` : basePath;
      if (href === here) return;
      router.push(href);
    }, 400);

    return () => window.clearTimeout(handle);
  }, [searchDraft, q, searchKey, router, basePath]);

  function updateFilter(key: string, value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    const qs = next.toString();
    router.push(qs ? `${basePath}?${qs}` : basePath);
  }

  const salesLabel = salesId
    ? salesOptions.find((s) => s.id === salesId)?.display_name ?? "Sales"
    : null;

  const chips: { key: string; label: string; value: string }[] = [];
  if (q?.trim()) chips.push({ key: "q", label: "Search", value: q.trim() });
  if (showStageFilter && salesStage) {
    chips.push({ key: "sales_stage", label: "Stage", value: salesStage });
  }
  if (showSalesFilter && salesId && salesLabel) {
    chips.push({ key: "sales_id", label: "Sales", value: salesLabel });
  }
  if (sortBy && sortBy !== "date") {
    chips.push({
      key: "sort_by",
      label: "Sort",
      value: sortBy === "target_closing" ? "Target closing" : sortBy,
    });
  }
  if (sortOrder && sortOrder !== "desc") {
    chips.push({ key: "sort_order", label: "Order", value: "Ascending" });
  }

  const hasFilters = chips.length > 0;

  return (
    <section className="filter-panel" aria-label="Pipeline filters">
      <div className="border-b border-slate-200/70 px-3 py-2.5 sm:px-4">
        <label className="relative block">
          <span className="sr-only">Search pipelines</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const trimmed = searchDraft.trim();
                const next = new URLSearchParams(searchParams.toString());
                if (trimmed) next.set("q", trimmed);
                else next.delete("q");
                next.delete("page");
                const qs = next.toString();
                router.push(qs ? `${basePath}?${qs}` : basePath);
              }
            }}
            placeholder="Search quote no, pipeline, customer, or PIC…"
            className="input-field w-full pl-9 pr-9"
            autoComplete="off"
          />
          {searchDraft ? (
            <button
              type="button"
              onClick={() => {
                setSearchDraft("");
                updateFilter("q", "");
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </label>
      </div>

      <div className="filter-bar">
        {showStageFilter && (
          <label className="filter-bar__field">
            <span>Stage</span>
            <select
              value={salesStage ?? ""}
              onChange={(e) => updateFilter("sales_stage", e.target.value)}
              aria-label="Sales stage"
            >
              <option value="">All stages</option>
              {salesStageOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        )}

        {showSalesFilter && (
          <label className="filter-bar__field">
            <span>Owner</span>
            <select
              value={salesId ?? ""}
              onChange={(e) => updateFilter("sales_id", e.target.value)}
              aria-label="Sales owner"
            >
              <option value="">All sales</option>
              {salesOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.display_name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="filter-bar__field">
          <span>Sort</span>
          <select
            value={sortBy ?? "date"}
            onChange={(e) => updateFilter("sort_by", e.target.value)}
            aria-label="Sort by"
          >
            <option value="date">Date created</option>
            <option value="target_closing">Target closing</option>
          </select>
        </label>

        <label className="filter-bar__field">
          <span>Order</span>
          <select
            value={sortOrder ?? "desc"}
            onChange={(e) => updateFilter("sort_order", e.target.value)}
            aria-label="Sort order"
          >
            <option value="desc">Newest first</option>
            <option value="asc">Oldest first</option>
          </select>
        </label>

        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSearchDraft("");
              router.push(basePath);
            }}
            className="filter-bar__reset"
          >
            Reset
          </button>
        )}
      </div>

      {chips.some((chip) => chip.key !== "q") && (
        <div className="filter-bar__chips">
          {chips
            .filter((chip) => chip.key !== "q")
            .map((chip) => (
              <button
                key={chip.key}
                type="button"
                className="filter-chip"
                onClick={() => updateFilter(chip.key, "")}
                title={`Remove ${chip.label}`}
              >
                <span className="opacity-70">{chip.label}</span>
                <span className="font-semibold text-cyan-900">{chip.value}</span>
                <X className="h-3 w-3 opacity-60" />
              </button>
            ))}
        </div>
      )}
    </section>
  );
}
