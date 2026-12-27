import { USIEngineOption, USIEngineOptionType } from "@/common/settings/usi.js";

type ComboOption = Extract<USIEngineOption, { type: "combo" }>;

// "option " より後ろの文字列を解析する。
// NOTE: 名前に空白を含むオプションには対応しない。
export function parseOptionCommand(args: string, order: number): USIEngineOption | undefined {
  const s = args.split(" ");
  if (s.length < 4 || s[0] !== "name" || s[2] !== "type") {
    return;
  }
  const name = s[1];
  const type = s[3] as USIEngineOptionType;
  const params = s.slice(4);
  switch (type) {
    case "button":
      return { name, type, order };
    case "combo":
      return parseComboParams({ name, type, order, vars: [] }, params);
    case "spin": {
      const option: USIEngineOption = { name, type, order };
      for (let i = 0; i + 1 < params.length; i += 2) {
        switch (params[i]) {
          case "default":
          case "min":
          case "max":
            option[params[i] as "default" | "min" | "max"] = Number(params[i + 1]);
            break;
        }
      }
      return option;
    }
    case "check": {
      const option: USIEngineOption = { name, type, order };
      const index = params.indexOf("default");
      if (index >= 0 && index + 1 < params.length) {
        option.default = params[index + 1] as "true" | "false";
      }
      return option;
    }
    default: {
      const option: USIEngineOption = { name, type, order };
      // ファイルパスなどは空白を含む場合があるため、行末までを値とする。
      const index = params.indexOf("default");
      if (index >= 0 && index + 1 < params.length) {
        option.default = params
          .slice(index + 1)
          .join(" ")
          .trim();
      }
      return option;
    }
  }
}

function parseComboParams(option: ComboOption, params: string[]): ComboOption {
  // 値は空白を含む場合があるため、次のキーワードの手前までを値とする。
  // 値がキーワードと同じ単語の場合があるため、キーワードの直後の単語は必ず値とみなす。
  for (let i = 0; i + 1 < params.length;) {
    const key = params[i];
    if (key !== "default" && key !== "var") {
      i++;
      continue;
    }
    let end = i + 2;
    while (
      end < params.length &&
      params[end] !== "var" &&
      (params[end] !== "default" || key === "default" || option.default !== undefined)
    ) {
      end++;
    }
    const value = params
      .slice(i + 1, end)
      .join(" ")
      .trim();
    if (key === "default") {
      option.default = value;
    } else {
      option.vars.push(value);
    }
    i = end;
  }
  return option;
}
