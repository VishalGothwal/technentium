"use client";
import { useState } from "react";
import { useI18n } from "@/i18n/client";
import { useAuthMethods } from "@/components/auth/auth-methods";
import { Alert } from "@/components/ui/surface";
import { SignInClient } from "../sign-in/sign-in-client";
import { RegisterForm } from "./register-form";

/**
 * Sign-up is the same quick flow as sign-in: Google, or a mobile number whose first verification creates the
 * account. The name / email / password form is kept for customers who want it, one tap away.
 */
export function RegisterChooser() {
  const { t } = useI18n();
  const methods = useAuthMethods();
  const quick = methods.phoneOtp || methods.google;
  const [withEmail, setWithEmail] = useState(!quick);
  if (!methods.signUp) return <Alert tone="warning">{t("auth.signUpOff")}</Alert>;
  // With no quick method on, the email form is the only way in, so never show the "unavailable" panel instead.
  return (withEmail || !quick) && methods.emailPassword ? (
    <div className="space-y-4">
      <RegisterForm />
      {quick && (
        <button type="button" onClick={() => setWithEmail(false)} className="block w-full text-center text-sm font-medium text-muted hover:text-foreground hover:underline">
          {t("auth.usePhone")}
        </button>
      )}
    </div>
  ) : (
    <div className="space-y-4">
      <SignInClient emailOption={false} />
      {methods.emailPassword && (
        <button type="button" onClick={() => setWithEmail(true)} className="block w-full text-center text-sm font-medium text-muted hover:text-foreground hover:underline">
          {t("auth.signUpWithEmail")}
        </button>
      )}
    </div>
  );
}
