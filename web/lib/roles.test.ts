import { homeFor, isPartner } from "./roles";

test.each([
  ["buyer", "/dashboard"],
  ["seller", "/dashboard/seller"],
  ["artisan", "/dashboard/artisan"],
  ["admin", "/dashboard/admin"],
  [undefined, "/dashboard"],
])("%s starts at %s", (role, home) => expect(homeFor(role)).toBe(home));

test("staff are not partners: they judge, they never trade", () => {
  expect(["buyer", "seller", "artisan", "admin"].filter(isPartner)).toEqual(["seller", "artisan"]);
});
