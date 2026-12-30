/**
 * The faces of the pawns in a video. Which face a pawn has, and how it looks,
 * is the site's own rule and drawing (shared/domain/pawn-faces.ts,
 * scripts/pawns/pawn-art.ts; Nil, 2026-12-29, task b7bd0037), so a video and the
 * site never disagree. Only the Director's "scared" events are the video's own.
 *
 * The tool draws each face itself. The capture blocks the site's face files
 * (isFaceFile), so the pictures of the page have calm pawns, from a site with
 * faces and from one without.
 */
import { colorHexMap } from "../../frontend/src/lib/player-colors.ts";
import { facedPawns } from "../../shared/domain/pawn-faces.ts";
import { drawPawn } from "../pawns/pawn-art.ts";
import { DEATH_CARDS } from "./overlays.mjs";

/** A pawn's name in the tool: its player and its piece. */
export const pawnKey = ({ player, type }) => `p${player}-${type}`;

/**
 * The faces on each board of a replayed game, by pawnKey; a calm pawn has none.
 * The result counts on the last board only.
 * @param {Parameters<typeof facedPawns>[0][]} states
 * @param {Parameters<typeof facedPawns>[1]} result
 * @returns {Map<string, import("../../shared/domain/pawn-styles.ts").PawnFace>[]}
 */
export const boardFaces = (states, result) =>
  states.map(
    (state, i) =>
      new Map(
        facedPawns(state, i === states.length - 1 ? result : undefined).flatMap(
          ({ playerId, type, face }) =>
            face ? [[pawnKey({ player: playerId, type }), face]] : [],
        ),
      ),
  );

/**
 * Whether the board itself already shows `player`'s mouse scared or caught, so
 * that a big shocked mouse says the same thing again (Wall Game Director,
 * 2026-12-29, meme cycle 20). Only by the site's rule: a "scared" event of the
 * list does not count, as a box-in from far may have both.
 * @param {ReturnType<typeof boardFaces>[number]} faces
 * @param {number} player
 */
export const mouseShocked = (faces, player) =>
  ["scared", "caught"].includes(faces.get(pawnKey({ player, type: "mouse" })));

/**
 * Whether a frame tells how a game ended: a death card is up ("Bro resigns"),
 * or bro's "mission passed" (Video Reviewer 1, review of the faces, N1),
 * or the ending is at its impact, where its caption and its sound start.
 * @param {{ overlay?: { card?: string } | null, ending?: { t: number } | null }} state
 * @param {number} impact seconds into the ending
 */
export const tellsResult = ({ overlay, ending }, impact) =>
  [...DEATH_CARDS, "mission-passed"].includes(overlay?.card) ||
  Boolean(ending && ending.t >= impact);

/**
 * What composePawn draws in place of the site's calm file.
 * @param {{ type: string, coat?: string, color: string }} art
 * @param {import("../../shared/domain/pawn-styles.ts").PawnFace | undefined} face
 * @returns {(() => string) | null} null: the calm file as it is
 */
export const faceDrawing = (art, face) =>
  face ? () => drawPawn(art, colorHexMap[art.color], face) : null;

/**
 * The players whose mouse a list calls scared on this board: a "scared" event
 * stands on its cell, however far the cat is (a box-in can come from far:
 * Wall Game Director, 2026-12-28).
 * @param {{ kind: string, ply: number, cell?: string }[]} events
 * @param {number} i the board: an event on ply i - 1 plays on it
 * @param {{ player: number, type: string, cell: string }[]} pawns on it
 * @returns {number[]}
 */
export const calledScared = (events, i, pawns) =>
  pawns
    .filter(
      (p) =>
        p.type === "mouse" &&
        events.some(
          (e) => e.kind === "scared" && e.ply === i - 1 && e.cell === p.cell,
        ),
    )
    .map((p) => p.player);
