"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, Plus } from "lucide-react";
import { track } from "@/components/site/analytics";
import { useI18n } from "@/i18n/client";
import { cn } from "@/lib/cn";
import { addToCartAction } from "@/app/[locale]/protection/actions";

const BTN =
  "inline-flex h-8 min-w-[4.25rem] items-center justify-center gap-1 rounded-lg border border-success px-2.5 text-xs font-extrabold tracking-wide uppercase shadow-sm transition";

/**
 * Quick-commerce ADD on a product tile. Products that fit every device go straight into the cart;
 * the rest open the product page, because the fit check for the customer's model happens there.
 */
export function QuickAdd({ productId, slug, name, universal, className }: { productId: string; slug: string; name: string; universal: boolean; className?: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [added, setAdded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const label = `${t("shop.addToCart")}: ${name}`;

  if (!universal) {
    return (
      <Link href={`/${locale}/protection/${slug}`} aria-label={label} className={cn(BTN, "bg-surface text-success hover:bg-success-soft", className)}>
        {t("repairFlow.add")} <Plus aria-hidden className="size-3.5" strokeWidth={3} />
      </Link>
    );
  }
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={label}
      title={failed ? t("errors.generic") : undefined}
      onClick={() =>
        start(async () => {
          const res = await addToCartAction({ productId, quantity: 1 });
          setFailed(!res.ok);
          if (!res.ok) return;
          track("add_to_cart", { item_id: productId, quantity: 1 });
          setAdded(true);
          router.refresh(); // header cart count
        })
      }
      className={cn(BTN, added ? "bg-success text-white" : failed ? "border-danger bg-surface text-danger" : "bg-surface text-success hover:bg-success-soft", pending && "opacity-60", className)}
    >
      {added ? (
        <>
          <Check aria-hidden className="size-3.5" strokeWidth={3} /> {t("repairFlow.added")}
        </>
      ) : (
        <>
          {t("repairFlow.add")} <Plus aria-hidden className="size-3.5" strokeWidth={3} />
        </>
      )}
    </button>
  );
}
