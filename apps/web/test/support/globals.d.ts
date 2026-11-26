export {};

// Test-only hooks the jest.setup.ts mocks read; set them in a test, they reset before each test.
declare global {
  var __hosTestPathname: string | undefined;
  /** The query string the next/navigation mock reports, so a test can ask for a tab by URL. */
  var __hosTestSearch: string | undefined;
  var __hosTestCookies: Record<string, string> | undefined;
}
