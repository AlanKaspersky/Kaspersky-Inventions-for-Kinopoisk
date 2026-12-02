export interface Profile {
  profileId: string;
}

export interface Work {
  kinopoiskId: number;
  type: "film" | "series" | "unknown";
  title: string;
  originalTitle: string | null;
  year: number | null;
  listFacts?: WorkListFacts;
}

export interface WorkListFacts {
  kinopoiskRating: number | null;
  ratingCount: number | null;
  durationMinutes: number | null;
}

export interface UserRating {
  profileId: string;
  kinopoiskId: number;
  userRating: number;
  ratedAt: string | null;
  ratedAtRaw: string | null;
  position: number | null;
  syncedAt: string;
}

export interface RatedWork {
  work: Work;
  rating: Omit<UserRating, "profileId">;
  metadata?: WorkMetadata;
}

export interface Person {
  kinopoiskPersonId: number | null;
  name: string;
}

export interface WorkMetadata {
  kinopoiskId: number;
  title?: string | null;
  originalTitle?: string | null;
  year?: number | null;
  description: string | null;
  poster: string | null;
  genres: string[] | null;
  countries: string[] | null;
  directors: Person[] | null;
  actors: Person[] | null;
  producers: Person[] | null;
  writers: Person[] | null;
  kinopoiskRating: number | null;
  ratingCount: number | null;
  duration: { minutes: number; scope: "work" | "episode" | "unknown" } | null;
  contentRating: string | null;
  numberOfEpisodes: number | null;
  numberOfSeasons?: number | null;
  languages?: string[] | null;
  productionCompanies?: string[] | null;
  isFamilyFriendly?: boolean | null;
  fetchedAt: string | null;
  status: "pending" | "success" | "error" | "unavailable";
}

export interface SyncState {
  profileId: string;
  kind: "ratings" | "metadata";
  status: "idle" | "running" | "paused" | "completed" | "failed";
  updatedAt: string;
}
