import { z } from "zod";

/** The answer of POST /api/account/delete. */
export const deleteAccountResponseSchema = z.object({
  /** "finishing": the account is closed, and the server does the rest alone. */
  status: z.enum(["deleted", "finishing"]),
});

export type DeleteAccountResponse = z.infer<typeof deleteAccountResponseSchema>;
export type AccountDeletionStatus = DeleteAccountResponse["status"];
