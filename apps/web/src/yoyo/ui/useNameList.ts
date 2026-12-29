import { useLocale } from "gt-react";

/** Several names in one sentence. */
export function useNameList() {
  const locale = useLocale();
  return (names: ReadonlyArray<string>): string =>
    new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(names);
}
