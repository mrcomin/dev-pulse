import { handleApi } from "./api";
import { handlePage } from "./pages";
import { runStep, stepForMinute, type Env } from "./pipeline";

export default {
  /** HTTP: /api/*, story pages, RSS and sitemap are handled here; every other path is a static file from web/. */
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(req, env, ctx);
      } catch (e) {
        console.error("api error", e);
        return new Response(JSON.stringify({ error: "internal error" }), {
          status: 500,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      }
    }
    try {
      const page = await handlePage(req, env);
      if (page) return page;
    } catch (e) {
      console.error("page error", e);
      return new Response("Temporarily unavailable", { status: 503, headers: { "cache-control": "no-store", "retry-after": "60" } });
    }
    return env.ASSETS.fetch(req);
  },

  /** Cron: every 10 minutes from 07:00 to 07:50 (America/Sao_Paulo). */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const minute = new Date(controller.scheduledTime).getUTCMinutes();
    const { slice, label } = stepForMinute(minute);
    ctx.waitUntil(
      runStep(env, slice, label).then(
        (r) => console.log("step done", JSON.stringify(r)),
        (e) => console.error("step failed", label, e),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
