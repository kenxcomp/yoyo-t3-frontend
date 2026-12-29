import type { AdoptionPreview } from "@t3tools/yoyo-link/retry";
import { Plural, T, useGT, Var } from "gt-react";

import { ConfirmSlab } from "../ui/ConfirmSlab";
import { StatusText } from "../ui/ModuleFrame";
import { Switch } from "../ui/Switch";
import type { Adopting } from "./useAdoption";

/** What an adoption step will do, in the numbers of its preview. */
export function AdoptionSlab({ adopting }: { readonly adopting: Adopting }) {
  const gt = useGT();
  const { look } = adopting;
  if (look === null) return null;
  const { params, prepared, note } = look;
  const isAdoption = params.kind === "adopt";
  const keeps = params.keepOthers !== false;
  const hasOthers = isAdoption && (prepared === null || prepared.preview.others.length > 0);
  return (
    <>
      {note === null ? null : (
        <StatusText>
          <p>
            {note === "unconfirmed" ? (
              <T>A minute has passed. Confirm once more.</T>
            ) : (
              <T>The code or the result has changed. Look at it again.</T>
            )}
          </p>
        </StatusText>
      )}
      <ConfirmSlab
        label={gt`What will happen`}
        text={
          <>
            {prepared === null ? (
              <p>
                <T context="the page asks what an adoption would do">Checking…</T>
              </p>
            ) : (
              <Preview preview={prepared.preview} />
            )}
            {isAdoption && !keeps ? (
              <p>
                <T>The others are saved first, then their copies are removed.</T>
              </p>
            ) : null}
          </>
        }
        choice={
          hasOthers ? (
            <Switch checked={keeps} disabled={!adopting.canConfirm} onChange={adopting.keepOthers}>
              <T>Keep the others</T>
            </Switch>
          ) : null
        }
        back={<T context="Yoyo page: button that leads to the page before">Back</T>}
        confirm={
          isAdoption ? (
            <T>Merge into the current code</T>
          ) : (
            <T context="Yoyo page: button that confirms an answer">Confirm</T>
          )
        }
        canConfirm={adopting.canConfirm}
        onBack={adopting.back}
        onConfirm={adopting.confirm}
      />
    </>
  );
}

function Preview({ preview }: { readonly preview: AdoptionPreview }) {
  const gt = useGT();
  const { kind, files, destination, candidateEdited } = preview;
  const { dirtyCount } = destination;
  const added = preview.added ?? 0;
  const removed = preview.removed ?? 0;
  const branch =
    destination.branch ?? gt({ context: "instead of the name of a branch" })`the current code`;
  const merges = kind === "adopt" || kind === "resume";
  const count = files ?? 0;
  return (
    <>
      {files === null ? (
        <p>{branch}</p>
      ) : merges ? (
        <p>
          <T>
            <Plural
              n={count}
              one={
                <>
                  Merges 1 file (+<Var name="added">{added}</Var> −
                  <Var name="removed">{removed}</Var>) into <Var name="branch">{branch}</Var>.
                </>
              }
            >
              Merges <Var name="count">{count}</Var> files (+<Var name="added">{added}</Var> −
              <Var name="removed">{removed}</Var>) into <Var name="branch">{branch}</Var>.
            </Plural>
          </T>
        </p>
      ) : (
        <p>{gt`${{ branch }}, files: ${{ files }} (+${{ added }} −${{ removed }})`}</p>
      )}
      {merges && dirtyCount > 0 ? (
        <p>
          <T>
            <Plural
              n={dirtyCount}
              one={
                <>1 file there is not committed. It stays. If it doesn't fit, nothing is changed.</>
              }
            >
              <Var>{dirtyCount}</Var> files there are not committed. They stay. If it doesn't fit,
              nothing is changed.
            </Plural>
          </T>
        </p>
      ) : null}
      {merges && candidateEdited === true ? (
        <p>
          <T>This result was changed later. Those changes are not included.</T>
        </p>
      ) : null}
    </>
  );
}
