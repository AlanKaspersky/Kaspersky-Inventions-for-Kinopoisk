import { DatabaseConnection } from "../core/database/connection.ts";
import { Settings } from "../core/settings.ts";
import { Collections } from "../core/database/collections.ts";
import { RatingSync } from "../core/rating-sync.ts";
import { handleRequest } from "./background-requests.ts";

const db = new DatabaseConnection();
const settings = new Settings(db);
const sync = new RatingSync(db);
const collections = new Collections(db);

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  void handleRequest(message, sender, settings, sync, collections).then(reply);
  return true;
});
