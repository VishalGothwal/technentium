"use client";
import { ArrowRight, BadgeCheck, House } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { ButtonLink } from "@/components/ui/button";

/** Short booking card: one Book now button that jumps to the device picture tiles. */
export function QuickBook({ href, className }: { href?: string; className?: string }) {
  const { t, locale } = useI18n();
  return (
    <div className={cn("rounded-2xl border border-border bg-surface p-5 shadow-[0_20px_50px_-30px_rgba(0,0,0,0.35)] sm:p-6", className)}>
      <p className="text-center font-display text-xl font-bold tracking-tight">{t("site.quickBook.title")}</p>
      <p className="mt-1 text-center text-sm text-muted">{t("site.quickBook.body")}</p>
      <ButtonLink href={href ?? `/${locale}/repairs#devices`} size="lg" block className="mt-5 rounded-xl">
        {t("site.quickBook.cta")}
        <ArrowRight aria-hidden className="size-4" />
      </ButtonLink>
      <ul className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1 border-t border-border pt-4 text-xs text-muted">
        <li className="inline-flex items-center gap-1.5">
          <House aria-hidden className="size-3.5" />
          {t("site.quickBook.pickup")}
        </li>
        <li className="inline-flex items-center gap-1.5">
          <BadgeCheck aria-hidden className="size-3.5" />
          {t("site.quickBook.approve")}
        </li>
      </ul>
    </div>
  );
}
