import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * The page of a game that the server does not know. It cannot know why, so the
 * words are true for a wrong link too.
 */
export function GameGone() {
  return (
    <div className="container mx-auto max-w-lg px-4 py-12">
      <Card className="p-6">
        <h1 className="font-serif text-xl font-semibold text-foreground">
          We could not find this game
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The link may be wrong, or the game is no longer available.
        </p>
        <Button asChild className="mt-4">
          <Link to="/play">Start a new game</Link>
        </Button>
      </Card>
    </div>
  );
}
