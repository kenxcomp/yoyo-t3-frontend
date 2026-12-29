import { T, useGT } from "gt-react";

import { StatePage } from "./StatePage";

export function StartingState() {
  const gt = useGT();
  return (
    <>
      <StatePage line="quiet" />
      <p role="status" aria-label={gt`Connecting`} className="sr-only">
        <T>Connecting</T>
      </p>
    </>
  );
}

export function ConnectingState() {
  return <StatePage line="running" title={<T>Connecting</T>} />;
}
