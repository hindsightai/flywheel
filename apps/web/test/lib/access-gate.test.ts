/** @jest-environment node */
import { ACCESS_COOKIE, accessCookieValue } from "@hindsightai/shared";
import { accessGateResponse } from "../../src/lib/access-gate";

const TOKEN = "k3J9xQ2mVt8Lw5Zr1Np7Hb4Yc6Df0Gs3Ue9Ai2Ok5Ml";

describe("the web app's access gate", () => {
  it("lets every page load when the instance has no access token", async () => {
    expect(await accessGateResponse(new Request("https://flywheel.test/en/tasks"), undefined)).toBeNull();
  });

  it("sets the cookie from the link and removes the token from the address", async () => {
    const res = (await accessGateResponse(new Request(`https://flywheel.test/en/tasks?view=mine&token=${TOKEN}`), TOKEN))!;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://flywheel.test/en/tasks?view=mine");
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain(`${ACCESS_COOKIE}=${await accessCookieValue(TOKEN)}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain(TOKEN);
  });

  it("sends the browser back to the address it used, behind a proxy", async () => {
    const request = new Request(`http://127.0.0.1:3200/?token=${TOKEN}`, { headers: { host: "flywheel.example.com", "x-forwarded-proto": "https" } });
    expect((await accessGateResponse(request, TOKEN))!.headers.get("location")).toBe("https://flywheel.example.com/");
  });

  it("lets a page load with the cookie", async () => {
    const request = new Request("https://flywheel.test/", { headers: { cookie: `${ACCESS_COOKIE}=${await accessCookieValue(TOKEN)}` } });
    expect(await accessGateResponse(request, TOKEN)).toBeNull();
  });

  it("asks for the token with no cookie, and says so when the token is wrong", async () => {
    const none = (await accessGateResponse(new Request("https://flywheel.test/"), TOKEN))!;
    expect(none.status).toBe(401);
    const page = await none.text();
    expect(page).toContain("Open your team's Flywheel");
    expect(page).toContain("Ask the owner of this Flywheel to send it again.");
    expect(page).not.toContain("aria-invalid");
    const wrong = (await accessGateResponse(new Request("https://flywheel.test/?token=nope"), TOKEN))!;
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    const wrongPage = await wrong.text();
    expect(wrongPage).toContain("Ask the owner for a new link.");
    expect(wrongPage).toContain('aria-invalid="true"');
  });
});
