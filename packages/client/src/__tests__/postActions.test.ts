import { createQueryClient } from "../query";
import { forgetPost, keys, rememberPost } from "../teal/queries";
import type { SocialPostView } from "../teal/api";
import { togglePostAction, withPostAction } from "../teal/postActions";

const viewer = "did:plc:listener";

const post: SocialPostView = {
  uri: "at://did:plc:author/fm.teal.feed.social.post/a",
  authorDid: "did:plc:author",
  cid: "original-cid",
  createdAt: "2026-01-01T00:00:00Z",
  text: "On repeat",
  likeCount: 8,
  repostCount: 2,
  replyCount: 1,
};

function account(uri: string) {
  const repo = {
    createRecord: jest.fn().mockResolvedValue({ data: { uri } }),
    deleteRecord: jest.fn().mockResolvedValue({ data: {} }),
  };

  const agent = { assertDid: viewer, com: { atproto: { repo } } };

  return { agent, repo };
}

it.each(["like", "repost"] as const)("writes a strong %s reference and removes only its own record", async (action) => {
  const collection = `fm.teal.feed.social.${action}`;
  const uri = `at://${viewer}/${collection}/entry`;
  const { agent, repo } = account(uri);
  const result = await togglePostAction(agent, post, action);
  expect(result).toBe(uri);
  expect(repo.createRecord).toHaveBeenCalledWith({
    repo: viewer,
    collection,
    record: { $type: collection, subject: { uri: post.uri, cid: post.cid }, createdAt: expect.any(String) },
  });
  const saved = withPostAction(post, action, result);
  expect(saved.likeCount).toBe(action === "like" ? 9 : 8);
  expect(saved.repostCount).toBe(action === "repost" ? 3 : 2);
  expect(withPostAction(saved, action, result)).toEqual(saved);
  const removed = await togglePostAction(agent, saved, action);
  expect(repo.deleteRecord).toHaveBeenCalledWith({ repo: viewer, collection, rkey: "entry" });
  expect(withPostAction(saved, action, removed)).toEqual(post);
});

it.each([
  "at://did:plc:other/fm.teal.feed.social.like/entry",
  `at://${viewer}/fm.teal.feed.social.repost/entry`,
  `at://${viewer}/fm.teal.feed.social.like/..`,
  `at://${viewer}/fm.teal.feed.social.like/entry/other`,
  `at://${viewer}/fm.teal.feed.social.like/entry?x=4`,
])("rejects an untrusted like URI %s", async (uri) => {
  const { agent, repo } = account(uri);
  await expect(togglePostAction(agent, { ...post, viewerLike: uri }, "like")).rejects.toThrow("Invalid");
  expect(repo.deleteRecord).not.toHaveBeenCalled();
});

it("guards against missing versions and inconsistent counts", async () => {
  const { agent, repo } = account("unused");
  await expect(togglePostAction(agent, { ...post, cid: "" }, "like")).rejects.toThrow("reference missing");
  expect(repo.createRecord).not.toHaveBeenCalled();
  expect(withPostAction({ ...post, likeCount: 0, viewerLike: "existing" }, "like").likeCount).toBe(0);
});

it("puts a new post in the correct music pages and keeps the viewer's copy isolated", () => {
  const client = createQueryClient();

  const track = {
    trackName: "Two",
    recordingMbId: "mbid:b",
    releaseName: "Record",
    releaseMbId: "mbid:r",
    artists: [
      { artistName: "One", artistMbId: "mbid:primary" },
      { artistName: "Two", artistMbId: "mbid:guest" },
    ],
  };

  const published = { ...post, track };

  const matches = [
    keys.musicPosts(viewer, { kind: "track", name: "Two", mbid: "mbid:b", artist: "One" }),
    keys.musicPosts(viewer, { kind: "track", name: "two", artist: "one" }),
    keys.musicPosts(viewer, { kind: "artist", mbid: "mbid:guest", name: "Two" }),
    keys.musicPosts(viewer, { kind: "album", mbid: "mbid:r", name: "Record", artist: "One" }),
    keys.feed(viewer),
    ["actor-posts", viewer, viewer],
  ];

  const others = [
    keys.musicPosts(viewer, { kind: "track", name: "Two", mbid: "mbid:other", artist: "One" }),
    keys.musicPosts(viewer, { kind: "artist", name: "Two", mbid: "mbid:other" }),
    keys.musicPosts(viewer, { kind: "album", name: "Record", mbid: "mbid:other", artist: "One" }),
    keys.musicPosts(undefined, { kind: "artist", name: "Two" }),
    ["actor-posts", viewer, "did:plc:other"],
  ];

  const empty = { pages: [{ items: [] }], pageParams: [undefined] };

  for (const key of [...matches, ...others]) client.setQueryData(key, empty);
  rememberPost(client, viewer, published);
  rememberPost(client, viewer, published);
  expect(client.getQueryData(["post", post.uri, viewer])).toEqual(published);
  expect(client.getQueryData(["post-song", post.uri])).toMatchObject({ trackName: "Two", recordingMbId: "mbid:b" });

  for (const key of matches) expect(client.getQueryData(key)).toMatchObject({ pages: [{ items: [published] }] });

  for (const key of others) expect(client.getQueryData(key)).toEqual(empty);
  forgetPost(client, post.uri);

  for (const key of matches) expect(client.getQueryData(key)).toEqual(empty);
  expect(client.getQueryData(["post-song", post.uri])).toBeUndefined();
  client.clear();
});
