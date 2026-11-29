"use client";

import { useTranslations } from "next-intl";
import type { ChangeWriter } from "@hindsight-os/shared";
import { useMe } from "@/lib/api/me";

/** The writer of a change in words. The person who reads the page is "You". */
export function useWriterWords(): (writer: ChangeWriter) => { name: string; isReader: boolean } {
  const t = useTranslations("pipelines.history");
  const reader = useMe().data?.user.id;
  return (writer) => {
    if (writer.kind === "product") return { name: t("product"), isReader: false };
    if (writer.kind === "person" && writer.id !== null && writer.id === reader) return { name: t("you"), isReader: true };
    return { name: writer.name ?? t(writer.kind === "person" ? "aPerson" : "anAgent"), isReader: false };
  };
}
