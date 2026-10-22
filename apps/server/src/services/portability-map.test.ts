import { EXPECTED_TABLES } from "@hindsight-os/db";
import { describe, expect, it } from "vitest";
import { TABLE_PORTABILITY } from "./portability-map";

describe("the portability map", () => {
  /** Exact equality, both ways: a table nobody classified, or a classification for a table that is gone, both fail here. */
  it("classifies every table there is, and no table there is not", () => {
    expect(Object.keys(TABLE_PORTABILITY).sort()).toEqual([...EXPECTED_TABLES].sort());
  });

  it("keeps every table that holds a value, a hash, a token or a key out of the bundle", () => {
    for (const table of ["company_secrets", "company_secret_versions", "user_credentials", "sessions", "agent_api_keys", "board_api_keys", "plugin_config", "tool_connections", "verifications"]) {
      expect(TABLE_PORTABILITY[table], table).toBe("secret");
    }
  });
});
