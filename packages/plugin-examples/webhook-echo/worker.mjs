import { createHmac, timingSafeEqual } from "node:crypto";
import { definePlugin, runWorker } from "@hindsight-os/plugin-sdk";

runWorker(
  definePlugin({
    async setup(ctx) {
      ctx.webhooks.register("inbound", async (delivery) => {
        const secret = await ctx.secrets.resolve("shared-secret", delivery.companyId);
        if (secret) {
          const expected = createHmac("sha256", secret).update(delivery.body).digest("hex");
          const given = delivery.headers["x-echo-signature"] ?? "";
          const ok = given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
          if (!ok) return { status: 401, body: { ok: false } };
        }
        await ctx.db.query("insert into events (company_id, body) values ($1, $2)", [delivery.companyId, delivery.body]);
        return { status: 202, body: { ok: true } };
      });
      ctx.tools.register("recent", async ({ companyId, args }) => {
        const limit = Math.min(20, Math.max(1, Number(args.limit ?? 5)));
        return ctx.db.query("select id, received_at, body from events where company_id = $1 order by id desc limit $2", [companyId, limit]);
      });
    },
  }),
);
