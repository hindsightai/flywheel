-- What the agent saw in the browser with a saved login that already signs in: the page it opened and what the page
-- showed. A request with it waits for the boss, and no saved login closes it on a read. Null for each other request.
ALTER TABLE "hindsight_os"."access_requests" ADD COLUMN "seen_in_browser" text;