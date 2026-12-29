/** Only terminal provider errors reach this classifier. A tool's output is never credential evidence. */
export function credentialRejected(message: string, status: number | null): boolean {
  if (status === 401) return true;
  if (status !== null && status !== 403 && status !== 400) return false;
  return /401 unauthorized|unexpected status 401|authentication_error|invalid_api_key|invalid_grant/i.test(message)
    || /not logged in|please run \/login|run .?(?:claude auth|codex) login|this login reached its time limit/i.test(message)
    || /(?:invalid|revoked|expired|incorrect) api key|refresh_token_(?:expired|reused|invalidated)/i.test(message)
    || /(?:api key|oauth token|refresh token|access token) (?:has (?:been )?|was |is )?(?:expired|revoked|invalid|already (?:been )?used)/i.test(message);
}
