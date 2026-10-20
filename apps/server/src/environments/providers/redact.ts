/**
 * Nothing a provider's upstream says is printed, stored or returned without passing through here. Written for the
 * kubernetes provider and shared with modal rather than copied, because a redaction that exists twice is a
 * redaction that will one day be fixed once: the modal provider's own "neither half of the token" test and the
 * kubernetes provider's token tests are both assertions about this function.
 *
 * A credential below eight characters is left alone on purpose. A short value is as likely to be a substring of
 * ordinary prose as it is to be the secret, and a message with every occurrence of `ok` replaced is a message the
 * operator cannot read — while a real Service Account token or Modal token secret is never that short.
 */
export function sanitize(message: string, credentials: Record<string, string>): string {
  let out = message;
  for (const value of Object.values(credentials)) {
    if (value.length >= 8) out = out.split(value).join("[redacted]");
  }
  return out.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]").replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@");
}
