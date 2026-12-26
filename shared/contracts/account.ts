/** "finishing": the account is closed, and the server does the rest alone. */
export type AccountDeletionStatus = "deleted" | "finishing";

/** POST /api/account/delete */
export interface DeleteAccountResponse {
  status: AccountDeletionStatus;
}
