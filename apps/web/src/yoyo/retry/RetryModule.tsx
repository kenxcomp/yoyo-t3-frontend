import type { TargetModuleProps } from "../target/targetContext";
import { ModuleFrame, ModuleTitle } from "../ui/ModuleFrame";

export function RetryModule(_props: TargetModuleProps) {
  return (
    <ModuleFrame place="">
      <ModuleTitle>{null}</ModuleTitle>
    </ModuleFrame>
  );
}
