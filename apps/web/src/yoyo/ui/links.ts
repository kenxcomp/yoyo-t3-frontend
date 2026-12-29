import {
  parseThreadLinkHref,
  replaceThreadLinks,
  type ThreadLink,
  threadLinkLabelText,
} from "@t3tools/shared/threadLinks";

/** The first T3 thread that a text of the bridge links to, as an address or a Markdown link. */
export function threadLinkIn(text: string): ThreadLink | null {
  const direct = parseThreadLinkHref(text.trim());
  if (direct !== null) return direct;
  let found: ThreadLink | null = null;
  replaceThreadLinks(text, (link) => {
    found ??= link;
    return undefined;
  });
  return found;
}

/** The text as a person reads it: a thread link leaves only its label. */
export const withoutLinks = (text: string): string =>
  replaceThreadLinks(text, (_link, label) =>
    label === undefined ? "" : threadLinkLabelText(label),
  )
    .replace(/(?:\s*·\s*)+$/, "")
    .trim();

export const isWebLink = (text: string): boolean =>
  URL.canParse(text) && new URL(text).protocol === "https:";
