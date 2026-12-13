import type { Agent } from "@atproto/api";
import type { SocialPostView } from "./api";

type PostActionAgent = {
  readonly assertDid: string;
  com: { atproto: { repo: Pick<Agent["com"]["atproto"]["repo"], "createRecord" | "deleteRecord"> } };
};

export type PostAction = "like" | "repost";

export function withPostAction(post: SocialPostView, action: PostAction, uri?: string): SocialPostView {
  const field = action === "like" ? "viewerLike" : "viewerRepost";
  const count = action === "like" ? "likeCount" : "repostCount";
  const delta = Number(!!uri) - Number(!!post[field]);

  return { ...post, [field]: uri, [count]: Math.max(0, post[count] + delta) };
}

/** Removing a like or repost must address the viewer's record, never the subject. */
export async function togglePostAction(agent: PostActionAgent, post: SocialPostView, action: PostAction) {
  const repo = agent.assertDid;
  const collection = `fm.teal.feed.social.${action}`;
  const existing = action === "like" ? post.viewerLike : post.viewerRepost;

  if (existing) {
    const prefix = `at://${repo}/${collection}/`;
    const rkey = existing.slice(prefix.length);

    if (!existing.startsWith(prefix) || !/^[a-zA-Z0-9._~:-]+$/.test(rkey) || rkey === "." || rkey === "..") {
      throw new Error("Invalid post action record.");
    }

    await agent.com.atproto.repo.deleteRecord({ repo, collection, rkey });

    return undefined;
  }

  if (!post.uri || !post.cid) throw new Error("Post reference missing.");

  const { data } = await agent.com.atproto.repo.createRecord({
    repo,
    collection,
    record: {
      $type: collection,
      subject: { uri: post.uri, cid: post.cid },
      createdAt: new Date().toISOString(),
    },
  });

  return data.uri;
}
