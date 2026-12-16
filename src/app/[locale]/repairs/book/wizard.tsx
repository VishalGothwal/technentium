"use client";
import { track } from "@/components/site/analytics";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Camera, Check, ImagePlus, MapPin, MessageSquareText, PackageCheck, Receipt, Store, Sun, Sunrise, Sunset, Truck, UserRound, Wrench, X, type LucideIcon } from "lucide-react";
import { apiFetch, ApiRequestError } from "@/lib/api-client";
import { formatDate, formatPaise, TIMEZONE } from "@/lib/format";
import { cn } from "@/lib/cn";
import { OTHER_MODEL_NAME } from "@/lib/device-name";
import { formatNational, isCompleteNational, isValidPincode, nationalDigits, normalizeIndianMobile } from "@/lib/phone";
import { HANDOVER_METHODS, METHODS_NEEDING_ADDRESS, type HandoverMethodKey } from "@/lib/schemas/repair";
import { useI18n } from "@/i18n/client";
import { localized } from "@/i18n/translate";
import { Button, ButtonLink } from "@/components/ui/button";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/field";
import { Alert, Card, Skeleton } from "@/components/ui/surface";
import { SignInPanel } from "@/components/auth/sign-in-panel";
import { PhoneInput } from "@/components/ui/phone-input";
import { deviceCoverSrc, DEVICE_TILE_ITEM, DEVICE_TILE_LIST } from "@/components/repair/blocks";
import { RepairDeviceSearch } from "@/components/repair/device-search";
import { OtherCard, priceRange, ServiceCard } from "@/components/repair/service-picker";
import type { Estimate } from "@/lib/repair-estimates";
import { DeviceArt } from "@/components/repair/visuals";

type Category = { id: string; slug: string; nameEn: string; nameHi: string | null };
type Named = { id: string; name: string };
type ModelOption = Named & { releaseYear: number | null; popular: boolean };
type Issue = { id: string; slug: string; nameEn: string; nameHi: string | null; descriptionEn: string | null; descriptionHi: string | null; estimate?: Estimate | null };
type Slot = { id: string; date: string; startTime: string; endTime: string; remaining: number };
type Fee = { feePaise: number; waivedIfApproved: boolean } | null;

type Draft = {
  step: number;
  categoryId?: string;
  brandId?: string;
  modelId?: string;
  modelName?: string;
  issueTypeIds: string[];
  /** "Other problem": not in the list, so the description is required. */
  otherProblem?: boolean;
  description: string;
  handoverMethod?: HandoverMethodKey;
  contactName: string;
  contactPhone: string;
  address: { addressLine1: string; addressLine2: string; landmark: string; pincode: string };
  handoverNotes: string;
  slotId?: string;
  acceptPolicy: boolean;
  idempotencyKey: string;
};

const STEPS = ["device", "handover", "slot", "review"] as const;
const STEP = (s: (typeof STEPS)[number]) => STEPS.indexOf(s);
// v2: the 7-step drafts (v1) have step numbers this form no longer has.
const STORAGE_KEY = "tn_booking_draft_v2";
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

type Address = Draft["address"];
const EMPTY_ADDRESS: Address = { addressLine1: "", addressLine2: "", landmark: "", pincode: "" };

const newDraft = (defaults: { contactName: string; contactPhone: string; address?: Address | null }): Draft => ({
  step: 0,
  issueTypeIds: [],
  description: "",
  contactName: defaults.contactName,
  contactPhone: defaults.contactPhone,
  address: defaults.address ?? EMPTY_ADDRESS,
  handoverNotes: "",
  acceptPolicy: false,
  idempotencyKey: crypto.randomUUID(),
});

/** Fetch `path` (null = idle). State is keyed by path so a new path reads as loading without a synchronous reset. */
function useFetch<T>(path: string | null, locale: string) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  useEffect(() => {
    if (!path) return;
    let live = true;
    apiFetch<T>(path, { locale })
      .then((data) => live && setState({ path, data, error: null }))
      .catch((e: unknown) => live && setState({ path, data: null, error: e instanceof Error ? e.message : "error" }));
    return () => {
      live = false;
    };
  }, [path, locale]);
  if (!path) return { data: null, loading: false, error: null };
  return state.path === path ? { data: state.data, loading: false, error: state.error } : { data: null, loading: true, error: null };
}

export type BookingPrefill = Pick<Draft, "categoryId" | "brandId" | "modelId" | "modelName" | "issueTypeIds" | "otherProblem" | "description">;

export function BookingWizard({
  initialSignedIn,
  defaults,
  prefill,
  covers,
}: {
  initialSignedIn: boolean;
  /** Device type picture (media id) by category slug. */
  covers: Record<string, string | null>;
  /** Account and last-booking details, so returning customers don't retype them. */
  defaults: { contactName: string; contactPhone: string; address: Address | null; hasEmail: boolean };
  /** Device and services chosen on a repair model page — starts a fresh draft with the model filled in. */
  prefill?: BookingPrefill | null;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => newDraft(defaults));
  const [hydrated, setHydrated] = useState(false);
  const [signedIn, setSignedIn] = useState(initialSignedIn);
  // Decided once: fields that flip to the summary card mid-typing would be confusing.
  const [editingContact, setEditingContact] = useState(() => !(defaults.contactName.trim().length >= 2 && isCompleteNational(nationalDigits(defaults.contactPhone))));
  const [photos, setPhotos] = useState<{ file: File; url: string; uploadedId?: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<null | "uploading" | "submitting">(null);
  const [done, setDone] = useState<string | null>(null);
  const [slotsReload, setSlotsReload] = useState(0);
  const [pincodeState, setPincodeState] = useState<{ pincode: string; serviceable: boolean; locality?: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Restore an in-progress draft (survives refresh and the sign-in step; PRD §5.1 "preserve form state").
  // sessionStorage only exists in the browser, so this must run after hydration rather than in the initial state.
  useEffect(() => {
    if (prefill) {
      // Device and problem already chosen on the model page: don't ask again, start at the handover.
      const described = prefill.description.trim().length >= 3;
      const done = (prefill.issueTypeIds.length > 0 || (prefill.otherProblem && described)) && (prefill.modelName !== OTHER_MODEL_NAME || described);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time start from the model page selection
      setDraft({ ...newDraft(defaults), ...prefill, step: STEP(done ? "handover" : "device") });
      setHydrated(true);
      // Drop the query so a reload resumes the saved draft instead of starting over.
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Draft;
        setDraft({
          ...parsed,
          contactName: parsed.contactName || defaults.contactName,
          contactPhone: parsed.contactPhone || defaults.contactPhone,
          address: parsed.address?.addressLine1 ? parsed.address : (defaults.address ?? parsed.address ?? EMPTY_ADDRESS),
        });
      }
    } catch {
      /* storage unavailable — start fresh */
    }
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated || done) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      /* ignore */
    }
  }, [draft, hydrated, done]);

  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), [photos]);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const goTo = (step: number) => {
    setErrors({});
    setFormError(null);
    update({ step });
    track("repair_booking_step", { step: STEPS[step] });
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const categories = useFetch<Category[]>("/api/v1/devices/categories", locale);
  const brands = useFetch<Named[]>(draft.categoryId ? `/api/v1/devices/brands?categoryId=${draft.categoryId}` : null, locale);
  const models = useFetch<ModelOption[]>(draft.brandId ? `/api/v1/devices/models?brandId=${draft.brandId}` : null, locale);
  const issues = useFetch<Issue[]>(draft.categoryId ? `/api/v1/repair/issues?categoryId=${draft.categoryId}${draft.modelId ? `&modelId=${draft.modelId}` : ""}` : null, locale);
  const slots = useFetch<Slot[]>(draft.step >= STEP("slot") ? `/api/v1/appointment-slots?r=${slotsReload}` : null, locale);
  const fee = useFetch<Fee>(
    draft.step === STEP("review") && draft.modelId && draft.issueTypeIds.length ? `/api/v1/repair/diagnosis-fee?modelId=${draft.modelId}&issueTypeIds=${draft.issueTypeIds.join(",")}` : null,
    locale,
  );

  const needsAddress = !!draft.handoverMethod && METHODS_NEEDING_ADDRESS.includes(draft.handoverMethod);
  // "Other model" catalogue entries (see prisma/seed.ts addOtherOptions): the customer types the real device.
  const isOtherModel = draft.modelName === OTHER_MODEL_NAME;
  const step = STEPS[draft.step];
  const contactKnown = draft.contactName.trim().length >= 2 && isCompleteNational(nationalDigits(draft.contactPhone));

  /** A model is chosen: the device pickers fold away and the problem list shows. */
  function pickModel(patch: Partial<Draft>) {
    update(patch);
    setErrors({});
    track("repair_booking_device", { model: patch.modelName });
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  /** Nothing else to fill in (walk-in with a known contact): go straight on to the time. */
  function pickHandover(m: HandoverMethodKey) {
    update({ handoverMethod: m });
    if (!METHODS_NEEDING_ADDRESS.includes(m) && !editingContact && contactKnown) goTo(STEP("slot"));
  }

  async function checkPincode(pincode: string) {
    if (!isValidPincode(pincode)) {
      setErrors((e) => ({ ...e, pincode: t("validation.pincode") }));
      return null;
    }
    try {
      const res = await apiFetch<{ serviceable: boolean; locality?: string }>(`/api/v1/serviceability?pincode=${pincode}`, { locale });
      setPincodeState({ pincode, ...res });
      return res.serviceable;
    } catch (e) {
      setFormError(e instanceof Error ? e.message : t("errors.generic"));
      return null;
    }
  }

  async function validateAndNext() {
    const errs: Record<string, string> = {};
    if (step === "device") {
      if (!draft.modelId) errs.modelId = t("validation.required");
      else if (draft.issueTypeIds.length === 0 && !draft.otherProblem) errs.issueTypeIds = t("validation.issues");
      if (draft.modelId && (isOtherModel || draft.otherProblem) && draft.description.trim().length < 3)
        errs.description = isOtherModel ? t("booking.otherModelRequired") : t("booking.otherProblemRequired");
    }
    if (step === "handover" && !draft.handoverMethod) errs.handoverMethod = t("validation.required");
    if (step === "handover" && draft.handoverMethod) {
      if (draft.contactName.trim().length < 2) errs.contactName = t("validation.name");
      if (!normalizeIndianMobile(draft.contactPhone)) errs.contactPhone = t("validation.phone");
      if (needsAddress) {
        if (draft.address.addressLine1.trim().length < 5) errs.addressLine1 = t("validation.address");
        if (!isValidPincode(draft.address.pincode)) errs.pincode = t("validation.pincode");
      }
    }
    if (step === "slot" && !draft.slotId) errs.slotId = t("validation.slot");
    setErrors(errs);
    if (Object.keys(errs).length) return;

    if (step === "handover" && needsAddress) {
      const ok = pincodeState?.pincode === draft.address.pincode ? pincodeState.serviceable : await checkPincode(draft.address.pincode);
      if (!ok) return;
    }
    goTo(draft.step + 1);
  }

  async function submit() {
    if (!draft.acceptPolicy) return setErrors({ acceptPolicy: t("validation.acceptPolicy") });
    setFormError(null);
    try {
      setSubmitting("uploading");
      const uploaded = [...photos];
      for (let i = 0; i < uploaded.length; i++) {
        if (uploaded[i].uploadedId) continue;
        const form = new FormData();
        form.append("file", uploaded[i].file);
        const res = await apiFetch<{ id: string }>("/api/v1/uploads/booking-photos", { method: "POST", body: form, locale });
        uploaded[i] = { ...uploaded[i], uploadedId: res.id };
        setPhotos([...uploaded]);
      }

      setSubmitting("submitting");
      const res = await apiFetch<{ reference: string }>("/api/v1/repair/bookings", {
        method: "POST",
        locale,
        headers: { "Content-Type": "application/json", "Idempotency-Key": draft.idempotencyKey },
        body: JSON.stringify({
          modelId: draft.modelId,
          issueTypeIds: draft.issueTypeIds,
          description: draft.description,
          attachmentIds: uploaded.map((p) => p.uploadedId),
          handoverMethod: draft.handoverMethod,
          address: needsAddress ? draft.address : undefined,
          slotId: draft.slotId,
          contactName: draft.contactName,
          contactPhone: draft.contactPhone,
          handoverNotes: draft.handoverNotes,
          acceptPolicy: true,
        }),
      });
      sessionStorage.removeItem(STORAGE_KEY);
      track("repair_booking_submitted", { handover_method: draft.handoverMethod ?? undefined });
      track("generate_lead", { lead_source: "repair_booking" }); // GA4's standard lead event
      setDone(res.reference);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiRequestError) {
        if (e.error.code === "UNAUTHENTICATED") setSignedIn(false);
        if (e.error.code === "SLOT_FULL" || e.error.fields?.slotId) {
          update({ slotId: undefined });
          setSlotsReload((n) => n + 1);
          goTo(STEP("slot"));
        }
        if (e.error.code === "UNSERVICEABLE") goTo(STEP("handover"));
        // After goTo, which clears messages.
        setFormError(e.error.message);
        if (e.error.fields) setErrors(e.error.fields);
      } else setFormError(t("errors.generic"));
    } finally {
      setSubmitting(null);
    }
  }

  if (done) {
    return (
      <Card className="mt-6 p-6 text-center" role="status">
        <p className="text-sm font-medium text-success">{t("booking.pending")}</p>
        <h2 className="mt-2 text-xl font-semibold">{t("booking.successTitle")}</h2>
        <p className="mt-2 text-muted">{t("booking.successBody", { reference: done })}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <ButtonLink href={`/${locale}/account/bookings/${done}`}>{t("booking.viewBooking")}</ButtonLink>
          <Button variant="secondary" onClick={() => { setDone(null); setPhotos([]); setDraft(newDraft(defaults)); }}>
            {t("booking.bookAnother")}
          </Button>
        </div>
      </Card>
    );
  }

  if (!hydrated) return <Skeleton className="mt-6 h-64" />;

  const selectedCategory = categories.data?.find((c) => c.id === draft.categoryId);
  const selectedIssues = issues.data?.filter((i) => draft.issueTypeIds.includes(i.id)) ?? [];
  const selectedSlot = slots.data?.find((s) => s.id === draft.slotId);

  return (
    <div className="mt-6">
      {/* Progress */}
      <div className="mb-4">
        <p className="text-sm text-muted">{t("booking.stepOf", { current: draft.step + 1, total: STEPS.length })}</p>
        <div className="mt-2 flex gap-1" aria-hidden>
          {STEPS.map((s, i) => (
            <span key={s} className={cn("h-1.5 flex-1 rounded-full", i <= draft.step ? "bg-primary" : "bg-border")} />
          ))}
        </div>
      </div>

      <Card className="p-4 sm:p-5">
        <h2 ref={headingRef} tabIndex={-1} className="mb-4 text-lg font-semibold outline-none">
          {t(`booking.steps.${step}`)}
        </h2>

        {formError && (
          <Alert tone="danger" className="mb-4">
            {formError}
          </Alert>
        )}

        {step === "device" && !draft.modelId && (
          <div className="space-y-5">
            <RepairDeviceSearch
              onPick={(d) =>
                pickModel({ categoryId: d.category.id, brandId: d.brand.id, modelId: d.id, modelName: d.name, ...(d.category.id === draft.categoryId ? {} : { issueTypeIds: [] }) })
              }
            />
            <p className="text-center text-xs text-muted">{t("booking.orChoose")}</p>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t("booking.category")}</legend>
              {categories.loading ? (
                <Skeleton className="h-12" />
              ) : (
                <div className={DEVICE_TILE_LIST}>
                  {categories.data?.map((c) => (
                    <DeviceTypeChoice
                      key={c.id}
                      checked={draft.categoryId === c.id}
                      onChange={() => update({ categoryId: c.id, brandId: undefined, modelId: undefined, modelName: undefined, issueTypeIds: [] })}
                      title={localized(locale, c.nameEn, c.nameHi)}
                      src={deviceCoverSrc(c.slug, covers[c.slug])}
                      slug={c.slug}
                    />
                  ))}
                </div>
              )}
            </fieldset>
            {draft.categoryId && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">{t("booking.brand")}</legend>
                {brands.loading ? (
                  <Skeleton className="h-12" />
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {brands.data?.map((b) => (
                      <ChoiceCard key={b.id} name="brand" checked={draft.brandId === b.id} onChange={() => update({ brandId: b.id, modelId: undefined, modelName: undefined })} title={b.name} compact />
                    ))}
                  </div>
                )}
              </fieldset>
            )}
            {draft.brandId && <ModelPicker models={models.data} loading={models.loading} value={draft.modelId} error={errors.modelId} onSelect={(m) => pickModel({ modelId: m.id, modelName: m.name })} />}
          </div>
        )}

        {step === "device" && draft.modelId && (
          // Device chosen: show it with a way back, then what's wrong with it.
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted p-3">
              <div className="flex min-w-0 items-center gap-3">
                {selectedCategory && <DeviceThumb src={deviceCoverSrc(selectedCategory.slug, covers[selectedCategory.slug])} slug={selectedCategory.slug} />}
                <div className="min-w-0">
                  <p className="truncate font-semibold">{draft.modelName}</p>
                  {selectedCategory && <p className="text-xs text-muted">{localized(locale, selectedCategory.nameEn, selectedCategory.nameHi)}</p>}
                </div>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => update({ modelId: undefined, modelName: undefined })}>
                {t("devicePicker.change")}
              </Button>
            </div>
          <fieldset aria-describedby={errors.issueTypeIds ? "issues-error" : undefined}>
            <legend className="mb-1 text-sm font-medium">{t("booking.issuesTitle", { model: draft.modelName ?? "" })}</legend>
            <p className="mb-3 text-sm text-muted">{t("booking.issuesHint")}</p>
            {issues.loading ? (
              <Skeleton className="h-40" />
            ) : (
              <ul className="grid grid-cols-3 gap-x-2 gap-y-3 sm:gap-3">
                {issues.data?.map((i) => {
                  const on = draft.issueTypeIds.includes(i.id);
                  return (
                    <li key={i.id}>
                      <ServiceCard
                        service={{ slug: i.slug, name: localized(locale, i.nameEn, i.nameHi), description: i.descriptionEn ? localized(locale, i.descriptionEn, i.descriptionHi) : null }}
                        price={i.estimate ? priceRange(i.estimate, locale) : null}
                        active={on}
                        onToggle={() => update({ issueTypeIds: on ? draft.issueTypeIds.filter((x) => x !== i.id) : [...draft.issueTypeIds, i.id] })}
                      />
                    </li>
                  );
                })}
                <li>
                  <OtherCard active={!!draft.otherProblem} onToggle={() => update({ otherProblem: !draft.otherProblem })} />
                </li>
              </ul>
            )}
            {errors.issueTypeIds && (
              <p id="issues-error" role="alert" className="mt-2 text-sm text-danger">
                {errors.issueTypeIds}
              </p>
            )}
          </fieldset>

          <section className="flex gap-3 rounded-2xl border border-border p-3 sm:p-4">
            <span aria-hidden className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-surface-muted sm:flex">
              <MessageSquareText className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <Field
                label={isOtherModel ? t("booking.otherModelLabel") : t("booking.descriptionLabel")}
                hint={isOtherModel ? t("booking.otherModelHint") : draft.otherProblem ? t("repairFlow.otherBody") : t("booking.descriptionHint")}
                error={errors.description}
                required={isOtherModel || !!draft.otherProblem}
              >
                {(p) => <Textarea {...p} value={draft.description} maxLength={2000} onChange={(e) => update({ description: e.target.value })} />}
              </Field>
            </div>
          </section>

          <section className="rounded-2xl border border-border p-3 sm:p-4">
            <div className="flex items-start gap-3">
              <span aria-hidden className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-surface-muted sm:flex">
                <Camera className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {t("booking.photosLabel")} <span className="font-normal text-muted">({t("common.optional")})</span>
                </p>
                <p className="hidden text-xs text-muted sm:block">{t("booking.photosHint")}</p>
              </div>
              <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums", photos.length >= MAX_PHOTOS ? "bg-foreground text-white" : "bg-surface-muted")}>
                {t("booking.photosCounter", { count: photos.length, max: MAX_PHOTOS })}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
              {photos.map((p, i) => (
                <div key={p.url} className="relative aspect-square overflow-hidden rounded-xl border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={t("booking.photoAlt", { index: i + 1 })} className="size-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotos(photos.filter((x) => x !== p))}
                    className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-foreground/80 text-white hover:bg-foreground"
                    aria-label={`${t("common.remove")} ${i + 1}`}
                  >
                    <X aria-hidden className="size-3.5" />
                  </button>
                </div>
              ))}
              {photos.length < MAX_PHOTOS && (
                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border text-center text-xs font-semibold text-muted transition hover:border-foreground/50 hover:bg-surface-muted hover:text-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--focus)]">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      const fits = files.filter((f) => f.size <= MAX_PHOTO_BYTES);
                      const room = MAX_PHOTOS - photos.length;
                      // Said next to the photos, so a dropped file is never a silent surprise.
                      const problem = fits.length < files.length ? t("errors.upload.tooLarge") : fits.length > room ? t("booking.photosLimit", { max: MAX_PHOTOS }) : "";
                      setErrors((er) => ({ ...er, photos: problem }));
                      setPhotos([...photos, ...fits.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
                      e.target.value = "";
                    }}
                  />
                  <ImagePlus aria-hidden className="size-6" />
                  {t("booking.addPhotos")}
                </label>
              )}
            </div>
            {errors.photos && (
              <p role="alert" className="mt-2 text-sm text-danger">
                {errors.photos}
              </p>
            )}
            {photos.length >= MAX_PHOTOS && !errors.photos && <p className="mt-2 text-xs text-muted">{t("booking.photosLimit", { max: MAX_PHOTOS })}</p>}
          </section>
          </div>
        )}

        {step === "handover" && (
          <div className="space-y-6">
          {/* What was chosen in step 1 (or on the model page), with a way back. */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted p-3">
            <div className="flex min-w-0 items-center gap-3">
              {selectedCategory && <DeviceThumb src={deviceCoverSrc(selectedCategory.slug, covers[selectedCategory.slug])} slug={selectedCategory.slug} />}
              <div className="min-w-0">
                <p className="truncate font-semibold">{draft.modelName}</p>
                <p className="truncate text-xs text-muted">
                  {[...selectedIssues.map((i) => localized(locale, i.nameEn, i.nameHi)), ...(draft.otherProblem ? [t("booking.otherProblem")] : [])].join(", ")}
                </p>
              </div>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => goTo(STEP("device"))}>
              {t("common.edit")}
            </Button>
          </div>
          <fieldset>
            <legend className="mb-3 text-sm font-medium">{t("booking.handoverTitle")}</legend>
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {HANDOVER_METHODS.map((m) => (
                <MethodCard
                  key={m}
                  Icon={METHOD_ICONS[m]}
                  checked={draft.handoverMethod === m}
                  onChange={() => pickHandover(m)}
                  title={t(`handover.${m}.title`)}
                  description={t(`handover.${m}.body`)}
                />
              ))}
            </div>
            {errors.handoverMethod && <p role="alert" className="mt-2 text-sm text-danger">{errors.handoverMethod}</p>}
          </fieldset>
            {draft.handoverMethod && (
          <div className="space-y-5">
            {!editingContact && !errors.contactName && !errors.contactPhone && contactKnown ? (
              // Known from the account or the last booking: confirm instead of retyping.
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted p-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold tracking-wide text-muted uppercase">{t("booking.contact")}</p>
                  <p className="truncate font-semibold">{draft.contactName}</p>
                  <p className="text-sm text-muted">+91 {formatNational(nationalDigits(draft.contactPhone))}</p>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={() => setEditingContact(true)}>
                  {t("common.edit")}
                </Button>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("booking.contactName")} error={errors.contactName} required>
                  {(p) => <Input {...p} autoComplete="name" value={draft.contactName} onChange={(e) => update({ contactName: e.target.value })} />}
                </Field>
                <Field label={t("booking.contactPhone")} error={errors.contactPhone} required>
                  {(p) => <PhoneInput {...p} value={draft.contactPhone} onChange={(d) => update({ contactPhone: d })} />}
                </Field>
              </div>
            )}
            {needsAddress && (
              <div className="space-y-4">
                <p className="text-sm font-medium">{t("booking.addressTitle")}</p>
                <Field label={t("booking.addressLine1")} error={errors.addressLine1 ?? errors["address.addressLine1"]} required>
                  {(p) => <Input {...p} autoComplete="address-line1" value={draft.address.addressLine1} onChange={(e) => update({ address: { ...draft.address, addressLine1: e.target.value } })} />}
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("booking.addressLine2")}>
                    {(p) => <Input {...p} autoComplete="address-line2" value={draft.address.addressLine2} onChange={(e) => update({ address: { ...draft.address, addressLine2: e.target.value } })} />}
                  </Field>
                  <Field label={t("booking.landmark")}>
                    {(p) => <Input {...p} value={draft.address.landmark} onChange={(e) => update({ address: { ...draft.address, landmark: e.target.value } })} />}
                  </Field>
                </div>
                <Field label={t("booking.pincode")} error={errors.pincode ?? errors["address.pincode"]} required>
                  {(p) => (
                    <div className="flex gap-2">
                      <Input
                        {...p}
                        inputMode="numeric"
                        autoComplete="postal-code"
                        maxLength={6}
                        value={draft.address.pincode}
                        onChange={(e) => {
                          update({ address: { ...draft.address, pincode: e.target.value.replace(/\D/g, "") } });
                          setPincodeState(null);
                        }}
                        className="max-w-40"
                      />
                      <Button type="button" variant="secondary" onClick={() => void checkPincode(draft.address.pincode)}>
                        {t("booking.checkPincode")}
                      </Button>
                    </div>
                  )}
                </Field>
                {pincodeState?.pincode === draft.address.pincode &&
                  (pincodeState.serviceable ? (
                    <Alert tone="success">{t("booking.serviceable", { locality: pincodeState.locality ?? "" })}</Alert>
                  ) : (
                    <Alert tone="warning" title={t("booking.unserviceableTitle")}>
                      <p>{t("booking.unserviceableBody")}</p>
                      <div className="mt-2 flex flex-wrap gap-3">
                        <button type="button" className="font-medium underline" onClick={() => { update({ handoverMethod: "WALK_IN" }); setPincodeState(null); }}>
                          {t("handover.WALK_IN.title")}
                        </button>
                        <Link href={`/${locale}/help`} className="font-medium underline">
                          {t("nav.help")}
                        </Link>
                      </div>
                    </Alert>
                  ))}
                <Field label={t("booking.handoverNotes")}>
                  {(p) => <Textarea {...p} className="min-h-16" maxLength={500} value={draft.handoverNotes} onChange={(e) => update({ handoverNotes: e.target.value })} />}
                </Field>
              </div>
            )}
          </div>
            )}
          </div>
        )}

        {step === "slot" && (
          <fieldset className="min-w-0">
            <legend className="mb-1 text-sm font-medium">{t("booking.slotTitle")}</legend>
            <p className="mb-3 text-sm text-muted">{t("booking.slotHint")}</p>
            {slots.loading ? (
              <Skeleton className="h-40" />
            ) : !slots.data?.length ? (
              <Alert tone="warning">{t("booking.noSlots")}</Alert>
            ) : (
              <SlotPicker
                slots={slots.data}
                value={draft.slotId}
                onChange={(slotId) => {
                  update({ slotId });
                  goTo(STEP("review"));
                }}
              />
            )}
            {errors.slotId && <p role="alert" className="mt-2 text-sm text-danger">{errors.slotId}</p>}
          </fieldset>
        )}

        {step === "review" && (
          <div className="space-y-5">
            {/* Device and problems */}
            <div className="rounded-2xl border border-border p-3 sm:p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {selectedCategory && <DeviceThumb src={deviceCoverSrc(selectedCategory.slug, covers[selectedCategory.slug])} slug={selectedCategory.slug} />}
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{draft.modelName}</p>
                    {selectedCategory && <p className="text-xs text-muted">{localized(locale, selectedCategory.nameEn, selectedCategory.nameHi)}</p>}
                  </div>
                </div>
                <EditLink onClick={() => goTo(STEP("device"))} />
              </div>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {[...selectedIssues.map((i) => localized(locale, i.nameEn, i.nameHi)), ...(draft.otherProblem ? [t("booking.otherProblem")] : [])].map((name) => (
                  <li key={name} className="rounded-full bg-surface-muted px-3 py-1 text-xs font-medium">
                    {name}
                  </li>
                ))}
              </ul>
              {draft.description.trim() && <p className="mt-3 line-clamp-2 text-sm text-muted">“{draft.description.trim()}”</p>}
              {photos.length > 0 && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
                  <Camera aria-hidden className="size-3.5" /> {t("booking.photosCount", { count: photos.length })}
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {draft.handoverMethod && (
                <InfoTile Icon={METHOD_ICONS[draft.handoverMethod]} label={t("booking.handover")} onEdit={() => goTo(STEP("handover"))}>
                  {t(`handover.${draft.handoverMethod}.title`)}
                </InfoTile>
              )}
              <InfoTile Icon={CalendarClock} label={t("booking.appointment")} onEdit={() => goTo(STEP("slot"))}>
                {selectedSlot ? `${formatDate(selectedSlot.date, locale)}, ${selectedSlot.startTime}–${selectedSlot.endTime}` : "-"}
              </InfoTile>
              {needsAddress && (
                <InfoTile Icon={MapPin} label={t("booking.address")} onEdit={() => goTo(STEP("handover"))}>
                  {[draft.address.addressLine1, draft.address.addressLine2, draft.address.landmark, `Jaipur ${draft.address.pincode}`].filter(Boolean).join(", ")}
                </InfoTile>
              )}
              <InfoTile Icon={UserRound} label={t("booking.contact")} onEdit={() => goTo(STEP("handover"))}>
                {draft.contactName} · +91 {formatNational(nationalDigits(draft.contactPhone))}
              </InfoTile>
            </div>

            {/* Diagnosis fee */}
            <div className="flex items-center gap-3 rounded-2xl bg-foreground p-3.5 text-white sm:gap-4 sm:p-5">
              <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/10">
                <Receipt className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t("booking.diagnosisFee")}</p>
                {fee.data && <p className="text-xs text-white/75 sm:text-sm">{fee.data.waivedIfApproved ? t("booking.feeWaived") : t("booking.feeNotWaived")}</p>}
              </div>
              {fee.loading ? <Skeleton className="h-7 w-16" /> : <p className="text-2xl font-bold tabular-nums">{fee.data ? formatPaise(fee.data.feePaise, locale) : "-"}</p>}
            </div>

            {/* What happens next */}
            <div>
              <p className="mb-2 text-sm font-semibold">{t("booking.nextTitle")}</p>
              <ol className="grid gap-2 sm:grid-cols-3">
                {(["nextStep1", "nextStep2", "nextStep3"] as const).map((k, n) => (
                  <li key={k} className="flex items-start gap-2.5 rounded-xl bg-surface-muted p-2.5 text-sm sm:p-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-bold text-white">{n + 1}</span>
                    {t(`booking.${k}`)}
                  </li>
                ))}
              </ol>
            </div>

            <div className={cn("rounded-2xl border p-4", errors.acceptPolicy ? "border-danger" : draft.acceptPolicy ? "border-primary bg-primary-soft" : "border-border")}>
              <Checkbox
                checked={draft.acceptPolicy}
                onChange={(e) => update({ acceptPolicy: e.target.checked })}
                aria-invalid={!!errors.acceptPolicy || undefined}
                label={
                  <>
                    {t("booking.acceptPolicy").split("{policy}")[0]}
                    <Link href={`/${locale}/policies/repair`} target="_blank" className="text-primary underline">
                      {t("booking.policyLink")}
                    </Link>
                    {t("booking.acceptPolicy").split("{policy}")[1]}
                  </>
                }
              />
              {errors.acceptPolicy && <p role="alert" className="mt-2 text-sm text-danger">{errors.acceptPolicy}</p>}
            </div>

            {!signedIn && (
              <div className="rounded-2xl border border-primary/30 bg-primary-soft p-4">
                <p className="mb-4 text-sm">{t("booking.signInNotice")}</p>
                <SignInPanel
                  onSuccess={() => {
                    setSignedIn(true);
                    router.refresh();
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Navigation */}
        {/* Phones: pinned to the bottom of the screen so Continue is always one tap away. */}
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex items-center justify-between gap-3 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:pt-4 sm:pb-0 sm:backdrop-blur-none">
          {draft.step > 0 ? (
            <Button type="button" variant="ghost" onClick={() => goTo(draft.step - 1)} disabled={!!submitting}>
              {t("common.back")}
            </Button>
          ) : (
            <span />
          )}
          {step !== "review" ? (
            <Button type="button" onClick={() => void validateAndNext()}>
              {t("common.next")}
            </Button>
          ) : (
            <Button type="button" onClick={() => void submit()} pending={!!submitting} disabled={!signedIn}>
              {submitting === "uploading" ? t("booking.uploading") : submitting === "submitting" ? t("booking.submitting") : signedIn ? t("booking.submit") : t("booking.signInToSubmit")}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}

function ChoiceCard({
  name,
  type = "radio",
  checked,
  onChange,
  title,
  description,
  compact,
}: {
  name: string;
  type?: "radio" | "checkbox";
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description?: string;
  compact?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border bg-surface transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--focus)]",
        compact ? "px-3 py-2.5" : "p-3.5",
        checked ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-muted",
      )}
    >
      <input type={type} name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
      </span>
    </label>
  );
}

/**
 * Models arrive popular-first, newest-first. Without a search they are grouped (Popular, then by launch year)
 * so a brand with 80+ models stays scannable; a search shows one flat list.
 */
function ModelPicker({
  models,
  loading,
  value,
  error,
  onSelect,
}: {
  models: ModelOption[] | null;
  loading: boolean;
  value?: string;
  error?: string;
  onSelect: (m: Named) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => (models ?? []).filter((m) => m.name.toLowerCase().includes(q)), [models, q]);
  const groups = useMemo(() => {
    if (q) return [{ key: "results", label: null, items: filtered }];
    const out = new Map<string, { key: string; label: string | null; items: ModelOption[] }>();
    const add = (key: string, label: string, m: ModelOption) => (out.get(key) ?? out.set(key, { key, label, items: [] }).get(key)!).items.push(m);
    for (const m of filtered) if (m.popular) add("popular", t("booking.popularModels"), m);
    for (const m of filtered) if (!m.popular) add(m.releaseYear ? String(m.releaseYear) : "older", m.releaseYear ? String(m.releaseYear) : t("booking.olderModels"), m);
    return [...out.values()];
  }, [filtered, q, t]);
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{t("booking.model")}</legend>
      <Input type="search" placeholder={t("booking.searchModel")} aria-label={t("booking.searchModel")} value={query} onChange={(e) => setQuery(e.target.value)} className="mb-2" />
      {loading ? (
        <Skeleton className="h-24" />
      ) : filtered.length === 0 ? (
        <p className="text-sm text-muted">{t("booking.noModels")}</p>
      ) : (
        <div className="max-h-96 space-y-4 overflow-y-auto overscroll-contain pr-1">
          {groups.map((g) => (
            <div key={g.key}>
              {g.label && <p className="sticky top-0 z-10 mb-1.5 bg-surface py-1 text-xs font-semibold tracking-wide text-muted uppercase">{g.label}</p>}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {g.items.map((m) => (
                  <ChoiceCard key={m.id} name="model" checked={value === m.id} onChange={() => onSelect(m)} title={m.name} compact />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

/** Days of the week as chips (Today, Tomorrow, Fri 19…), then that day's slots as tiles. */
function SlotPicker({ slots, value, onChange }: { slots: Slot[]; value?: string; onChange: (id: string) => void }) {
  const { t, locale } = useI18n();
  const byDate = useMemo(() => {
    const map = new Map<string, Slot[]>();
    for (const s of slots) map.set(s.date, [...(map.get(s.date) ?? []), s]);
    return [...map.entries()];
  }, [slots]);
  const open = (list: Slot[]) => list.some((s) => s.remaining > 0);
  const [picked, setPicked] = useState<string | null>(null);
  // The chosen slot's day, else the day picked here, else the first day with room.
  const day = picked ?? slots.find((s) => s.id === value)?.date ?? byDate.find(([, l]) => open(l))?.[0] ?? byDate[0]?.[0];
  const list = byDate.find(([d]) => d === day)?.[1] ?? [];

  // Read the clock once per mount (YYYY-MM-DD in shop time), not on every render.
  const [[today, tomorrow]] = useState(() => {
    const ymd = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(ms);
    return [ymd(Date.now()), ymd(Date.now() + 864e5)];
  });
  const part = (date: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { ...opts, timeZone: TIMEZONE }).format(new Date(date));

  return (
    <div className="space-y-4">
      <div role="group" aria-label={t("booking.pickDay")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {byDate.map(([date, l]) => {
          const active = date === day;
          const full = !open(l);
          return (
            <button
              key={date}
              type="button"
              disabled={full}
              aria-pressed={active}
              onClick={() => setPicked(date)}
              className={cn(
                "flex w-20 shrink-0 flex-col items-center rounded-2xl border px-2 py-2.5 transition",
                active ? "border-foreground bg-foreground text-white shadow-md" : "border-border bg-surface hover:border-foreground/40",
                full && "cursor-not-allowed opacity-40",
              )}
            >
              <span className={cn("text-[0.7rem] font-semibold uppercase", active ? "text-white/80" : "text-muted")}>
                {date === today ? t("booking.today") : date === tomorrow ? t("booking.tomorrow") : part(date, { weekday: "short" })}
              </span>
              <span className="text-xl leading-tight font-bold tabular-nums">{part(date, { day: "numeric" })}</span>
              <span className={cn("text-xs", active ? "text-white/80" : "text-muted")}>{part(date, { month: "short" })}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {list.map((s) => {
          const full = s.remaining <= 0;
          const checked = value === s.id;
          const hour = Number(s.startTime.slice(0, 2));
          const [Icon, period] = hour < 12 ? [Sunrise, "morning"] : hour < 16 ? [Sun, "afternoon"] : [Sunset, "evening"];
          return (
            <label
              key={s.id}
              className={cn(
                "relative flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border p-2.5 text-center transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--focus)] sm:flex-row sm:gap-3 sm:p-3.5 sm:text-left",
                full ? "cursor-not-allowed opacity-50" : !checked && "hover:-translate-y-0.5 hover:border-foreground/40 hover:shadow-lg",
                checked ? "border-primary bg-primary-soft shadow-md" : "border-border bg-surface",
              )}
            >
              <input type="radio" name="slot" className="sr-only" disabled={full} checked={checked} onChange={() => onChange(s.id)} />
              <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-11", checked ? "bg-primary text-white" : "bg-surface-muted")}>
                <Icon aria-hidden className="size-5" strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-medium text-muted">{t(`booking.${period}`)}</span>
                <span className="block text-[0.8rem] font-semibold tabular-nums sm:text-base">
                  {s.startTime}–{s.endTime}
                </span>
                <span className={cn("block text-xs", full ? "text-muted" : s.remaining <= 2 ? "font-semibold text-warning" : "text-success")}>
                  {full ? t("booking.slotFull") : s.remaining <= 2 ? t("booking.slotsFew", { count: s.remaining }) : t("booking.slotsLeft", { count: s.remaining })}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function DeviceThumb({ src, slug }: { src?: string; slug: string }) {
  return (
    <span className="flex size-12 shrink-0 items-center justify-center">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- media route redirects to signed storage URLs
        <img src={src} alt="" className="size-full object-contain" />
      ) : (
        <DeviceArt category={slug} className="size-10 text-foreground" />
      )}
    </span>
  );
}

/** A device type with its picture, as a radio (same look as the Repairs page tiles). */
function DeviceTypeChoice({ checked, onChange, title, src, slug }: { checked: boolean; onChange: () => void; title: string; src?: string; slug: string }) {
  return (
    <label
      className={cn(
        DEVICE_TILE_ITEM,
        "relative flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border px-2 pt-3 pb-2.5 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--focus)]",
        checked ? "border-primary bg-primary-soft" : "border-border bg-surface hover:border-primary",
      )}
    >
      <input type="radio" name="category" checked={checked} onChange={onChange} className="absolute top-2 left-2 size-4 accent-[var(--primary)]" />
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- media route redirects to signed storage URLs
        <img src={src} alt="" className="h-14 w-full object-contain sm:h-16" />
      ) : (
        <DeviceArt category={slug} className="size-14 text-foreground" />
      )}
      <span className="text-xs leading-tight font-semibold sm:text-sm">{title}</span>
    </label>
  );
}

const METHOD_ICONS: Record<HandoverMethodKey, LucideIcon> = { PICKUP_DROP: Truck, WALK_IN: Store, ONSITE: Wrench, DROP_OFF_DELIVERY: PackageCheck };

/** A handover method as a large card with an icon; the radio stays real for keyboards and screen readers. */
function MethodCard({ Icon, checked, onChange, title, description }: { Icon: LucideIcon; checked: boolean; onChange: () => void; title: string; description: string }) {
  return (
    <label
      className={cn(
        "relative flex cursor-pointer flex-col items-start gap-2 rounded-2xl border p-3 transition duration-200 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--focus)] sm:flex-row sm:gap-3 sm:p-4",
        checked ? "border-primary bg-primary-soft shadow-md" : "border-border bg-surface hover:border-foreground/40 sm:hover:-translate-y-0.5 sm:hover:shadow-lg",
      )}
    >
      <input type="radio" name="handover" checked={checked} onChange={onChange} className="peer sr-only" />
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl transition sm:size-12", checked ? "bg-primary text-white" : "bg-surface-muted text-foreground")}>
        <Icon aria-hidden className="size-5 sm:size-6" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 sm:pr-6">
        <span className="block text-sm font-semibold sm:text-base">{title}</span>
        <span className="mt-0.5 line-clamp-3 block text-[0.7rem] leading-snug text-muted sm:line-clamp-none sm:text-xs sm:leading-relaxed">{description}</span>
      </span>
      <span
        aria-hidden
        className={cn("absolute top-3 right-3 flex size-5 items-center justify-center rounded-full border-2 transition", checked ? "border-primary bg-primary text-white" : "border-border")}
      >
        {checked && <Check className="size-3" strokeWidth={3.5} />}
      </span>
    </label>
  );
}

function EditLink({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onClick} className="shrink-0 text-sm font-semibold text-primary hover:underline">
      {t("common.edit")}
    </button>
  );
}

/** One line of the booking summary, with an icon and a way back to the step it came from. */
function InfoTile({ Icon, label, onEdit, children }: { Icon: LucideIcon; label: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border p-3 sm:p-4">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted sm:size-10">
        <Icon className="size-5" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted">{label}</p>
        <p className="mt-0.5 text-sm font-semibold break-words">{children}</p>
      </div>
      <EditLink onClick={onEdit} />
    </div>
  );
}
