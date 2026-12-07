"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { SkillDetail, SkillFile } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, cn, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import {
  useCommentOnSkill,
  useCreateTestInput,
  useCreateTestRun,
  useForkSkill,
  usePutSkillAgents,
  useRenameSkill,
  useResetSkill,
  useSkill,
  useSkillComments,
  useSkillTestInputs,
  useSkillTestRuns,
  useWriteSkill,
} from "@/lib/api/skills";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { frontMatterFields, skillBody } from "@/components/skills/skill-text";
import { formatDateTime } from "@/lib/format";

/**
 * The studio: read and edit a skill's files, choose who has it, try it, and see every version.
 *
 * A file opens as it reads. Edit turns one file into text. A skill is prose and small scripts, and an editor that did more than hold
 * text would be a thing to learn before writing the one paragraph most skills are.
 */
export function SkillStudioPage({ skillId }: { skillId: string }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const skill = useSkill(company.id, skillId);
  if (skill.isError) return <ErrorState error={skill.error} onRetry={() => void skill.refetch()} />;
  if (skill.isPending || !skill.data) return <CardSkeleton />;
  return (
    <PageContainer>
      <PageHeader
        title={skill.data.slug}
        description={skill.data.description}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/skills`}>{t("back")}</Link>
          </Button>
        }
      />
      {skill.data.catalogReview && <CatalogReview skill={skill.data} review={skill.data.catalogReview} />}
      <Files skill={skill.data}>
        <Agents skill={skill.data} />
        <TryIt skill={skill.data} />
        <Versions skill={skill.data} />
        <Comments skillId={skillId} />
      </Files>
    </PageContainer>
  );
}

function CatalogReview({ skill, review }: { skill: SkillDetail; review: NonNullable<SkillDetail["catalogReview"]> }) {
  const t = useTranslations("skills.studioPage");
  const write = useWriteSkill(useCompany().id);
  const accept = (files: SkillFile[]) => write.mutate({
    skillId: skill.id,
    input: { files, resolveCatalogReview: { taskId: review.taskId, currentVersion: skill.currentVersion } },
  }, { onSuccess: () => toast.success(t("saved")), onError: error => toast.error(error.message) });
  return (
    <Card><CardContent className="space-y-3 pt-4">
      <h2 className="font-semibold">{t("catalogReview")}</h2>
      <p>{t("catalogReviewInstructions")}</p>
      {(["base", "incoming"] as const).map(source => (
        <details key={source}>
          <summary>{source === "base" ? t("catalogBase") : t("catalogIncoming")} {review[source]?.version}</summary>
          {review[source]?.files.map(file => <details key={file.path} className="ml-4"><summary>{file.path}</summary><pre className="overflow-auto whitespace-pre-wrap">{file.body}</pre></details>) ?? <p>{t("catalogMissingBase")}</p>}
        </details>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button disabled={write.isPending} onClick={() => accept(skill.files)}>{t("catalogAccept")}</Button>
        <Button variant="outline" disabled={write.isPending} onClick={() => accept(review.incoming.files)}>{t("catalogUseIncoming")}</Button>
      </div>
    </CardContent></Card>
  );
}

/** The file being edited. A file added on this page has no saved body yet, so its cancel removes it. */
interface Draft {
  path: string;
  body: string;
  added: boolean;
}

const SECTIONS = [
  { id: "skill-agents", key: "agents" },
  { id: "skill-try", key: "tryIt" },
  { id: "skill-versions", key: "versions" },
  { id: "skill-comments", key: "comments" },
] as const;

/**
 * The files on the left, one file open on the right in a reading view. Edit opens one file as text. Saving makes
 * a new version of the whole set with that one file changed. The list on the left stays on screen and also links
 * to the sections under the open file, so a long file never hides them.
 */
function Files({ skill, children }: { skill: SkillDetail; children: React.ReactNode }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const write = useWriteSkill(company.id);
  const [openPath, setOpenPath] = useState("SKILL.md");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [summary, setSummary] = useState("");
  const [newPath, setNewPath] = useState("");
  const saved = skill.files.find((file) => file.path === draft?.path);
  const dirty = draft !== null && (draft.added || draft.body !== saved?.body);
  const paths = [...skill.files.map((file) => file.path), ...(draft?.added ? [draft.path] : [])];
  const open = skill.files.find((file) => file.path === openPath) ?? (draft?.path === openPath ? { path: draft.path, body: draft.body } : skill.files[0]);

  // Leaving the page with an unsaved edit asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const leaveDraft = () => {
    if (dirty && !window.confirm(t("leaveEdit"))) return false;
    setDraft(null);
    setSummary("");
    return true;
  };
  const cancel = () => {
    if (draft?.added) setOpenPath(skill.files[0]?.path ?? "SKILL.md");
    setDraft(null);
    setSummary("");
  };
  const save = () => {
    if (!draft) return;
    const files = draft.added ? [...skill.files, { path: draft.path, body: draft.body }] : skill.files.map((file) => (file.path === draft.path ? { ...file, body: draft.body } : file));
    write.mutate(
      { skillId: skill.id, input: { files, ...(summary.trim() ? { summary: summary.trim() } : {}) } },
      {
        onSuccess: () => {
          setDraft(null);
          setSummary("");
          toast.success(t("saved"));
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <nav aria-label={t("files")} className="flex w-full shrink-0 flex-col gap-4 md:sticky md:top-3 md:w-[220px]">
        <div className="flex flex-col gap-1">
          <h2 className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("files")}</h2>
          <ul className="flex flex-col gap-0.5">
            {paths.map((path) => (
              <li key={path}>
                <button
                  type="button"
                  aria-current={path === open?.path ? "true" : undefined}
                  onClick={() => {
                    if (path === open?.path || (draft && !leaveDraft())) return;
                    setOpenPath(path);
                  }}
                  className={cn(
                    "flex h-8 w-full items-center rounded-md px-3 text-left font-mono text-[12px] transition-colors",
                    path === open?.path ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{path}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-1.5 px-3">
          <Label htmlFor="new-file-path">{t("filePath")}</Label>
          <Input id="new-file-path" value={newPath} onChange={(event) => setNewPath(event.target.value)} placeholder="references/checklist.md" maxLength={200} />
          <Button
            variant="outline"
            size="sm"
            disabled={!newPath.trim() || paths.includes(newPath.trim())}
            onClick={() => {
              if (draft && !leaveDraft()) return;
              const path = newPath.trim();
              setDraft({ path, body: "", added: true });
              setOpenPath(path);
              setNewPath("");
            }}
          >
            {t("addFile")}
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("onThisPage")}</div>
          <ul className="flex flex-col gap-0.5">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="flex h-8 items-center rounded-md px-3 text-[13px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground">
                  {t(section.key)}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        {open ? (
          <Card>
            <CardContent className="flex flex-col gap-4 p-[21px]">
              <div className="flex items-center gap-3">
                <h2 className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium text-foreground">{open.path}</h2>
                {draft?.path === open.path ? null : (
                  <Button variant="outline" size="sm" onClick={() => setDraft({ path: open.path, body: open.body, added: false })}>
                    {t("edit")}
                  </Button>
                )}
              </div>
              {draft?.path === open.path ? (
                <>
                  <GrowingTextarea label={open.path} value={draft.body} onChange={(body) => setDraft({ ...draft, body })} />
                  <div className="flex flex-wrap items-center gap-3">
                    <Input value={summary} onChange={(event) => setSummary(event.target.value)} placeholder={t("summary")} aria-label={t("summary")} className="min-w-[200px] flex-1" maxLength={500} />
                    <Button variant="outline" onClick={cancel}>
                      {t("cancel")}
                    </Button>
                    <Button variant="default" disabled={!dirty || write.isPending} onClick={save}>
                      {t("save")}
                    </Button>
                  </div>
                </>
              ) : (
                <FileReading file={open} />
              )}
            </CardContent>
          </Card>
        ) : null}
        <Copy skill={skill} />
        {children}
      </div>
    </div>
  );
}

const KNOWN_FIELDS = ["name", "description", "version", "tags"] as const;

/** A file as it reads. `SKILL.md` shows its front matter as labelled fields over its Markdown. */
function FileReading({ file }: { file: SkillFile }) {
  const t = useTranslations("skills.studioPage");
  const company = useCompany();
  if (!file.body.trim()) return <p className="text-[13px] text-muted-foreground">{t("emptyFile")}</p>;
  if (!/\.(md|markdown)$/i.test(file.path)) {
    return <pre className="overflow-x-auto rounded-[10px] border border-border bg-muted p-3 font-mono text-[12px] leading-[17px]">{file.body}</pre>;
  }
  const fields = file.path === "SKILL.md" ? frontMatterFields(file.body) : null;
  const label = (key: string) => (KNOWN_FIELDS.find((known) => known === key) ? t(`frontMatter.${key as (typeof KNOWN_FIELDS)[number]}`) : key);
  return (
    <div className="flex flex-col gap-4">
      {fields && fields.length > 0 ? (
        <dl data-testid="front-matter" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-[10px] border border-border bg-muted/40 p-3 text-[13px] leading-[19px]">
          {fields.map((field) => (
            <div key={field.key} className="contents">
              <dt className="text-[12px] text-muted-foreground">{label(field.key)}</dt>
              <dd className="min-w-0 break-words text-foreground">
                {Array.isArray(field.value) ? (
                  <span className="flex flex-wrap gap-1.5">
                    {field.value.map((item) => (
                      <Badge key={item} variant="neutral">
                        {item}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  field.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <Markdown slug={company.slug} topHeading={3}>
        {fields ? skillBody(file.body) : file.body}
      </Markdown>
    </div>
  );
}

/** A textarea as tall as its text, so it never scrolls inside the page. */
function GrowingTextarea({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [value]);
  return <Textarea ref={ref} aria-label={label} autoFocus rows={value.split("\n").length + 1} value={value} onChange={(event) => onChange(event.target.value)} className="resize-none overflow-hidden font-mono text-[12px]" />;
}

/** Fork the skill under a new name, or rename it. A built-in skill keeps its name. */
function Copy({ skill }: { skill: SkillDetail }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const rename = useRenameSkill(company.id);
  const fork = useForkSkill(company.id);
  const [newName, setNewName] = useState("");
  return (
    <Card>
      <CardContent className="flex flex-wrap items-end gap-3 p-[21px]">
        <div className="flex w-[220px] flex-col gap-1.5">
          <Label htmlFor="rename-slug">{t("forkName")}</Label>
          <Input id="rename-slug" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="my-review" maxLength={64} />
        </div>
        {skill.builtIn ? null : (
          <Button variant="outline" disabled={!newName.trim() || rename.isPending} onClick={() => rename.mutate({ skillId: skill.id, slug: newName.trim() }, { onSuccess: () => toast.success(t("renamed")) })}>
            {t("rename")}
          </Button>
        )}
        <Button variant="outline" disabled={!newName.trim() || fork.isPending} onClick={() => fork.mutate({ skillId: skill.id, slug: newName.trim() }, { onSuccess: () => toast.success(t("forked")) })}>
          {t("fork")}
        </Button>
      </CardContent>
    </Card>
  );
}

/** Who has it, as a set of boxes: the whole set is sent, like a task's labels. */
function Agents({ skill }: { skill: SkillDetail }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const agents = useAgents(company.id);
  const put = usePutSkillAgents(company.id);
  const [picked, setPicked] = useState<string[] | null>(null);
  const current = picked ?? skill.agentIds;
  return (
    <Card id="skill-agents" className="scroll-mt-3">
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("agents")}</h2>
        <ul className="flex flex-wrap gap-3">
          {(agents.data ?? []).filter((agent) => agent.status !== "retired").map((agent) => (
            <li key={agent.id}>
              <label className="flex items-center gap-1.5 text-[13px] text-foreground">
                <Checkbox checked={current.includes(agent.id)} aria-label={agent.name} onCheckedChange={(checked) => setPicked(checked === true ? [...current, agent.id] : current.filter((id) => id !== agent.id))} />
                {agent.name}
              </label>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2">
          <div className="flex-1" />
          <Button variant="default" disabled={picked === null || put.isPending} onClick={() => put.mutate({ skillId: skill.id, agentIds: current }, { onSuccess: () => (setPicked(null), toast.success(t("agentsSaved"))) })}>
            {t("saveAgents")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Try the skill: a saved input, an agent, and a real run through the real executor. */
function TryIt({ skill }: { skill: SkillDetail }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const inputs = useSkillTestInputs(company.id, skill.id);
  const runs = useSkillTestRuns(company.id, skill.id);
  const agents = useAgents(company.id);
  const createInput = useCreateTestInput(company.id);
  const createRun = useCreateTestRun(company.id);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [expects, setExpects] = useState("");
  const [inputId, setInputId] = useState("");
  const [agentId, setAgentId] = useState("");
  return (
    <Card id="skill-try" className="scroll-mt-3">
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("tryIt")}</h2>
        <Disclosure label={t("inputs")}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="input-name">{t("inputName")}</Label>
              <Input id="input-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="input-prompt">{t("inputPrompt")}</Label>
              <Textarea id="input-prompt" rows={3} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="input-expects">{t("inputExpects")}</Label>
              <Textarea id="input-expects" rows={2} value={expects} onChange={(event) => setExpects(event.target.value)} />
            </div>
            <Button
              variant="outline"
              disabled={!name.trim() || !prompt.trim() || createInput.isPending}
              onClick={() =>
                createInput.mutate(
                  { skillId: skill.id, input: { name: name.trim(), prompt: prompt.trim(), expects: expects.split("\n").map((line) => line.trim()).filter(Boolean) } },
                  { onSuccess: () => (setName(""), setPrompt(""), setExpects("")) },
                )
              }
            >
              {t("saveInput")}
            </Button>
          </div>
        </Disclosure>
        <div className="flex flex-wrap items-end gap-3">
          <Select value={inputId} onValueChange={setInputId}>
            <SelectTrigger aria-label={t("inputs")} className="w-[200px]">
              <SelectValue placeholder={t("inputs")} />
            </SelectTrigger>
            <SelectContent>
              {(inputs.data?.items ?? []).map((input) => (
                <SelectItem key={input.id} value={input.id}>
                  {input.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={agentId} onValueChange={setAgentId}>
            <SelectTrigger aria-label={t("runWith")} className="w-[200px]">
              <SelectValue placeholder={t("runWith")} />
            </SelectTrigger>
            <SelectContent>
              {(agents.data ?? []).filter((agent) => agent.status !== "retired").map((agent) => (
                <SelectItem key={agent.id} value={agent.id}>
                  {agent.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="default" disabled={!inputId || !agentId || createRun.isPending} onClick={() => createRun.mutate({ skillId: skill.id, inputId, agentId })}>
            {t("run")}
          </Button>
        </div>
        <ul className="flex flex-col gap-1">
          {(runs.data?.items ?? []).map((run) => (
            <li key={run.id} className="flex flex-wrap items-center gap-3 text-[12px]" data-testid={`test-run-${run.id}`}>
              <Badge variant={run.status === "passed" ? "success" : run.status === "failed" ? "warning" : "neutral"}>{t(`status.${run.status}`)}</Badge>
              <span className="text-foreground">{run.inputName}</span>
              {run.checks.map((check) => (
                <span key={check.expected} className={check.found ? "text-foreground" : "text-muted-foreground line-through"}>
                  {check.expected}
                </span>
              ))}
              {run.error ? <span className="text-muted-foreground">{run.error}</span> : null}
              <div className="flex-1" />
              <span className="text-muted-foreground">{formatDateTime(run.createdAt)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function Versions({ skill }: { skill: SkillDetail }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const reset = useResetSkill(company.id);
  return (
    <Card id="skill-versions" className="scroll-mt-3">
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("versions")}</h2>
        <ul className="flex flex-col gap-1">
          {skill.versions.map((version) => (
            <li key={version.versionNumber} className="flex flex-wrap items-center gap-3 text-[12px]">
              <span className="text-foreground">{t("version", { n: version.versionNumber })}</span>
              {version.declaredVersion ? <Badge variant="neutral">{version.declaredVersion}</Badge> : null}
              {version.acceptedCatalog && <span title={version.acceptedCatalog.digest} className="text-muted-foreground">{t("acceptedCatalog", { version: version.acceptedCatalog.version ?? version.acceptedCatalog.digest.slice(0, 12) })}</span>}
              <span className="text-muted-foreground">{version.summary ?? ""}</span>
              <span className="text-muted-foreground">{formatDateTime(version.createdAt)}</span>
              <div className="flex-1" />
              {version.versionNumber !== skill.currentVersion ? (
                <Button variant="outline" size="sm" disabled={reset.isPending} onClick={() => reset.mutate({ skillId: skill.id, versionNumber: version.versionNumber }, { onSuccess: () => toast.success(t("resetDone")) })}>
                  {t("reset")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function Comments({ skillId }: { skillId: string }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const comments = useSkillComments(company.id, skillId);
  const post = useCommentOnSkill(company.id);
  const [body, setBody] = useState("");
  return (
    <Card id="skill-comments" className="scroll-mt-3">
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("comments")}</h2>
        <ul className="flex flex-col gap-1">
          {(comments.data?.items ?? []).map((comment) => (
            <li key={comment.id} className="text-[12px] text-foreground">
              {comment.body} <span className="text-muted-foreground">{formatDateTime(comment.createdAt)}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={2} aria-label={t("comment")} placeholder={t("comment")} className="min-w-[200px] flex-1" />
          <Button variant="outline" disabled={!body.trim() || post.isPending} onClick={() => post.mutate({ skillId, body: body.trim() }, { onSuccess: () => setBody("") })}>
            {t("post")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
