import {
  baseOf,
  compareDirs,
  comparePaths,
  dirOf,
  joinRelPath,
} from "@/background/record-index/paths.js";

describe("record-index/paths", () => {
  it("dirOf / baseOf / joinRelPath", () => {
    expect(dirOf("a.kif")).toBe("");
    expect(dirOf("x/y/a.kif")).toBe("x/y");
    expect(baseOf("a.kif")).toBe("a.kif");
    expect(baseOf("x/y/a.kif")).toBe("a.kif");
    expect(joinRelPath("", "a.kif")).toBe("a.kif");
    expect(joinRelPath("x/y", "a.kif")).toBe("x/y/a.kif");
  });

  it("compareDirs: depth-first pre-order by name", () => {
    const dirs = ["a-c", "", "a/b", "a", "b", "a/b/c", "A", "a/a"];
    expect(dirs.sort(compareDirs)).toEqual(["", "A", "a", "a/a", "a/b", "a/b/c", "a-c", "b"]);
  });

  it("comparePaths: directory first, then file name", () => {
    const paths = ["a/z.kif", "z.kif", "a/b/c.kif", "a/a.kif", "a-c/x.kif", "b.kif"];
    expect(paths.sort(comparePaths)).toEqual([
      "b.kif",
      "z.kif",
      "a/a.kif",
      "a/z.kif",
      "a/b/c.kif",
      "a-c/x.kif",
    ]);
  });
});
