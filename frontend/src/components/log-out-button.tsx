import { useState } from "react";
import { Button } from "@/components/ui/button";
import { isPhoneApp } from "@/lib/on-phone";
import { siteOrigin } from "@/lib/site-origin";

export function LogOutButton() {
  const [isBusy, setIsBusy] = useState(false);
  const logOutOfApp = () => {
    setIsBusy(true);
    import("@/lib/phone-login")
      .then((login) => login.logOut())
      .catch((error: unknown) => {
        console.warn(error);
        setIsBusy(false);
      });
  };
  const button = (
    <Button
      type={isPhoneApp() ? "button" : "submit"}
      variant="outline"
      className="cursor-pointer w-40"
      disabled={isBusy}
      onClick={isPhoneApp() ? logOutOfApp : undefined}
    >
      Log out
    </Button>
  );
  if (isPhoneApp()) return button;
  return (
    // A form, not fetch: the server answers with a redirect to Kinde, and only a
    // navigation can follow it off-site.
    <form method="post" action={`${siteOrigin()}/api/logout`}>
      {button}
    </form>
  );
}
