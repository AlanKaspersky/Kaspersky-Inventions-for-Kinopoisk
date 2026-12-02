import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRequest } from "../../source/core/messaging.ts";
import { parseRatingsRoute } from "../../source/core/ratings-route.ts";
import { firstRatingsUrl, ratingsPageNumber } from "../../source/core/rating-list.ts";

const origin = "https://www.kinopoisk.ru";

test("recognizes modern aliases and numeric ratings paths", () => {
    assert.deepEqual(parseRatingsRoute(`${origin}/user/Film_Fan/movies/voted-watched/?sort=date#ratings`), {
        view: "modern",
        profile: { kind: "alias", value: "Film_Fan" },
    });
    assert.deepEqual(parseRatingsRoute(`${origin}/user/23/movies/voted-watched`), {
        view: "modern",
        profile: { kind: "id", value: "23" },
    });
});

test("recognizes legacy list pages with pagination", () => {
    for (const tail of ["votes/", "votes/200", "votes/list/ord/date/vs/vote/perpage/200/page/2/"]) {
        assert.deepEqual(parseRatingsRoute(`${origin}/user/123/${tail}`), {
            view: "legacy",
            profile: { kind: "id", value: "123" },
        });
    }
    const shortcut = `${origin}/user/123/votes/200`;
    assert.equal(firstRatingsUrl("123", shortcut), shortcut);
    assert.equal(ratingsPageNumber(shortcut, "123"), 1);
    assert.equal(ratingsPageNumber(shortcut, "124"), null);
});

test("rejects foreign, malformed and unrelated paths", () => {
    for (const url of [
        "https://www.kinopoisk.ru.example.org/user/1/votes/",
        "https://a:b@www.kinopoisk.ru/user/1/votes/",
        "http://www.kinopoisk.ru/user/1/votes/",
        `${origin}/user/foo%2Fbar/movies/voted-watched/`,
        `${origin}/user/foo%/movies/voted-watched/`,
        `${origin}/user/0001/votes/`,
        `${origin}/user/4/votes/list/ord/date/vs/vote/vote/7/`,
        `${origin}/user/4/movies/`,
        "incomplete",
    ])
        assert.equal(parseRatingsRoute(url), null, url);
});

test("validates messages at the boundary", () => {
    const pageUrl = `${origin}/user/Viewer/movies/voted-watched/`;
    assert.deepEqual(parseRequest({ type: "bind-page-profile", pageUrl, profileId: "42" }), {
        type: "bind-page-profile",
        pageUrl,
        profileId: "42",
    });
    assert.equal(parseRequest({ type: "bind-page-profile", pageUrl, profileId: 42 }), null);
    assert.equal(
        parseRequest({ type: "bind-page-profile", pageUrl: `${origin}/user/12/votes/`, profileId: "42" }),
        null,
    );
    assert.equal(parseRequest({ type: "set-panel-visibility", visible: "false" }), null);
    assert.equal(parseRequest({ type: "remove-profile-binding", alias: "../Viewer" }), null);
});
