import { T, useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { useSearchableSetting } from "~/components/settings/settingsSearch";
import { Button } from "~/components/ui/button";
import { YOYO_LICENSE_URL, YOYO_REPOSITORY_URL } from "./brand";

/** Who makes this frontend, as TRADEMARK.md asks of every fork that is published. */
export function AboutYoyo() {
  const setting = useSearchableSetting();
  const gt = useGT();
  return (
    <SettingsSection id="about-frontend" title={gt`This frontend`}>
      <SettingsRow
        {...setting("unofficial-frontend")}
        description={gt`Yoyo is an unofficial frontend for T3 Code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.`}
        control={
          <div className="flex items-center gap-2">
            <Button
              render={<a href={YOYO_REPOSITORY_URL} target="_blank" rel="noreferrer noopener" />}
              size="sm"
              variant="outline"
            >
              <T>Source code</T>
              <ExternalLinkIcon aria-hidden />
            </Button>
            <Button
              render={<a href={YOYO_LICENSE_URL} target="_blank" rel="noreferrer noopener" />}
              size="sm"
              variant="outline"
            >
              <T context="noun, the license of the source code">License</T>
              <ExternalLinkIcon aria-hidden />
            </Button>
          </div>
        }
      />
    </SettingsSection>
  );
}
