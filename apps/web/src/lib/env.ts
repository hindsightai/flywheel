/** `next dev` only. Read through a function so tests can mock it; `next build` inlines the comparison. */
export const isDevelopment = (): boolean => process.env.NODE_ENV === "development";
