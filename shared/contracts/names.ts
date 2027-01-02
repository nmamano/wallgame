import { z } from "zod";

/** Where the name stands. The server finds the account: the page does not know it. */
export const reportNameSchema = z.union([
  z
    .object({
      game: z.string().min(1).max(64),
      seat: z.union([z.literal(1), z.literal(2)]),
    })
    .strict(),
  /** A name of the ranking. */
  z.object({ player: z.string().min(1).max(255) }).strict(),
]);

export type ReportNameRequest = z.infer<typeof reportNameSchema>;
