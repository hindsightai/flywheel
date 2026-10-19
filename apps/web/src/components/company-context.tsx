"use client";

import { createContext } from "react";
import type { Company } from "@hindsight-os/shared";

export const CompanyContext = createContext<Company | null>(null);
