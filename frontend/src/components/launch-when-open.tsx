import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { startWhenOpen } from "@/lib/start-when-open";

interface Pause {
  name: string;
  /** Given when the wait was too long. */
  tryAgain: (() => void) | null;
}

/**
 * Starts a puzzle, with a dialog while the server takes no new games. The page
 * renders `pauseDialog` and calls `launch`, which answers null when the player
 * cancels, and throws each other refusal.
 */
export function useLaunchWhenOpen() {
  const [pause, setPause] = useState<Pause | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const launch = useCallback(
    async <T,>(name: string, start: () => Promise<T>): Promise<T | null> => {
      const controller = new AbortController();
      const { signal } = controller;
      running.current = controller;
      try {
        return await startWhenOpen(start, {
          signal,
          onWaiting: () => setPause({ name, tryAgain: null }),
          onStopped: () =>
            new Promise((resolve, reject) => {
              setPause({ name, tryAgain: resolve });
              signal.addEventListener("abort", () =>
                reject(signal.reason as Error),
              );
            }),
        });
      } catch (cause) {
        if (signal.aborted) return null;
        throw cause;
      } finally {
        setPause(null);
      }
    },
    [],
  );

  const cancel = useCallback(() => running.current?.abort(), []);
  const tryAgain = pause?.tryAgain;
  const pauseDialog = (
    <Dialog open={pause !== null} onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="sm:max-w-sm"
        showCloseButton={false}
        // It stands there for minutes; one stray tap must not end the wait.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="leading-snug">
            {tryAgain
              ? "New games are still paused"
              : "New games are paused for a few minutes"}
          </DialogTitle>
          <DialogDescription>
            {tryAgain
              ? "This takes longer than usual. Please try again later."
              : `${pause?.name} starts by itself when games are open again.`}
          </DialogDescription>
        </DialogHeader>
        {!tryAgain && (
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            {tryAgain ? "Close" : "Cancel"}
          </Button>
          {tryAgain && <Button onClick={tryAgain}>Try again</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { launch, cancel, pauseDialog };
}
