import { ANSWER_SUPPORT_TICKETS } from "@hindsight-os/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, toolConnection } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { FunctionPackageSettings } from "../../../src/components/teams/function-package-settings";
import { functionIds } from "../../../src/components/teams/test-fixtures";

it("prepares a changed selection and activates that exact revision", async () => {
  let staged = false;
  const active = {releaseId:"studio/team", teamId:"team", revisionId:"first", selection:{}, targets:{}};
  const calls = mockFetch([
    {path:api("/solutions/installation"), method:"POST", body:() => ({...active, candidateRevisionId: staged ? "next" : null})},
    {path:api("/solutions/preview-upgrade"), method:"POST", body:(b:{selection:{components:Record<string,boolean>}}) => ({
      releaseId:active.releaseId, releaseDigest:"release", digest:"reviewed", baseRevisionId:"first", conflicts:[],
      components:[{id:"narration",selected:b.selection.components.narration ?? false, optional:true,implied:false}],
      choices:[],roles:[],stages:[],downloads:[],permissions:[],paidResources:[],setupGaps:[],
    })},
    {path:api("/solutions/stage-upgrade"), method:"POST", body:() => {staged=true;return {revisionId:"next"};}},
    {path:api("/solutions/activate-upgrade"), method:"POST", body:{revisionId:"next"}},
  ]);
  renderWithProviders(<FunctionPackageSettings companyId={ids.company} functionId={functionIds.shorts} />, {company:company()});
  await userEvent.click(screen.getByText("Package settings"));
  await userEvent.click(await screen.findByRole("checkbox", {name:"narration"}));
  await userEvent.click(await screen.findByRole("button", {name:"Prepare changes"}));
  await userEvent.click(await screen.findByRole("button", {name:"Activate prepared changes"}));
  await waitFor(() => expect(calls.find(c => c.url.endsWith("/activate-upgrade"))?.body).toMatchObject({
    revisionId:"next", expectedRevisionId:"first", companyId:ids.company, functionId:functionIds.shorts,
  }));
  expect(calls.find(c => c.url.endsWith("/stage-upgrade"))?.body).toMatchObject({previewDigest:"reviewed",selection:{components:{narration:true}}});
});

it("retries failed software for this function and removes it from the pending list when ready", async () => {
  let retried = false;
  const calls = mockFetch([
    {path:api("/solutions/installation"),method:"POST",body:() => ({
      releaseId:"studio/research@1.0.0",teamId:"team",revisionId:"current",selection:{},targets:{},
      provisioning:[{artifactId:"transcriber",targetId:"local",state:retried ? "ready" : "failed"}],
    })},
    {path:api("/solutions/preview-upgrade"),method:"POST",body:{
      releaseId:"studio/research",releaseDigest:"release",digest:"preview",baseRevisionId:"current",conflicts:[],
      components:[],choices:[],roles:[],stages:[],downloads:[],permissions:[],paidResources:[],setupGaps:[],
    }},
    {path:api("/solutions/retry-provisioning"),method:"POST",body:() => {retried=true;return {retried:1};}},
  ]);
  renderWithProviders(<FunctionPackageSettings companyId={ids.company} functionId={functionIds.shorts} />, {company:company()});
  await userEvent.click(screen.getByText("Package settings"));
  await userEvent.click(await screen.findByRole("button",{name:"Retry software setup"}));
  await waitFor(() => expect(screen.queryByText("transcriber on local failed to install.")).not.toBeInTheDocument());
  expect(calls.find(call => call.url.endsWith("/retry-provisioning"))?.body).toEqual({companyId:ids.company,functionId:functionIds.shorts});
});

it("previews a legacy migration and applies the reviewed release version", async () => {
  const releaseId = "hindsight/answer-support-tickets";
  const pinned = releaseId + "@1.0.0";
  const calls = mockFetch([
    {path:api("/solutions/installation"), method:"POST",status:404,body:{error:{code:"not_found",message:"Legacy function",requestId:"test"}}},
    {path:api("/solutions/answer-support-tickets"),body:{...ANSWER_SUPPORT_TICKETS,catalogPackageId:releaseId}},
    {path:api("/solutions/adopt"), method:"POST",body:(b:{apply:boolean}) => ({
      releaseId:pinned,applied:b.apply,sources:{documents:{guide:"existing"},skills:{},routines:{},variables:{}},
    })},
    {path:api("/solutions/preview"),method:"POST",body:{
      releaseId,releaseDigest:"digest",digest:"preview",components:[],choices:[],roles:[],stages:[],downloads:[],permissions:[],paidResources:[],setupGaps:[],
    }},
  ]);
  renderWithProviders(<FunctionPackageSettings companyId={ids.company} functionId={functionIds.shorts} solutionKey={ANSWER_SUPPORT_TICKETS.key} />, {company:company()});
  await userEvent.click(screen.getByText("Package settings"));
  await userEvent.click(await screen.findByRole("button",{name:"Review package migration"}));
  const apply = await screen.findByRole("button",{name:"Use this package"});
  await waitFor(() => expect(apply).toBeEnabled());
  await userEvent.click(apply);
  await waitFor(() => expect(calls.filter(call => call.url.endsWith("/adopt")).map(call => call.body)).toEqual([
    {companyId:ids.company,functionId:functionIds.shorts,releaseId,apply:false},
    {companyId:ids.company,functionId:functionIds.shorts,releaseId:pinned,apply:true},
  ]));
});


it("saves a worker account and limit only for the prepared revision", async () => {
  const account = toolConnection();
  const calls = mockFetch([
    {path:api("/solutions/installation"),method:"POST",body:{
      releaseId:"studio/research@2.0.0",teamId:"team",revisionId:"first",candidateRevisionId:"second",selection:{},targets:{},
      candidateBindings:[{slot:"worker",targetId:"gpu",scopes:["submit"],paid:true,connectionId:null,maxCostCents:null}],
    }},
    {path:api("/solutions/preview-upgrade"),method:"POST",body:{releaseId:"studio/research",releaseDigest:"release",digest:"preview",baseRevisionId:"first",conflicts:[],
      components:[],choices:[],roles:[],stages:[],downloads:[],permissions:[],paidResources:[],setupGaps:[]}},
    {path:api("/companies/"+ids.company+"/tool-connections"),body:{items:[account]}},
    {path:api("/solutions/bind-account"),method:"POST",body:{bound:true}},
  ]);
  renderWithProviders(<FunctionPackageSettings companyId={ids.company} functionId={functionIds.shorts}/>,{company:company()});
  await userEvent.click(screen.getByText("Package settings"));
  expect(await screen.findByText("Accounts for prepared changes")).toBeVisible();
  await screen.findByRole("option",{name:account.name});
  await userEvent.selectOptions(screen.getByLabelText("Connected account"),account.id);
  await userEvent.type(screen.getByRole("spinbutton"),"35");
  await userEvent.click(screen.getByRole("button",{name:"Save account access"}));
  await waitFor(()=>expect(calls.find(c=>c.url.endsWith("/bind-account"))?.body).toMatchObject({revisionId:"second",targetId:"gpu",slot:"worker",connectionId:account.id,maxCostCents:35}));
});
