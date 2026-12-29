import { LAUNCH_AGENT_PATH } from "./CompanionHost.ts";
import { LAUNCH_AGENT_LABEL } from "./LaunchControl.ts";

const escapeXml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unescapeXml = (value: string) =>
  value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export const renderLaunchAgent = (input: {
  readonly nodePath: string;
  readonly bundle: string;
  /** Null for the default T3 home. */
  readonly t3Home: string | null;
}): string => {
  const string = (value: string) => `<string>${escapeXml(value)}</string>`;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `  <key>Label</key>`,
    `  ${string(LAUNCH_AGENT_LABEL)}`,
    `  <key>ProgramArguments</key>`,
    `  <array>`,
    ...[input.nodePath, input.bundle, "serve"].map((argument) => `    ${string(argument)}`),
    `  </array>`,
    `  <key>EnvironmentVariables</key>`,
    `  <dict>`,
    `    <key>PATH</key>`,
    `    ${string(LAUNCH_AGENT_PATH)}`,
    ...(input.t3Home === null ? [] : [`    <key>T3CODE_HOME</key>`, `    ${string(input.t3Home)}`]),
    `  </dict>`,
    `  <key>RunAtLoad</key>`,
    `  <true/>`,
    `  <key>KeepAlive</key>`,
    `  <dict>`,
    `    <key>SuccessfulExit</key>`,
    `    <false/>`,
    `  </dict>`,
    `  <key>ThrottleInterval</key>`,
    `  <integer>10</integer>`,
    `  <key>LimitLoadToSessionType</key>`,
    `  <string>Aqua</string>`,
    `</dict>`,
    `</plist>`,
    ``,
  ].join("\n");
};

const LABEL = /<key>Label<\/key>\s*<string>([^<]*)<\/string>/u;
const PROGRAM = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/u;

export const isOurLaunchAgent = (plist: string) => LABEL.exec(plist)?.[1] === LAUNCH_AGENT_LABEL;

const argumentAt = (plist: string, index: number): string | null => {
  const program = PROGRAM.exec(plist)?.[1] ?? "";
  const text = [...program.matchAll(/<string>([^<]*)<\/string>/gu)][index]?.[1];
  return text === undefined ? null : unescapeXml(text);
};

export const launchAgentNode = (plist: string) => argumentAt(plist, 0);
export const launchAgentBundle = (plist: string) => argumentAt(plist, 1);
