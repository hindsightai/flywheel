import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { z } from "@hono/zod-openapi";
import { Stop, StopList, StopSettingUpdate } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { StopService } from "../services/stops";
import { errorResponse } from "./responses";

export interface StopRouteDeps {
  stops: Pick<StopService, "listForFunction" | "setSetting">;
}

const tags = ["Stops"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const notFound = errorResponse("Company, business function or stop not found");

/** The act key is a slug. The solution names the act, and one function holds one stop per act key. */
const StopParam = z.object({ companyId: z.uuid(), id: z.uuid(), actKey: z.string().min(1).max(120) });

/**
 * Every act this function waits on a person for, with the record behind each one.
 *
 * One request fills the settings row: the act, the setting now, how many approvals carried no change, how many
 * times a person asked for one, and where the setting may move. Every stored stop is listed, including an act
 * no code performs yet. A person cannot set a stop the list leaves out.
 */
const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/stops",
  tags,
  summary: "The acts this function waits on a person for, with the setting, the counts and where it may move",
  request: { params: z.object({ companyId: z.uuid(), id: z.uuid() }) },
  responses: { 200: json("Stops", StopList), 400: errorResponse("Malformed id"), 404: notFound },
});

/**
 * A person moves one stop's setting.
 *
 * Two rules, both on the server. A loosening has to be in `canLoosenTo`, and a stop with an empty list never
 * loosens; the request is refused with 400 even from a signed-in person. A tightening back to `every_one` is
 * always allowed, whatever the solution offered.
 */
const setRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/stops/{actKey}",
  tags,
  summary: "Move one stop's setting; a loosening the solution never offered is refused",
  request: { params: StopParam, body: { required: true, content: { "application/json": { schema: StopSettingUpdate } } } },
  responses: { 200: json("The stop", Stop), 400: errorResponse("That stop does not loosen to that setting"), 404: notFound },
});

export function stopRoutes(deps: StopRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.stops.listForFunction(companyId, id) }, 200);
  });
  app.openapi(setRoute, async (c) => {
    const { companyId, id, actKey } = c.req.valid("param");
    return c.json(await deps.stops.setSetting(companyId, id, actKey, c.req.valid("json").setting), 200);
  });
  return app;
}
