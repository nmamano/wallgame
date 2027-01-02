import { siteOrigin } from "@/lib/site-origin";

/** Under the button that accepts them. */
export function TermsLine() {
  return (
    <p className="text-center text-sm text-muted-foreground">
      By continuing, you accept our{" "}
      <a
        href={`${siteOrigin()}/terms`}
        target="_blank"
        rel="noreferrer"
        className="underline hover:text-foreground"
      >
        Terms
      </a>
      .
    </p>
  );
}
