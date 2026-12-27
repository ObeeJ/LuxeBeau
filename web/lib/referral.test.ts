import { parseReferralCode, readReferral, saveReferral } from "@/lib/referral";

describe("influencer link memory", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the code for 30 days and no longer", () => {
    saveReferral("abc", 0);
    expect(readReferral(29 * 86_400_000)).toBe("abc");
    expect(readReferral(31 * 86_400_000)).toBeUndefined();
  });

  it("ignores damaged storage", () => {
    localStorage.setItem("lb_ref", "{oops");
    expect(readReferral()).toBeUndefined();
  });

  it("reads the number and name out of a link", () => {
    expect(parseReferralCode("12-chioma-beauty")).toEqual({ id: 12, slug: "chioma-beauty" });
    expect(parseReferralCode("chioma")).toBeNull();
    expect(parseReferralCode("0x1-chioma")).toBeNull();
  });
});
