import { parseOptionCommand } from "@/common/game/usi_option.js";

describe("common/game/usi_option", () => {
  it("parseOptionCommand", () => {
    expect(parseOptionCommand("name USI_Hash type spin default 32 min 1 max 1024", 100)).toEqual({
      name: "USI_Hash",
      type: "spin",
      order: 100,
      default: 32,
      min: 1,
      max: 1024,
    });
    expect(
      parseOptionCommand("name Style type combo default static_rook var static_rook var random", 5),
    ).toEqual({
      name: "Style",
      type: "combo",
      order: 5,
      default: "static_rook",
      vars: ["static_rook", "random"],
    });
    expect(parseOptionCommand("name Clear type button", 1)).toEqual({
      name: "Clear",
      type: "button",
      order: 1,
    });
    expect(parseOptionCommand("invalid", 1)).toBeUndefined();
  });

  it.each([
    ["type string default C:/Program Files/My Engine/book", "C:/Program Files/My Engine/book"],
    ["type filename default /path/to/My  Book.db", "/path/to/My  Book.db"],
    // キーワードと同じ単語が含まれていても値として扱う。
    ["type string default foo var min 1", "foo var min 1"],
    ["type string default ", ""],
    ["type string default", undefined],
    ["type string", undefined],
    ["type check default true", "true"],
    ["type check default true ", "true"],
    ["type string default foo ", "foo"],
  ])("default: %s", (args, expected) => {
    const option = parseOptionCommand("name Foo " + args, 1);
    expect(option && "default" in option ? option.default : undefined).toBe(expected);
  });

  it.each([
    ["default Very Fast var Very Fast var Slow", "Very Fast", ["Very Fast", "Slow"]],
    ["var Very Fast var Not So Slow default Very Fast", "Very Fast", ["Very Fast", "Not So Slow"]],
    ["default quux var default var quux var corge", "quux", ["default", "quux", "corge"]],
    ["var Slow", undefined, ["Slow"]],
    ["default Slow var", "Slow", []],
  ])("combo: %s", (args, expectedDefault, expectedVars) => {
    expect(parseOptionCommand("name Foo type combo " + args, 1)).toEqual({
      name: "Foo",
      type: "combo",
      order: 1,
      default: expectedDefault,
      vars: expectedVars,
    });
  });
});
