import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { reportNameSchema } from "../../shared/contracts/names";
import { reportName } from "../name-reports";
import {
  clientNetworkKey,
  createAnonymousWriteLimiter,
} from "./anonymous-write-limiter";

const limiter = createAnonymousWriteLimiter({
  limit: 10,
  windowMs: 60 * 60 * 1000,
  maxKeys: 10_000,
});

export const namesRoute = new Hono()
  // Guests can report too. Where the name stands goes in the body, never in the
  // path: the request log has the path and the time, so a game of two players
  // would tell who reported.
  .post("/report", zValidator("json", reportNameSchema), async (c) => {
    if (!limiter.tryConsume(clientNetworkKey(c.req.raw.headers)))
      return c.json({ error: "Too many reports. Please try later." }, 429);
    try {
      await reportName(c.req.valid("json"));
      return c.json({ success: true });
    } catch (error) {
      console.error("[name-reports] report not saved", error);
      return c.json({ error: "Could not send the report." }, 500);
    }
  });
