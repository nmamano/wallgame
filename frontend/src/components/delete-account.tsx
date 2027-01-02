/** @jsxImportSource react */
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { deleteAccount } from "@/lib/api";
import { forgetAnonymousId } from "@/lib/anonymous-id";
import { useAppHold } from "@/lib/app-update";
import { isPhoneApp } from "@/lib/on-phone";

/** `/profile?deleted=`: what the page says to the person who has left. */
export type DeletedNote = "done" | "wait";

/** The theme's own red is for areas: as text on the dark page it is too dark. */
const RED_TEXT =
  "text-red-700 hover:text-red-700 dark:text-red-400 dark:hover:text-red-400";

/** The button on the profile page, with its one question. */
export function DeleteAccount() {
  const deletion = useMutation({
    mutationFn: deleteAccount,
    // Offline, it fails at once. By default it would wait, and then delete the
    // account by itself when the network is back.
    networkMode: "always",
    onSuccess: async ({ status }) => {
      forgetAnonymousId();
      // Without it, the next page sends a login that is gone and says so.
      if (isPhoneApp())
        await import("@/lib/phone-login")
          .then((login) => login.forgetToken())
          .catch(console.warn);
      // A new page, and not only a new view: this one still holds the name, the
      // settings and the games of the account.
      const note: DeletedNote = status === "deleted" ? "done" : "wait";
      window.location.assign(`/profile?deleted=${note}`);
    },
  });
  // Also after the answer, until the new page is there.
  const isBusy = deletion.isPending || deletion.isSuccess;
  // A restart of the phone app's page would lose the answer.
  useAppHold(isBusy, "work");

  return (
    <Dialog onOpenChange={(open) => open && deletion.reset()}>
      <DialogTrigger asChild>
        <Button variant="ghost" className={`cursor-pointer w-40 ${RED_TEXT}`}>
          Delete account
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!isBusy}
        onEscapeKeyDown={(event) => isBusy && event.preventDefault()}
        onInteractOutside={(event) => isBusy && event.preventDefault()}
      >
        <DialogHeader className="text-left">
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>
            Your account, ratings, settings and puzzle progress are deleted now.
            This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Your past games stay, without your name. If you are in a game, you
          lose it.{" "}
          <Link
            to="/privacy"
            hash="delete-account"
            className="text-primary underline hover:text-primary/80"
          >
            More about this
          </Link>
        </p>
        {deletion.error && (
          <Alert variant="destructive">
            <AlertDescription className={RED_TEXT}>
              {deletion.error.message}
            </AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button
              variant="outline"
              className="cursor-pointer"
              disabled={isBusy}
            >
              Keep my account
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            className="cursor-pointer"
            disabled={isBusy}
            onClick={() => deletion.mutate()}
          >
            {isBusy ? "Deleting..." : "Delete account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The profile page for the person who has left. */
export function AccountDeleted({ note }: { note: DeletedNote }) {
  return (
    <div className="min-h-screen bg-background">
      <main className="container mx-auto px-4 py-12">
        <div className="max-w-xl mx-auto space-y-6">
          <div className="space-y-2" role="status">
            <h1 className="text-4xl font-serif font-bold tracking-tight text-foreground text-balance">
              Your account is deleted
            </h1>
            {note === "wait" && (
              <p className="text-lg text-muted-foreground">
                Your login is deleted a little later. Until then, you cannot
                sign up again with the same email address.
              </p>
            )}
          </div>
          <Button asChild size="lg">
            <Link to="/play">Play without an account</Link>
          </Button>
        </div>
      </main>
    </div>
  );
}
