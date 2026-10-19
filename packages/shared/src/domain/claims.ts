export const CLAIMS = [
  "discovery:read", "tasks:read", "tasks:write", "tasks:create", "tasks:assign", "dependencies:write", "comments:write", "documents:read", "documents:write", "wakes:schedule", "api:call", "delegation:agents:create", "questions:ask",
] as const;
export type Claim = (typeof CLAIMS)[number];
