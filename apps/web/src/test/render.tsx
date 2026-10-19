import { render, type RenderOptions } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Company } from "@hindsight-os/shared";
import { TooltipProvider } from "@hindsight-os/ui";
import { CompanyContext } from "@/components/company-context";
import { ThemeProvider } from "@/lib/theme-context";

export interface RenderWithProvidersOptions extends Omit<RenderOptions, "wrapper"> {
  /** Renders the tree inside a resolved company, as /c/[slug]/layout.tsx would. */
  company?: Company;
}

/** Query client with retries off and no caching between tests, plus the theme, tooltip, and (optionally) company contexts the locale layout provides. */
export function renderWithProviders(ui: React.ReactElement, options: RenderWithProvidersOptions = {}) {
  const { company, ...rest } = options;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <TooltipProvider>{company ? <CompanyContext.Provider value={company}>{children}</CompanyContext.Provider> : children}</TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
  return { client, ...render(ui, { wrapper: Wrapper, ...rest }) };
}
