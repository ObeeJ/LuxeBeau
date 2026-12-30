import { joinPages, nextPage, type ListPage } from "./queries";

const page = (ids: string[], total: number | null): ListPage<{ id: string }> => ({ rows: ids.map(id => ({ id })), total });

describe("long lists", () => {
  it("asks for the next page until every row is here", () => {
    const first = page(["a", "b"], 3);
    expect(nextPage(first, [first])).toBe(2);
    const second = page(["c"], 3);
    expect(nextPage(second, [first, second])).toBeUndefined();
  });

  it("stops when an older API sends the whole list without a total", () => {
    const all = page(["a", "b"], null);
    expect(nextPage(all, [all])).toBeUndefined();
  });

  it("stops on an empty page, so a wrong total can't loop for ever", () => {
    const first = page(["a"], 9), empty = page([], 9);
    expect(nextPage(empty, [first, empty])).toBeUndefined();
  });

  it("shows a row once when a new one pushed it onto the next page", () => {
    expect(joinPages([page(["b", "a"], 3), page(["a", "z"], 3)]).map(r => r.id)).toEqual(["b", "a", "z"]);
  });
});
