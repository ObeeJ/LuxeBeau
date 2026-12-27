import { allCategories, CATEGORIES } from "./categories";

test("an empty shop still offers every department, each with a photo", () => {
  const all = allCategories([]);
  expect(all.map(c => c.name)).toEqual([...CATEGORIES]);
  expect(all.every(c => c.image)).toBe(true);
});

test("departments with products come first and are never repeated", () => {
  const names = allCategories([{ name: "Nails", image: "/n.webp" }, { name: "Candles" }]).map(c => c.name);
  expect(names.slice(0, 3)).toEqual(["Nails", "Candles", "Skincare"]);
  expect(names.filter(n => n === "Nails")).toHaveLength(1);
});
