CREATE TABLE "account_deletions" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"auth_user_id" text,
	"requested_at" timestamp with time zone NOT NULL,
	"account_deleted_at" timestamp with time zone,
	"kinde_unanswered_since" timestamp with time zone,
	"kinde_deleted_at" timestamp with time zone,
	CONSTRAINT "account_deletions_auth_user_id_unique" UNIQUE("auth_user_id")
);
