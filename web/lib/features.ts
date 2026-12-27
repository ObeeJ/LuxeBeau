/* Features that are built but not finished. Turn one on only when its missing
   half exists; until then people should not be offered something that can't work. */
export const FEATURES = {
  /** Trust links: a buyer who receives one has no way to pay it yet. */
  trustLinks: false,
  /** Influencer links: clicks are not tracked and commissions are never created. */
  influencers: false,
} as const;
