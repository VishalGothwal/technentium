import type { Metadata } from "next";
import { Suspense } from "react";
import { getT } from "@/i18n/server";
import { cn } from "@/lib/cn";
import { localized } from "@/i18n/translate";
import type { Locale } from "@/i18n/config";
import { pageMetadata } from "@/lib/seo";
import { HANDOVER_METHODS } from "@/lib/schemas/repair";
import { categoryCoverImages, listRepairCatalogue } from "@/server/modules/catalog/repair-pages.service";
import { Skeleton } from "@/components/ui/surface";
import { RelatedGuides } from "@/components/content/related-guides";
import { RepairDeviceSearch } from "@/components/repair/device-search";
import { BrandGrid, DEVICE_TILE_ITEM, DEVICE_TILE_LIST, DeviceTypeTile, RepairFaq, SectionTitle, ServiceRail, WhyUs } from "@/components/repair/blocks";
import { RepairJourney } from "@/components/repair/journey";

export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await getT();
  return pageMetadata({ locale, path: "/repairs", title: t("repairs.title"), description: t("repairs.subtitle") });
}

export default async function RepairsPage() {
  const { t, locale } = await getT();
  const points = [t("repairFlow.point1"), t("repairFlow.point2"), t("repairFlow.point3")];
  return (
    <div className="pb-16">
      {/* Hero: short headline and search; the device tiles below share its band so they sit on the first screen */}
      <section className="bg-surface-muted">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 pt-8 md:flex-row md:items-end md:justify-between md:gap-10 md:pt-12">
          <div>
            <p className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">{t("repairFlow.heroEyebrow")}</p>
            <h1 className="mt-2 text-3xl leading-[1.1] font-bold tracking-tight sm:text-5xl">{t("repairFlow.heroTitle")}</h1>
            <p className="mt-3 hidden max-w-xl text-lg leading-relaxed text-muted sm:block">{t("repairFlow.heroBody")}</p>
          </div>
          <RepairDeviceSearch className="w-full shrink-0 md:max-w-md" />
        </div>
      </section>

      <Suspense fallback={<CatalogueSkeleton />}>
        <Catalogue locale={locale} points={points} />
      </Suspense>

      <RepairJourney t={t} />
      <WhyUs t={t} />

      <section className="mx-auto mt-14 max-w-6xl px-4" aria-labelledby="handover-title">
        <SectionTitle id="handover-title">{t("home.handoverTitle")}</SectionTitle>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {HANDOVER_METHODS.map((m) => (
            <li key={m} className="rounded-xl border border-border bg-surface p-4">
              <p className="font-semibold">{t(`handover.${m}.title`)}</p>
              <p className="mt-1 text-sm text-muted">{t(`handover.${m}.body`)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 rounded-xl bg-surface-muted p-4 text-sm">
          <span className="font-semibold">{t("repairs.feeTitle")}: </span>
          <span className="text-muted">{t("repairs.feeBody")}</span>
        </p>
      </section>

      <RepairFaq t={t} className="mx-auto mt-14 max-w-4xl px-4" />
      <Suspense fallback={null}>
        <RelatedGuides topic="repair-guides" className="mx-auto mt-14 max-w-6xl px-4" />
      </Suspense>
    </div>
  );
}

/** Device types, then services and brands for the first (phone) category. */
async function Catalogue({ locale, points }: { locale: Locale; points: string[] }) {
  const { t } = await getT();
  const [categories, covers] = await Promise.all([listRepairCatalogue(), categoryCoverImages()]);
  const lead = categories[0];
  if (!lead) return null;
  const catHref = (slug: string) => `/${locale}/repairs/${slug}`;
  return (
    <>
      <section id="devices" className="scroll-mt-24 border-b border-border bg-surface-muted" aria-labelledby="devices-title">
        <div className="mx-auto max-w-6xl px-4 pt-7 pb-8 md:pt-10 md:pb-12">
          <SectionTitle id="devices-title" className="text-xl sm:text-2xl">
            {t("repairFlow.devicesTitle")}
          </SectionTitle>
          <ul className={cn("mt-4", DEVICE_TILE_LIST)}>
            {categories.map((c) => (
              <li key={c.id} className={DEVICE_TILE_ITEM}>
                <DeviceTypeTile href={catHref(c.slug)} slug={c.slug} name={localized(locale, c.nameEn, c.nameHi)} imageId={covers.get(c.id)} />
              </li>
            ))}
          </ul>
          <ul className="mt-5 flex flex-wrap gap-2 text-xs font-semibold">
            {points.map((p) => (
              <li key={p} className="rounded-full border border-border bg-surface px-3 py-1.5">
                ✓ {p}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto mt-12 max-w-6xl px-4" aria-labelledby="services-title">
        <SectionTitle id="services-title">
          {t("repairFlow.servicesTitle")} <span className="text-base font-normal text-muted">· {localized(locale, lead.nameEn, lead.nameHi)}</span>
        </SectionTitle>
        <div className="mt-5">
          <ServiceRail services={lead.issues.map((i) => ({ id: i.id, slug: i.slug, name: localized(locale, i.nameEn, i.nameHi) }))} href={catHref(lead.slug)} label={t("repairFlow.servicesTitle")} />
        </div>
      </section>

      <section className="mx-auto mt-12 max-w-6xl px-4" aria-labelledby="brands-title">
        <SectionTitle id="brands-title">{t("repairFlow.brandsTitle")}</SectionTitle>
        <div className="mt-5">
          <BrandGrid brands={lead.brands} hrefFor={(b) => `${catHref(lead.slug)}/${b}`} t={t} />
        </div>
      </section>
    </>
  );
}

function CatalogueSkeleton() {
  return (
    <div className="bg-surface-muted">
      <div className="mx-auto grid max-w-6xl grid-cols-3 gap-3 px-4 pt-7 pb-8 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-36 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
