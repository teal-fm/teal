import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { rememberPost } from "@teal/client/teal/queries";
import { postHrefFromUri } from "@teal/client/teal/routes";
import { Glass, Screen, useGo } from "~/ds";
import { Composer } from "~/components/compose/Composer";

export const Route = createFileRoute("/compose")({
  head: () => ({ meta: [{ title: "Post a song · Teal" }] }),
  component: Compose,
});

/** Post a song: choose what you're hearing and say something about it. */
function Compose() {
  const client = useQueryClient();
  const go = useGo();

  return (
    <Screen title="Post a song" back>
      <Glass strong className="p-4">
        <Composer
          chooseTrack
          onPublished={(post) => {
            rememberPost(client, post.authorDid, post);
            void go(postHrefFromUri(post.uri) ?? "/community", { replace: true });
          }}
        />
      </Glass>
    </Screen>
  );
}
