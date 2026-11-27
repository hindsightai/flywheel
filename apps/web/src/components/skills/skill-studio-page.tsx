"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { SkillDetail, SkillFile } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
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
import { CardSkeleton } from "@/components/page-skeleton";
import { SkillLessons } from "@/components/skills/skill-lessons";
import { formatDateTime } from "@/lib/format";

/**
 * The studio: edit a skill's files, choose who has it, try it, and see every version.
 *
 * The files are edited as text. A skill is prose and small scripts, and an editor that did more than hold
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
      {/* Plan Task B3: what the agents learned about this work, above the files they read it with. */}
      <SkillLessons owner="skills" id={skill.data.id} name={skill.data.slug} />
      <Files skill={skill.data} />
      <Agents skill={skill.data} />
      <TryIt skill={skill.data} />
      <Versions skill={skill.data} />
      <Comments skillId={skillId} />
    </PageContainer>
  );
}

function Files({ skill }: { skill: SkillDetail }) {
  const company = useCompany();
  const t = useTranslations("skills.studioPage");
  const write = useWriteSkill(company.id);
  const rename = useRenameSkill(company.id);
  const fork = useForkSkill(company.id);
  const [files, setFiles] = useState<SkillFile[] | null>(null);
  const [summary, setSummary] = useState("");
  const [newPath, setNewPath] = useState("");
  const [newName, setNewName] = useState("");
  const current = files ?? skill.files;
  const setBody = (path: string, body: string) => setFiles(current.map((file) => (file.path === path ? { ...file, body } : file)));
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("files")}</h2>
        {current.map((file) => (
          <div key={file.path} className="flex flex-col gap-1.5">
            <Label htmlFor={`file-${file.path}`} className="font-mono">
              {file.path}
            </Label>
            <Textarea id={`file-${file.path}`} rows={file.path === "SKILL.md" ? 14 : 6} value={file.body} onChange={(event) => setBody(file.path, event.target.value)} className="font-mono text-[12px]" />
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex w-[220px] flex-col gap-1.5">
            <Label htmlFor="new-file-path">{t("filePath")}</Label>
            <Input id="new-file-path" value={newPath} onChange={(event) => setNewPath(event.target.value)} placeholder="references/checklist.md" maxLength={200} />
          </div>
          <Button
            variant="outline"
            disabled={!newPath.trim() || current.some((file) => file.path === newPath.trim())}
            onClick={() => {
              setFiles([...current, { path: newPath.trim(), body: "" }]);
              setNewPath("");
            }}
          >
            {t("addFile")}
          </Button>
          <div className="flex-1" />
          <Input value={summary} onChange={(event) => setSummary(event.target.value)} placeholder={t("summary")} aria-label={t("summary")} className="min-w-[200px]" maxLength={500} />
          <Button
            variant="default"
            disabled={files === null || write.isPending}
            onClick={() =>
              write.mutate(
                { skillId: skill.id, input: { files: current, ...(summary.trim() ? { summary: summary.trim() } : {}) } },
                {
                  onSuccess: () => {
                    setFiles(null);
                    setSummary("");
                    toast.success(t("saved"));
                  },
                },
              )
            }
          >
            {t("save")}
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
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
        </div>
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
    <Card>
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
    <Card>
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
    <Card>
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("versions")}</h2>
        <ul className="flex flex-col gap-1">
          {skill.versions.map((version) => (
            <li key={version.versionNumber} className="flex flex-wrap items-center gap-3 text-[12px]">
              <span className="text-foreground">{t("version", { n: version.versionNumber })}</span>
              {version.declaredVersion ? <Badge variant="neutral">{version.declaredVersion}</Badge> : null}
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
    <Card>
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
