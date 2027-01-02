import type { ComponentProps } from "react";
import { authHref, startAuth, type AuthAction } from "@/lib/auth-links";
import { isPhoneApp } from "@/lib/on-phone";

/** A link to the log-in or the sign-up, which brings the player back to this page. */
export function AuthLink({
  action,
  onClick,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { action: AuthAction }) {
  return (
    <a
      {...props}
      href={authHref(action)}
      onClick={(event) => {
        onClick?.(event);
        if (!isPhoneApp()) return;
        event.preventDefault();
        startAuth(action);
      }}
    />
  );
}
