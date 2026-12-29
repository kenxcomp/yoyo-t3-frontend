import { T, useGT } from "gt-react";

import { StateActions } from "../states/StatePage";
import { Details } from "../ui/Details";
import { ModuleTitle } from "../ui/ModuleFrame";
import { YoyoButton } from "../ui/YoyoButton";
import type { ReviewPageProps } from "./ReviewModule";
import { BackToReview, ReviewPlace } from "./ReviewPlace";
import type { MineItem } from "./reviewView";

/** What autonomous mode has left to the user. It is answered in its conversation. */
export function MinePage(props: ReviewPageProps) {
  const { mine } = props.review;
  const [only] = mine;
  const isOne = mine.length === 1 && only !== undefined;
  return (
    <>
      <div data-yoyo="frame-top enter">
        <BackToReview {...props} />
        <ReviewPlace {...props} isBelow />
        <ModuleTitle>{isOne ? only.title : <T>Only you can handle these</T>}</ModuleTitle>
      </div>
      {isOne ? (
        <MineBody {...props} item={only} isPrimary />
      ) : (
        mine.map((item) => (
          <section key={item.key} data-yoyo="mine">
            <h2>{item.title}</h2>
            <MineBody {...props} item={item} />
          </section>
        ))
      )}
    </>
  );
}

function MineBody(
  props: ReviewPageProps & { readonly item: MineItem; readonly isPrimary?: boolean },
) {
  const gt = useGT();
  const { item, actions } = props;
  const thread = item.conversation;
  return (
    <div data-yoyo="mine-body">
      {item.lead === "" ? null : <p data-yoyo="lead">{item.lead}</p>}
      {thread === null ? null : (
        <StateActions>
          <YoyoButton
            look={props.isPrimary === true ? "primary" : "ghost"}
            onClick={() => actions.openConversation({ thread })}
          >
            <T>Open conversation</T>
          </YoyoButton>
        </StateActions>
      )}
      {item.why === "" && item.options.length === 0 ? null : (
        <Details summary={gt`Why it can't be done for you`}>
          {item.why === "" ? null : <p data-yoyo="written">{item.why}</p>}
          {item.options.length === 0 ? null : (
            <ul>
              {item.options.map((option, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- two options can have the same text
                <li key={index}>{option}</li>
              ))}
            </ul>
          )}
        </Details>
      )}
    </div>
  );
}
