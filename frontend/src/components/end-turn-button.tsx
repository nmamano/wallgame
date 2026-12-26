/** @jsxImportSource react */
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Nil's words (4c9914c9). A turn has two actions and ends by itself after both. */
export const ONE_ACTION_USED =
  "1 of 2 actions used. Make one more, or end your turn.";

interface EndTurnButtonProps extends Omit<
  ComponentProps<typeof Button>,
  "children"
> {
  hasActions: boolean;
  /** False when the turn has only one action, or both wait for the connection. */
  oneOfTwoUsed: boolean;
  icon?: ReactNode;
}

/** Ends a turn early. Its place stays free without it, so nothing moves. */
export function EndTurnButton({
  hasActions,
  oneOfTwoUsed,
  icon,
  className,
  ...button
}: EndTurnButtonProps) {
  return (
    <Button
      {...button}
      className={cn(
        className,
        // Not all: the button would also fade in and out.
        "transition-colors",
        !hasActions && "invisible",
      )}
    >
      {icon}
      <span className="truncate">
        {hasActions && !oneOfTwoUsed ? "End turn" : "End turn with 1 action"}
      </span>
    </Button>
  );
}
