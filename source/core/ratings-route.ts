import { isProfileAlias, isProfileId } from "./validation.ts";

export const KINOPOISK_ORIGIN = "https://www.kinopoisk.ru";

export type ProfileReference =
  | { kind: "id"; value: string }
  | { kind: "alias"; value: string };

export interface RatingsRoute {
  view: "modern" | "legacy";
  profile: ProfileReference;
}

const MODERN_PATH = /^\/user\/([^/]+)\/movies\/voted-watched\/?$/;
const LEGACY_PATH = /^\/user\/([^/]+)\/votes(?:\/200|\/list(?:\/(?:ord\/date|vs\/vote|perpage\/[1-9][0-9]*|page\/[1-9][0-9]*))*)?\/?$/;

export function parseRatingsRoute(input: string): RatingsRoute | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
  if (url.origin !== KINOPOISK_ORIGIN || url.username || url.password) return null;

  const modernMatch = MODERN_PATH.exec(url.pathname);
  const legacyMatch = modernMatch ? null : LEGACY_PATH.exec(url.pathname);
  const segment = (modernMatch ?? legacyMatch)?.[1];
  if (!segment) return null;

  let value: string;
  try {
    value = decodeURIComponent(segment);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
  const view = modernMatch ? "modern" : "legacy";
  if (isProfileId(value)) return { view, profile: { kind: "id", value } };
  if (isProfileAlias(value)) return { view, profile: { kind: "alias", value } };
  return null;
}
