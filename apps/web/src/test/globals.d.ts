export {};

// Test-only hooks the jest.setup.ts mocks read; set them in a test, they reset before each test.
declare global {
  var __hosTestPathname: string | undefined;
  var __hosTestCookies: Record<string, string> | undefined;
}
