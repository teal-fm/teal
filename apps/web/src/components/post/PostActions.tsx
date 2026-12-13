import { Heart, Repeat2 } from "lucide-react";
import type { SocialPostView } from "@teal/client/teal/api";
import { usePostAction, useViewerDid } from "@teal/client/teal/queries";
import { cn } from "@teal/client/utils";
import { useGo } from "~/ds";

export function PostActions({ post, reply = false }: { post: SocialPostView; reply?: boolean }) {
  const viewer = useViewerDid();
  const go = useGo();
  const update = usePostAction();

  const actions = [
    { action: "like", label: post.viewerLike ? "Unlike" : "Like", icon: Heart, active: !!post.viewerLike, count: post.likeCount },
    {
      action: "repost",
      label: post.viewerRepost ? "Undo repost" : "Repost",
      icon: Repeat2,
      active: !!post.viewerRepost,
      count: post.repostCount,
    },
  ] as const;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {actions.map(({ action, label, icon: Glyph, active, count }) =>
        reply && action === "repost" ? null : (
          <button
            key={action}
            type="button"
            aria-pressed={active}
            aria-label={`${label} · ${count}`}
            title={label}
            disabled={update.isPending}
            aria-busy={update.isPending && update.variables.action === action}
            onClick={() => (viewer ? update.mutate({ post, action }) : void go("/auth/login"))}
            className={cn(
              "flex h-9 min-w-10 items-center justify-center gap-1.5 rounded-full px-2 text-sm tabular-nums transition-colors hover:bg-fill active:scale-95 disabled:opacity-50",
              active ? (action === "like" ? "text-destructive" : "text-tint") : "text-ink-2",
            )}
          >
            <Glyph size={19} fill={action === "like" && active ? "currentColor" : "none"} aria-hidden />
            {count || ""}
          </button>
        ),
      )}
      {update.isError ? (
        <span role="alert" className="text-xs text-destructive">
          Couldn’t save. Try again.
        </span>
      ) : null}
    </div>
  );
}
