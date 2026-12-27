import { categoryPhotos } from "@/lib/photos";

/* The departments a seller can list under. Shoppers always see all of them, even
   before anything is listed, so the shop never loses its main menu. */
export const CATEGORIES = ["Skincare", "Haircare", "Makeup", "Fragrance", "Body", "Nails", "Grooming", "Jewellery"] as const;

export type Category = { name: string; image?: string };

/** Every department: those with products first, in the order given. */
export function allCategories(stocked: Category[]): Category[] {
  const have = new Set(stocked.map(c => c.name.trim().toLowerCase()));
  return [
    ...stocked.map(c => ({ name: c.name, image: c.image ?? categoryPhotos(c.name)[0] })),
    ...CATEGORIES.filter(n => !have.has(n.toLowerCase())).map(n => ({ name: n, image: categoryPhotos(n)[0] })),
  ];
}
