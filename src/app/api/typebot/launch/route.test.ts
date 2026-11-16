import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("GET /api/typebot/launch", () => {
  it("redirects to /typebots on builder URL by default and sets session cookie", async () => {
    const req = new Request("http://localhost:3000/api/typebot/launch");
    const res = await GET(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toContain("/typebots");

    const setCookie = res.headers.get("set-cookie");
    expect(setCookie).toBeTruthy();
    expect(setCookie).toContain("next-auth.session-token=wacrm-typebot-session-token");
  });

  it("redirects to specific bot editor when botId is provided", async () => {
    const req = new Request("http://localhost:3000/api/typebot/launch?botId=bot-123");
    const res = await GET(req);

    expect(res.status).toBe(307);
    const location = res.headers.get("location");
    expect(location).toContain("/typebots/bot-123/edit");
  });
});
