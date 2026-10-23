"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useBrowserIdentities, useSaveBrowserLogin } from "@/lib/api/browser-identities";

const NEW = "__new__";

/**
 * The person signed in through the live view; this keeps it. Into the login the browser was opened with, one
 * that exists, or a new one named here. The site is read from the page the browser is on, so nothing is typed
 * that the server already knows.
 */
export function SaveLoginDialog({ open, onOpenChange, companyId, taskId, browserId, connectionId, identityId }: { open: boolean; onOpenChange: (next: boolean) => void; companyId: string; taskId: string; browserId: string; connectionId: string; identityId: string | null }) {
  const t = useTranslations("browsers.saveLogin");
  const identities = useBrowserIdentities(companyId, connectionId, open);
  const save = useSaveBrowserLogin(companyId, taskId);
  const [choice, setChoice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const picked = choice ?? identityId ?? NEW;
  const canSave = !save.isPending && (picked !== NEW || name.trim().length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            save.mutate(
              { browserId, body: picked === NEW ? { name: name.trim() } : { identityId: picked } },
              {
                onSuccess: (identity) => {
                  toast.success(t("saved", { name: identity.name }));
                  setName("");
                  setChoice(null);
                  onOpenChange(false);
                },
              },
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="save-login-into">{t("into")}</Label>
            <Select value={picked} onValueChange={setChoice}>
              <SelectTrigger id="save-login-into" aria-label={t("into")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW}>{t("newLogin")}</SelectItem>
                {(identities.data?.items ?? []).map((identity) => (
                  <SelectItem key={identity.id} value={identity.id}>
                    {identity.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {picked === NEW ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="save-login-name">{t("name")}</Label>
              <Input id="save-login-name" value={name} placeholder={t("namePlaceholder")} onChange={(event) => setName(event.target.value)} autoFocus />
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={!canSave}>
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
