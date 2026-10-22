// The worker entrypoint. Plain ESM so the example runs with no build step.
import { definePlugin, runWorker } from "@hindsight-os/plugin-sdk";

runWorker(
  definePlugin({
    async setup(ctx) {
      ctx.logger.info("hello-dashboard starting");
      ctx.jobs.register("tick", async (job) => {
        const n = ((await ctx.state.get("ticks", job.companyId)) ?? 0) + 1;
        await ctx.state.set("ticks", n, job.companyId);
        await ctx.stream.emit("ticks", job.companyId, "tick", { n });
        return { n };
      });
      ctx.data.register("summary", async ({ companyId }) => {
        const config = await ctx.config.get(companyId);
        const ticks = (await ctx.state.get("ticks", companyId)) ?? 0;
        const greeting = String(config.greeting ?? "Hello");
        return { greeting: config.shout ? greeting.toUpperCase() : greeting, ticks };
      });
      ctx.actions.register("reset", async ({ companyId }) => {
        await ctx.state.delete("ticks", companyId);
        if (companyId) await ctx.activity.record(companyId, "Hello dashboard was reset.");
        return { ok: true };
      });
      ctx.lifecycle.on("enable", async ({ companyId }) => ctx.logger.info("enabled", { companyId }));
      ctx.health.set(async () => ({ status: "ok", message: "ticking" }));
    },
  }),
);
