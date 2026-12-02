import { DatabaseConnection } from "../core/database/connection.ts";
import { Settings } from "../core/settings.ts";
import { Collections } from "../core/database/collections.ts";
import { RatingSync } from "../core/rating-sync.ts";
import { MetadataSync } from "../core/metadata-sync.ts";
import { handleRequest } from "./background-requests.ts";

const db = new DatabaseConnection();
const settings = new Settings(db);
const sync = new RatingSync(db);
const metadata = new MetadataSync(db);
const collections = new Collections(db);

chrome.action.onClicked.addListener(() => {
  void chrome.runtime.openOptionsPage().catch((error: unknown) => {
    console.warn("Could not open Kinopoisk KI options", error);
  });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  void handleRequest(message, sender, settings, sync, collections, metadata).then(reply);
  return true;
});
