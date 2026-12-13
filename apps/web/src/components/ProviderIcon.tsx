// Git provider glyphs and names in one place — ImportDialog and Settings
// used to keep their own copies of this map.

import { IconGitea, IconGithub, IconGitlab } from './icons';

const PROVIDER_ICON: Record<string, typeof IconGithub> = {
  github: IconGithub,
  gitlab: IconGitlab,
  gitea: IconGitea,
};

export const PROVIDER_LABEL: Record<string, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea',
};

/** Falls back to the GitHub mark for an unknown provider id. */
export function ProviderIcon({ provider }: { provider: string }) {
  const Icon = PROVIDER_ICON[provider] ?? IconGithub;
  return <Icon />;
}
