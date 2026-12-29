import { useEffect, useRef, useState } from "react";
import { pawnSrc } from "@/lib/pawn-style";
import type { PlayerColor } from "@/lib/player-colors";
import type { FacedPawn } from "../../../shared/domain/pawn-faces";
import { facesOf, type PawnFace } from "../../../shared/domain/pawn-styles";

/** A face that these pawns can get: a cat hunts only when a mouse is there. */
const possibleFaces = (
  pawns: readonly FacedPawn[],
  { type, playerId }: FacedPawn,
): readonly PawnFace[] =>
  type === "cat" &&
  !pawns.some((other) => other.type === "mouse" && other.playerId !== playerId)
    ? ["happy"]
    : facesOf(type);

/** How long a pawn that is not on the board yet waits for its face, counted from
 * the moment its calm picture is here. */
const WAIT_FOR_FACE_MS = 500;

const NONE: ReadonlySet<string> = new Set();
/** The same set when nothing is new, so that nothing draws again. */
const withAll = (set: ReadonlySet<string>, more: readonly string[]) =>
  more.every((one) => set.has(one)) ? set : new Set([...set, ...more]);

/**
 * Loads the pictures that a board's pawns can get, and says which face a pawn
 * shows now.
 *
 * A pawn that a person has seen calm changes its face only to a picture that is
 * here already, so nothing blinks. A pawn that nobody has seen yet gets its face
 * at once: it must not be calm first and then jump. A page can draw the start
 * position first and get the game, its result and its colours later, all before
 * the first picture is loaded. But it does not stay away for long: when its calm
 * picture is here and the face is late, the pawn is calm until the face comes. A
 * file that does not come leaves the pawn calm.
 */
export const usePawnFaceImages = <P extends FacedPawn>(
  pawns: readonly P[],
  colorOf: (pawn: P) => PlayerColor,
) => {
  /** Held as long as the board lives, so that the browser keeps them. */
  const images = useRef(new Map<string, HTMLImageElement>());
  const [ready, setReady] = useState(NONE);
  const [failed, setFailed] = useState(NONE);
  /** The pictures that take the place of a face that is not here yet: a person
   * has seen them, or the wait for the face is over. */
  const [standIns, setStandIns] = useState(NONE);

  const faceToShow = (pawn: P): PawnFace | null => {
    if (!pawn.face) return null;
    const src = pawnSrc(pawn, colorOf(pawn), pawn.face);
    if (ready.has(src)) return pawn.face;
    const calmForNow = standIns.has(pawnSrc(pawn, colorOf(pawn)));
    return calmForNow || failed.has(src) ? null : pawn.face;
  };

  const srcs = (list: string[]) => [...new Set(list)].join(" ");
  const shown = srcs(
    pawns.map((pawn) => pawnSrc(pawn, colorOf(pawn), faceToShow(pawn))),
  );
  const wanted = srcs(
    pawns.map((pawn) => pawnSrc(pawn, colorOf(pawn), pawn.face)),
  );
  const calm = srcs(pawns.map((pawn) => pawnSrc(pawn, colorOf(pawn))));
  const later = srcs(
    pawns.flatMap((pawn) =>
      possibleFaces(pawns, pawn).map((face) =>
        pawnSrc(pawn, colorOf(pawn), face),
      ),
    ),
  );

  useEffect(() => {
    const seen = shown.split(" ").filter((src) => ready.has(src));
    setStandIns((before) => withAll(before, seen));
  }, [shown, ready]);

  useEffect(() => {
    if (!later) return;
    // The calm ones are not for later: one takes the place of a late face.
    const first = [shown, wanted, calm].flatMap((list) => list.split(" "));
    for (const src of [...first, ...later.split(" ")]) {
      if (images.current.has(src)) continue;
      const image = new Image();
      images.current.set(src, image);
      if (!first.includes(src)) image.fetchPriority = "low";
      image.src = src;
      image.decode().then(
        () => {
          setReady((before) => withAll(before, [src]));
          setTimeout(
            () => setStandIns((before) => withAll(before, [src])),
            WAIT_FOR_FACE_MS,
          );
        },
        () => setFailed((before) => withAll(before, [src])),
      );
    }
  }, [shown, wanted, calm, later]);

  return faceToShow;
};
