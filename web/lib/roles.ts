/* What each role may do in the interface. The API enforces the same rules
   (cmd/api/main.go); this only keeps people away from doors that won't open. */
export const isPartner = (role?: string) => role === "seller" || role === "artisan";

/** Visitors and shoppers can become partners. Partners already are, and staff can't be. */
export const canJoin = (role?: string) => !role || role === "buyer";

/** Staff look after the shop, so they never buy in it. */
export const canShop = (role?: string) => role !== "admin";

/** Where a person starts after signing in, and where the Account button goes. */
export function homeFor(role?: string) {
  if (role === "admin") return "/dashboard/admin";
  return isPartner(role) ? `/dashboard/${role}` : "/dashboard";
}
