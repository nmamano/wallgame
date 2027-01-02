import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Flag } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { reportName, settingsQueryOptions } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { CONTACT_EMAIL } from "@/lib/external-links";
import {
  isPlayersName,
  useBlockedNames,
  useShownName,
  type NamedSeat,
} from "@/lib/shown-name";
import type { ReportNameRequest } from "../../../shared/contracts/names";

export interface FlaggedName extends NamedSeat {
  where: ReportNameRequest;
}

/** The small flag after another player's name: report the name, or block it. */
export function NameFlag({ seat }: { seat: FlaggedName }) {
  const [isOpen, setIsOpen] = useState(false);
  const shownName = useShownName();
  // Only reads what the page has loaded: a guest has no name to compare.
  const { data: settings } = useQuery({
    ...settingsQueryOptions,
    enabled: false,
  });
  const name = seat.displayName.toLowerCase();
  if (!isPlayersName(seat) || settings?.displayName === name) return null;

  return (
    // Also for the dialog, whose clicks React passes on to the row around it.
    <span className="inline-flex" onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        aria-label={`Report or block ${shownName(seat)}`}
        title="Report or block"
        className="-my-1.5 rounded-sm p-1.5 text-muted-foreground/50 hover:text-foreground focus-visible:text-foreground"
        onClick={() => setIsOpen(true)}
      >
        <Flag aria-hidden className="h-3 w-3" />
      </button>
      {isOpen && <NameDialog seat={seat} onClose={() => setIsOpen(false)} />}
    </span>
  );
}

function NameDialog({
  seat,
  onClose,
}: {
  seat: FlaggedName;
  onClose: () => void;
}) {
  const shownName = useShownName();
  const [blocked, setBlocked] = useBlockedNames();
  const report = useMutation({
    mutationFn: () => reportName(seat.where),
    // Offline, it fails at once and says so. By default it would wait silently.
    networkMode: "always",
  });
  const name = seat.displayName.toLowerCase();
  const isBlocked = blocked.includes(name);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="break-words">
            {isBlocked
              ? shownName(seat)
              : `Report or block ${seat.displayName}`}
          </DialogTitle>
          <DialogDescription>
            For a name that is offensive or pretends to be another person.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Button
            variant="outline"
            className="w-full"
            disabled={report.isPending || report.isSuccess}
            onClick={() => report.mutate()}
          >
            Report this name
          </Button>
          <p
            role="status"
            className={`text-sm ${report.isError ? "text-destructive" : "text-muted-foreground"}`}
          >
            {report.isSuccess
              ? "Thank you. We will look at this name."
              : report.isError
                ? report.error instanceof ApiError
                  ? report.error.message
                  : "Your report was not sent. Please try again."
                : `We look at each report. To tell us more, write to ${CONTACT_EMAIL}.`}
          </p>
        </div>
        <div className="space-y-2">
          <Button
            variant="outline"
            className="w-full"
            onClick={() =>
              setBlocked((names) =>
                isBlocked
                  ? names.filter((other) => other !== name)
                  : [...names, name],
              )
            }
          >
            {isBlocked ? "Unblock this player" : "Block this player"}
          </Button>
          <p className="text-sm text-muted-foreground">
            {isBlocked
              ? "This player is blocked on this device."
              : "On this device you see \u201cBlocked player\u201d in place of this name, and their open games are not in your list. They can still join your games."}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
