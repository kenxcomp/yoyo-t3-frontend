import { CandidateGlyph, CandidateState, useCandidateName } from "./CandidateLane";
import { Fork } from "./Fork";
import type { SessionPageProps } from "./RetryModule";

/** Every model of a retry with its state, while there is nothing to choose. */
export function Candidates(props: SessionPageProps) {
  const { candidates } = props.session;
  const nameOf = useCandidateName(props.session, props);
  return (
    <Fork
      branches={candidates.map(({ status }) =>
        status === "running" ? "running" : status === "completed" ? "on" : "off",
      )}
    >
      <ul>
        {candidates.map((candidate) => (
          <li key={candidate.candidateId} data-yoyo="lane">
            <CandidateGlyph status={candidate.status} />
            <span>{nameOf(candidate)}</span>
            <small>
              <CandidateState status={candidate.status} />
            </small>
          </li>
        ))}
      </ul>
    </Fork>
  );
}
