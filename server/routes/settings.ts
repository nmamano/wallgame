import { Hono } from "hono";
import { getUserMiddleware } from "../who-is";
import { db } from "../db/index";
import {
  userSettingsTable,
  userVariantSettingsTable,
} from "../db/schema/user-settings";
import { nameReportsTable } from "../db/schema/name-reports";
import { usersTable } from "../db/schema/users";
import { and, eq, notExists, sql } from "drizzle-orm";
import { zValidator } from "@hono/zod-validator";
import { getUserFromKinde, getUserIdFromKinde } from "../db/user-helpers";
import { hasBadWord } from "../name-words";
import { checkPlayerName } from "../../shared/domain/player-name";
import {
  updateDisplayNameSchema,
  updateBoardThemeSchema,
  updatePawnColorSchema,
  updateDefaultVariantSchema,
  updateTimeControlSchema,
  updateRatedStatusSchema,
  updateVariantParametersSchema,
} from "../../shared/contracts/settings";

export const settingsRoute = new Hono()
  /**
   * Get user settings
   * GET /api/settings
   */
  .get("/", getUserMiddleware, async (c) => {
    try {
      const kindeUser = c.get("user");
      if (!kindeUser) {
        console.error("User not found in context after middleware");
        return c.json({ error: "Internal server error" }, 500);
      }
      const authUserId = kindeUser.id;
      if (!authUserId) {
        // No email here: this branch has no Kinde id to log instead, and the
        // privacy page says that we keep no email.
        console.error("Kinde user has no id");
        return c.json({ error: "User ID not found" }, 400);
      }

      let userInfo;
      try {
        userInfo = await getUserFromKinde(kindeUser);
      } catch (error) {
        console.error("Error getting user from Kinde:", error);
        return c.json({ error: "Failed to get user data" }, 500);
      }

      const userId = userInfo.userId;

      // Get all settings in a single query with subqueries.
      //
      // The sub-selects filter on the bound `userId` rather than correlating to
      // the outer row. Interpolating `userSettingsTable.userId` here renders an
      // UNQUALIFIED "user_id", which Postgres resolves against the subquery's
      // own table -- i.e. `uvs.user_id = uvs.user_id`, always true, leaking every
      // user's rows. Bind the value instead; there is no scope to get wrong.
      const settingsResult = await db
        .select({
          boardTheme: userSettingsTable.boardTheme,
          pawnColor: userSettingsTable.pawnColor,
          defaultVariant: userSettingsTable.defaultVariant,
          defaultTimeControl: userSettingsTable.defaultTimeControl,
          defaultRatedStatus: userSettingsTable.defaultRatedStatus,
          variantSettings: sql<
            | {
                variant: string;
                default_parameters: unknown;
              }[]
            | null
          >`(
            SELECT COALESCE(
              json_agg(
                json_build_object(
                  'variant', uvs.variant,
                  'default_parameters', uvs.default_parameters
                )
              ),
              '[]'::json
            )
            FROM user_variant_settings AS uvs
            WHERE uvs.user_id = ${userId}
          )`,
        })
        .from(userSettingsTable)
        .where(eq(userSettingsTable.userId, userId))
        .limit(1);

      if (settingsResult.length === 0) {
        console.error("Settings not found for user:", userId);
        return c.json({ error: "Settings not found" }, 404);
      }
      if (settingsResult.length > 1) {
        console.error(
          "Data integrity error: multiple settings found for user:",
          userId,
        );
        return c.json({ error: "Internal server error" }, 500);
      }

      const settings = settingsResult[0];
      const variantSettings = settings.variantSettings ?? [];

      return c.json({
        displayName: userInfo.displayName,
        capitalizedDisplayName: userInfo.capitalizedDisplayName,
        hasChosenDisplayName: userInfo.hasChosenDisplayName,
        nameLocked: userInfo.nameLocked,
        boardTheme: settings.boardTheme,
        pawnColor: settings.pawnColor,
        defaultVariant: settings.defaultVariant,
        defaultTimeControl: settings.defaultTimeControl,
        defaultRatedStatus: settings.defaultRatedStatus,
        variantSettings: variantSettings,
      });
    } catch (error) {
      console.error("Error fetching settings:", error);
      return c.json({ error: "Internal server error" }, 500);
    }
  })

  /**
   * Update board theme
   * PUT /api/settings/board-theme
   */
  .put(
    "/board-theme",
    getUserMiddleware,
    zValidator("json", updateBoardThemeSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);
        const { boardTheme } = c.req.valid("json");

        await db
          .update(userSettingsTable)
          .set({ boardTheme })
          .where(eq(userSettingsTable.userId, userId));

        return c.json({ success: true });
      } catch (error) {
        console.error("Error updating board theme:", error);
        if (error instanceof Error) {
          if (error.message === "User ID not found") {
            return c.json({ error: error.message }, 400);
          }
          if (error.message === "Failed to get user data") {
            return c.json({ error: error.message }, 500);
          }
        }
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  )

  /**
   * Update pawn color
   * PUT /api/settings/pawn-color
   */
  .put(
    "/pawn-color",
    getUserMiddleware,
    zValidator("json", updatePawnColorSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);
        const { pawnColor } = c.req.valid("json");

        await db
          .update(userSettingsTable)
          .set({ pawnColor })
          .where(eq(userSettingsTable.userId, userId));

        return c.json({ success: true });
      } catch (error) {
        console.error("Error updating pawn color:", error);
        if (error instanceof Error) {
          if (error.message === "User ID not found") {
            return c.json({ error: error.message }, 400);
          }
          if (error.message === "Failed to get user data") {
            return c.json({ error: error.message }, 500);
          }
        }
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  )

  /**
   * Update default variant
   * PUT /api/settings/default-variant
   */
  .put(
    "/default-variant",
    getUserMiddleware,
    zValidator("json", updateDefaultVariantSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);
        const { variant } = c.req.valid("json");

        await db
          .update(userSettingsTable)
          .set({ defaultVariant: variant })
          .where(eq(userSettingsTable.userId, userId));

        return c.json({ success: true });
      } catch (error) {
        console.error("Error updating default variant:", error);
        if (error instanceof Error) {
          if (error.message === "User ID not found") {
            return c.json({ error: error.message }, 400);
          }
          if (error.message === "Failed to get user data") {
            return c.json({ error: error.message }, 500);
          }
        }
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  )

  /**
   * Update time control
   * PUT /api/settings/time-control
   */
  .put(
    "/time-control",
    getUserMiddleware,
    zValidator("json", updateTimeControlSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);
        const { timeControl } = c.req.valid("json");

        await db
          .update(userSettingsTable)
          .set({ defaultTimeControl: timeControl })
          .where(eq(userSettingsTable.userId, userId));

        return c.json({ success: true });
      } catch (error) {
        console.error("Error updating time control:", error);
        if (error instanceof Error) {
          if (error.message === "User ID not found") {
            return c.json({ error: error.message }, 400);
          }
          if (error.message === "Failed to get user data") {
            return c.json({ error: error.message }, 500);
          }
        }
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  )

  /**
   * Update rated status
   * PUT /api/settings/rated-status
   */
  .put(
    "/rated-status",
    getUserMiddleware,
    zValidator("json", updateRatedStatusSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);
        const { rated } = c.req.valid("json");

        await db
          .update(userSettingsTable)
          .set({ defaultRatedStatus: rated })
          .where(eq(userSettingsTable.userId, userId));

        return c.json({ success: true });
      } catch (error) {
        console.error("Error updating rated status:", error);
        if (error instanceof Error) {
          if (error.message === "User ID not found") {
            return c.json({ error: error.message }, 400);
          }
          if (error.message === "Failed to get user data") {
            return c.json({ error: error.message }, 500);
          }
        }
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  )

  /**
   * Update variant parameters
   * PUT /api/settings/variant-parameters
   */
  .put(
    "/variant-parameters",
    getUserMiddleware,
    zValidator("json", updateVariantParametersSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);
        const { variant, parameters } = c.req.valid("json");

        await db
          .insert(userVariantSettingsTable)
          .values({
            userId,
            variant,
            defaultParameters: parameters,
          })
          .onConflictDoUpdate({
            target: [
              userVariantSettingsTable.userId,
              userVariantSettingsTable.variant,
            ],
            set: {
              defaultParameters: parameters,
            },
          });

        return c.json({ success: true });
      } catch (error) {
        console.error("Error updating variant parameters:", error);
        if (error instanceof Error) {
          if (error.message === "User ID not found") {
            return c.json({ error: error.message }, 400);
          }
          if (error.message === "Failed to get user data") {
            return c.json({ error: error.message }, 500);
          }
        }
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  )

  /**
   * Update display name
   * PUT /api/settings/display-name
   */
  .put(
    "/display-name",
    getUserMiddleware,
    zValidator("json", updateDisplayNameSchema),
    async (c) => {
      try {
        const userId = await getUserIdFromKinde(c);

        const check = checkPlayerName(c.req.valid("json").displayName);
        if (check.error !== undefined)
          return c.json({ error: check.error }, 400);
        if (hasBadWord(check.name))
          return c.json({ error: "Please choose another name." }, 400);
        // The player's own capitals are for display, the lowercase form for
        // uniqueness.
        const displayNameTrimmed = check.name;
        const displayNameLower = displayNameTrimmed.toLowerCase();

        // Check if display name is already taken by another user
        const existingUser = await db
          .select()
          .from(usersTable)
          .where(
            sql`${usersTable.displayName} = ${displayNameLower} AND ${usersTable.userId} != ${userId}`,
          )
          .limit(1);

        const nameTaken = existingUser.length > 0;

        if (nameTaken) {
          return c.json(
            {
              error:
                "This display name is already taken. Please choose another one.",
            },
            409,
          );
        }

        // Update display name
        // Store lowercase version for uniqueness checks
        // Store user's exact capitalization for display
        //
        // This is the only place where a player writes a name, so it is also
        // where "the player chose their own name" is recorded. The sign-up
        // picker and this settings page reach the same statement through the
        // same route; there is no second write path that could disagree.
        //
        // The two conditions are in this statement and not in a read before it:
        // else a request that is under way takes a replaced name back.
        const saved = await db
          .update(usersTable)
          .set({
            displayName: displayNameLower,
            capitalizedDisplayName: displayNameTrimmed, // User's exact capitalization
            hasChosenDisplayName: true,
          })
          .where(
            and(
              eq(usersTable.userId, userId),
              eq(usersTable.nameLocked, false),
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(nameReportsTable)
                  .where(
                    and(
                      eq(nameReportsTable.userId, userId),
                      eq(nameReportsTable.name, displayNameLower),
                      eq(nameReportsTable.decision, "replace"),
                    ),
                  ),
              ),
            ),
          )
          .returning({ userId: usersTable.userId });
        if (saved.length === 0)
          return c.json({ error: "You cannot use this name." }, 403);

        return c.json({
          success: true,
          displayName: displayNameLower,
          capitalizedDisplayName: displayNameTrimmed,
          hasChosenDisplayName: true,
        });
      } catch (error) {
        console.error("Error updating display name:", error);
        return c.json({ error: "Internal server error" }, 500);
      }
    },
  );
