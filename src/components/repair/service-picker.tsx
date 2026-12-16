"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Phone, Plus } from "lucide-react";
import { WhatsAppIcon } from "@/components/ui/whatsapp-icon";
import { useI18n } from "@/i18n/client";
import { apiFetch } from "@/lib/api-client";
import { formatPaise } from "@/lib/format";
import { isValidPincode } from "@/lib/phone";
import { cn } from "@/lib/cn";
import { sumEstimates, type Estimate } from "@/lib/repair-estimates";
import { IssueIcon } from "./visuals";

export type PickerService = { id: string; slug: string; name: string; description: string | null; estimate: Estimate | null };
type Fee = { feePaise: number; waivedIfApproved: boolean } | null;

const MAX_NOTES = 500;

/** "₹1,299 – ₹4,999", or one price when there is no upper bound. */
export const priceRange = (e: Estimate, locale: string) => (e.maxPaise ? `${formatPaise(e.minPaise, locale)} – ${formatPaise(e.maxPaise, locale)}` : formatPaise(e.minPaise, locale));

/**
 * Model page body: service cards with estimated prices, and a "repair list" summary with the estimated total,
 * diagnosis fee, pincode check and notes. "Book now" hands the selection to the booking wizard via the URL.
 */
export function ServicePicker({
  modelId,
  services,
  initialFee,
  contact,
}: {
  modelId: string;
  services: PickerService[];
  initialFee: Fee;
  contact: { tel: string | null; wa: string | null };
}) {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  // "Other problem": typed by the customer, priced after diagnosis.
  const [otherOn, setOtherOn] = useState(false);
  const [otherText, setOtherText] = useState("");
  const [fee, setFee] = useState<{ key: string; fee: Fee } | null>(null);

  const chosen = services.filter((s) => selected.includes(s.id));
  const total = sumEstimates(chosen.map((s) => s.estimate));
  const feeKey = selected.slice().sort().join(",");
  const currentFee = fee?.key === feeKey ? fee.fee : initialFee;

  // The diagnosis fee can depend on the chosen issues (e.g. liquid damage), so refresh it on change.
  useEffect(() => {
    if (!feeKey) return;
    let alive = true;
    apiFetch<Fee>(`/api/v1/repair/diagnosis-fee?modelId=${modelId}&issueTypeIds=${feeKey}`, { locale })
      .then((f) => alive && setFee({ key: feeKey, fee: f }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [feeKey, modelId, locale]);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const otherReady = otherOn && otherText.trim().length >= 3;
  const bookable = selected.length > 0 || otherReady;
  const params = new URLSearchParams({ model: modelId, issues: selected.join(",") });
  if (otherOn) params.set("other", "1");
  const allNotes = [otherOn ? otherText.trim() : "", notes.trim()].filter(Boolean).join("\n");
  if (allNotes) params.set("notes", allNotes.slice(0, MAX_NOTES));
  const bookHref = `/${locale}/repairs/book?${params}`;
  const range = (min: number, max: number | null) => priceRange({ minPaise: min, maxPaise: max }, locale);

  const bookButton = (extra?: string, disabledLabel = t("repairFlow.checkout")) =>
    bookable ? (
      <Link href={bookHref} className={cn("flex h-12 items-center justify-center gap-2 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary-hover", extra)}>
        {t("repairFlow.checkout")} <span aria-hidden>→</span>
      </Link>
    ) : (
      <span aria-disabled className={cn("flex h-12 cursor-not-allowed items-center justify-center rounded-lg bg-surface-muted font-semibold text-muted", extra)}>
        {disabledLabel}
      </span>
    );

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_22rem]">
      <section aria-labelledby="pick-title" className="min-w-0">
        <h2 id="pick-title" className="text-lg font-semibold">
          {t("repairFlow.pickServices")}
        </h2>
        <ul className="mt-4 grid grid-cols-3 gap-x-2 gap-y-3 sm:gap-3 xl:grid-cols-4">
          {services.map((s) => (
            <li key={s.id}>
              <ServiceCard service={s} active={selected.includes(s.id)} onToggle={() => toggle(s.id)} price={s.estimate ? range(s.estimate.minPaise, s.estimate.maxPaise) : null} />
            </li>
          ))}
          <li>
            <OtherCard active={otherOn} onToggle={() => setOtherOn((o) => !o)} />
          </li>
        </ul>
        {otherOn && (
          <label className="mt-3 block rounded-2xl border border-dashed border-success bg-success-soft/40 p-3 text-sm">
            <span className="mb-1 block font-semibold">{t("repairFlow.otherTitle")}</span>
            <textarea
              autoFocus
              value={otherText}
              onChange={(e) => setOtherText(e.target.value)}
              maxLength={300}
              rows={2}
              placeholder={t("repairFlow.otherPlaceholder")}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-base sm:text-sm"
            />
          </label>
        )}
      </section>

      <aside aria-labelledby="list-title" className="lg:sticky lg:top-24 lg:self-start">
        {/* Desktop: capped to the viewport so "Book now" stays pinned in view; the body scrolls instead. */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-sm lg:max-h-[calc(100dvh-7rem)]">
          <h2 id="list-title" className="shrink-0 border-b border-border bg-surface-muted px-4 py-3 text-center font-semibold">
            {t("repairFlow.repairList")}
          </h2>
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4">
            {chosen.length === 0 && !otherOn ? (
              <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center">
                <p className="text-sm font-semibold">{t("repairFlow.noneSelected")}</p>
                <p className="mt-0.5 text-xs text-muted">{t("repairFlow.noneSelectedHint")}</p>
              </div>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {chosen.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-3 py-2">
                    <span>{s.name}</span>
                    <span className="shrink-0 text-right font-medium tabular-nums">{s.estimate ? range(s.estimate.minPaise, s.estimate.maxPaise) : t("repairFlow.noEstimate")}</span>
                  </li>
                ))}
                {otherOn && (
                  <li className="flex items-start justify-between gap-3 py-2">
                    <span className="min-w-0">
                      {t("repairFlow.otherTitle")}
                      {otherText.trim() && <span className="block truncate text-xs text-muted">{otherText.trim()}</span>}
                    </span>
                    <span className="shrink-0 text-right text-muted">{t("repairFlow.noEstimate")}</span>
                  </li>
                )}
              </ul>
            )}

            <dl className="space-y-2 border-t border-border pt-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="font-semibold">{t("repairFlow.estimatedTotal")}</dt>
                <dd className="text-right text-lg font-bold tabular-nums" aria-live="polite">
                  {total.minPaise ? range(total.minPaise, total.maxPaise) : formatPaise(0, locale)}
                  {total.unpriced > 0 && <span className="block text-xs font-normal text-muted">{t("repairFlow.unpriced", { count: total.unpriced })}</span>}
                </dd>
              </div>
              {currentFee && currentFee.feePaise > 0 && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">{t("repairFlow.diagnosisFee")}</dt>
                  <dd className="text-right tabular-nums">
                    {formatPaise(currentFee.feePaise, locale)}
                    {currentFee.waivedIfApproved && <span className="block text-xs text-success">{t("repairFlow.feeWaived")}</span>}
                  </dd>
                </div>
              )}
            </dl>
            <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">{t("repairFlow.estimateNote")}</p>

            <PincodeCheck />

            {/* Optional, so it stays out of the way until asked for. */}
            {notesOpen ? (
              <label className="block text-sm">
                <span className="mb-1 block font-medium">{t("repairFlow.notesLabel")}</span>
                <textarea
                  autoFocus
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={MAX_NOTES}
                  rows={3}
                  placeholder={t("repairFlow.notesPlaceholder")}
                  className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-base sm:text-sm"
                />
              </label>
            ) : (
              <button type="button" onClick={() => setNotesOpen(true)} className="text-sm font-semibold text-primary hover:underline">
                {t("repairFlow.addNotes")}
              </button>
            )}

            {(contact.wa || contact.tel) && (
              <div className="rounded-lg bg-surface-muted p-3 text-sm">
                <p className="font-semibold">{t("repairFlow.unsureTitle")}</p>
                <p className="text-xs text-muted">{t("repairFlow.unsureBody")}</p>
                <div className="mt-2 flex gap-2">
                  {contact.wa && (
                    <a href={contact.wa} target="_blank" rel="noopener noreferrer" className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#25D366] text-xs font-semibold text-black hover:brightness-95">
                      <WhatsAppIcon className="size-4" /> {t("repairFlow.chatWhatsapp")}
                    </a>
                  )}
                  {contact.tel && (
                    <a href={contact.tel} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface text-xs font-semibold hover:bg-surface-muted">
                      <Phone aria-hidden className="size-4" /> {t("repairFlow.callUs")}
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="hidden shrink-0 space-y-3 border-t border-border p-4 lg:block">
            {bookButton(undefined, t("repairFlow.checkoutDisabled"))}
            <ul className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-muted">
              {(["point1", "point2", "point3"] as const).map((k) => (
                <li key={k} className="flex items-center gap-1">
                  <Check aria-hidden className="size-3.5 text-success" /> {t(`repairFlow.${k}`)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </aside>

      {/* Mobile: keep the total and the action in reach. */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-4 py-3 shadow-[0_-8px_24px_-12px_rgba(20,33,61,0.25)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">{t("repairFlow.estimatedTotal")}</p>
            <p className="truncate font-bold tabular-nums">{total.minPaise ? range(total.minPaise, total.maxPaise) : t("repairFlow.noneSelected")}</p>
          </div>
          {bookButton("px-6")}
        </div>
      </div>
    </div>
  );
}

/**
 * Quick-commerce style repair tile: a soft picture well with the ADD button sitting on its lower edge,
 * then name and estimated price. Three a row on phones. The whole tile toggles; ADD stays the keyboard
 * and screen-reader control.
 */
function Tile({
  active,
  onToggle,
  iconSlug,
  name,
  addLabel,
  dashed,
  children,
}: {
  active: boolean;
  onToggle: () => void;
  iconSlug: string;
  name: string;
  addLabel: string;
  dashed?: boolean;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      onClick={onToggle}
      className={cn(
        "flex h-full cursor-pointer flex-col rounded-2xl border bg-surface p-2 transition duration-200 sm:p-2.5",
        active ? "border-success shadow-md" : cn("sm:hover:-translate-y-0.5 sm:hover:shadow-lg", dashed ? "border-dashed border-foreground/30" : "border-border"),
      )}
    >
      <div className={cn("relative flex aspect-[5/4] items-center justify-center rounded-xl transition", active ? "bg-success-soft" : "bg-surface-muted")}>
        <IssueIcon slug={iconSlug} className="size-10 text-foreground sm:size-14" />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          aria-pressed={active}
          aria-label={addLabel}
          className={cn(
            "absolute right-1.5 -bottom-3.5 inline-flex h-8 min-w-[4.25rem] items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-extrabold tracking-wide uppercase shadow-sm transition sm:right-2",
            active ? "border-success bg-success text-white" : "border-success bg-surface text-success hover:bg-success-soft",
          )}
        >
          {active ? (
            <>
              <Check aria-hidden className="size-3.5" strokeWidth={3} /> {t("repairFlow.added")}
            </>
          ) : (
            <>
              {t("repairFlow.add")} <Plus aria-hidden className="size-3.5" strokeWidth={3} />
            </>
          )}
        </button>
      </div>
      <div className="flex flex-1 flex-col px-0.5 pt-5">
        <h3 className="line-clamp-2 text-[0.8rem] leading-snug font-semibold sm:text-sm">{name}</h3>
        {children}
      </div>
    </div>
  );
}

export function ServiceCard({ service: s, active, onToggle, price }: { service: Pick<PickerService, "slug" | "name" | "description">; active: boolean; onToggle: () => void; price: string | null }) {
  const { t } = useI18n();
  return (
    <Tile active={active} onToggle={onToggle} iconSlug={s.slug} name={s.name} addLabel={active ? t("repairFlow.removeService", { service: s.name }) : t("repairFlow.addService", { service: s.name })}>
      {s.description && <p className="mt-1 hidden text-xs text-muted sm:line-clamp-2">{s.description}</p>}
      <div className="mt-auto pt-1.5">
        {price && <p className="text-[0.65rem] font-medium tracking-wide text-muted uppercase">{t("repairFlow.estimated")}</p>}
        <p className={cn("text-[0.8rem] leading-tight font-bold tabular-nums sm:text-sm", !price && "font-medium text-muted")}>{price ?? t("repairFlow.noEstimate")}</p>
      </div>
    </Tile>
  );
}

/** The last tile: a problem that isn't listed; the customer describes it in a box next to the grid. */
export function OtherCard({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const name = t("repairFlow.otherTitle");
  return (
    <Tile active={active} onToggle={onToggle} iconSlug="other" name={name} dashed addLabel={t(active ? "repairFlow.removeService" : "repairFlow.addService", { service: name })}>
      <p className="mt-1 hidden text-xs text-muted sm:line-clamp-2">{t("repairFlow.otherBody")}</p>
      <p className="mt-auto pt-1.5 text-[0.8rem] font-medium text-muted sm:text-sm">{t("repairFlow.noEstimate")}</p>
    </Tile>
  );
}

function PincodeCheck() {
  const { t, locale } = useI18n();
  const [pin, setPin] = useState("");
  const [state, setState] = useState<{ pending?: boolean; ok?: boolean; locality?: string; error?: string } | null>(null);
  const check = async () => {
    if (!isValidPincode(pin)) return setState({ error: t("validation.pincode") });
    setState({ pending: true });
    try {
      const r = await apiFetch<{ serviceable: boolean; locality?: string }>(`/api/v1/serviceability?pincode=${pin}`, { locale });
      setState({ ok: r.serviceable, locality: r.locality });
    } catch {
      setState({ error: t("errors.generic") });
    }
  };
  return (
    <form
      className="text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        check();
      }}
    >
      <label htmlFor="pin-check" className="mb-1 block font-medium">
        {t("repairFlow.pincodeTitle")}
      </label>
      <div className="flex gap-2">
        <input
          id="pin-check"
          inputMode="numeric"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          placeholder={t("repairFlow.pincodePlaceholder")}
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-base sm:text-sm"
        />
        <button type="submit" disabled={state?.pending} className="h-10 rounded-lg bg-foreground px-4 text-sm font-semibold text-white hover:bg-foreground/85 disabled:opacity-60">
          {t("repairFlow.check")}
        </button>
      </div>
      <p aria-live="polite" className="mt-1.5 text-xs empty:hidden">
        {state?.error && <span className="text-danger">{state.error}</span>}
        {state?.ok === true && <span className="text-success">✓ {t("repairFlow.serviceable", { locality: state.locality ?? pin })}</span>}
        {state?.ok === false && <span className="text-warning">{t("repairFlow.notServiceable")}</span>}
      </p>
    </form>
  );
}
