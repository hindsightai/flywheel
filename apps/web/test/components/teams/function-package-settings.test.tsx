import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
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
