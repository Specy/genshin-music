/**
 * An author's profile, worked out apart from its pages (the interface study, 3.11 and 3.16; the
 * decision that an author is named in public by the profile's own ID and handle): the address of a
 * profile, the services a link names and the address the App builds for each, what the App checks
 * before a change is sent, the change itself, and which field each refusal of the service is about.
 */
import { t } from '$i18n/binding.svelte';
import {
  HANDLE_PATTERN,
  LINK_NAME_PATTERNS,
  LINK_SERVICES,
  PROFILE_DESCRIPTION_MAX,
  PROFILE_LINKS_MAX,
  PROFILE_NAME_MAX,
  type LinkService,
  type MusicError,
  type OwnProfile,
  type ProfileChange,
  type ProfileLink,
  type ProfilePicture,
} from './contract';
import { HANDLE_RULES_MESSAGE, messageOf, musicText } from './messages';

/** A profile's public ID, as the Contract's ProfileId takes one. */
const PROFILE_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** The ID an address names, or null for none the service could know. */
export function readProfileId(value: string | null): string | null {
  return value !== null && PROFILE_ID.test(value) ? value : null;
}

/** The address of an author's profile; the library's row builds the same one (authorPageOf). */
export function profilePageOf(id: string): string {
  return `/library/author?id=${encodeURIComponent(id)}`;
}

interface LinkSite {
  /** What comes before the name in the address, shown beside the name's input. */
  readonly prefix: string;
  /** What the person types there, which says the input's placeholder. */
  readonly kind: 'handle' | 'number' | 'invite';
}

/** Each service's address for a name, built by the App: the person types only the name. */
export const LINK_SITES = {
  youtube: { prefix: 'youtube.com/@', kind: 'handle' },
  bilibili: { prefix: 'space.bilibili.com/', kind: 'number' },
  discord: { prefix: 'discord.gg/', kind: 'invite' },
  x: { prefix: 'x.com/', kind: 'handle' },
  tiktok: { prefix: 'tiktok.com/@', kind: 'handle' },
  twitch: { prefix: 'twitch.tv/', kind: 'handle' },
  weibo: { prefix: 'weibo.com/u/', kind: 'number' },
  niconico: { prefix: 'nicovideo.jp/user/', kind: 'number' },
  pixiv: { prefix: 'pixiv.net/users/', kind: 'number' },
  instagram: { prefix: 'instagram.com/', kind: 'handle' },
  soundcloud: { prefix: 'soundcloud.com/', kind: 'handle' },
} as const satisfies Readonly<Record<LinkService, LinkSite>>;

/**
 * Whether `name` is a name at `service`: in the Contract's shape for it, and neither only dots nor
 * holding a segment of dots, which the address would read as "this folder" or "the one above" and
 * collapse to the site's front page (Instagram's shape allows "." and "..").
 */
export function isLinkName(service: LinkService, name: string): boolean {
  return (
    LINK_NAME_PATTERNS[service].test(name) &&
    !name.split('/').some((segment) => /^\.+$/.test(segment))
  );
}

/**
 * The address of a link, or null for a name that is not one at its service (isLinkName): an
 * address is built only from a name the Contract allows, which holds nothing but letters, digits
 * and a few marks.
 */
export function linkAddress(link: ProfileLink): string | null {
  if (!isLinkName(link.service, link.name)) return null;
  return `https://${LINK_SITES[link.service].prefix}${link.name}`;
}

/** A service's name, as the person's language writes it. */
export function serviceName(service: LinkService): string {
  return t(`profile:service.${service}`);
}

/** A name typed for a link, as it is sent: trimmed, without the @ a handle is often written with. */
export function linkNameOf(typed: string): string {
  return typed.trim().replace(/^@/, '');
}

/**
 * A description as it is saved: the service trims it (its PlainText). The count of what is left,
 * the preview, the App's checks and the change all read this, so that they read the same text.
 */
export function descriptionOf(typed: string): string {
  return typed.trim();
}

/** A handle as it is sent: trimmed, without an @ typed before it, in lower case as the service takes it. */
export function handleOf(typed: string): string {
  return typed.trim().replace(/^@/, '').toLowerCase();
}

/** A link as the editing page holds it: `key` names its row while its service changes. */
export interface FormLink {
  readonly key: number;
  readonly service: LinkService;
  readonly name: string;
}

/** What the editing page holds while the person types. */
export interface ProfileForm {
  /** '' while the profile follows the Account's name. */
  readonly name: string;
  /** '' while the profile has none, before it is first made public. */
  readonly handle: string;
  readonly picture: ProfilePicture | null;
  readonly description: string;
  readonly links: readonly FormLink[];
}

export function formOf(profile: OwnProfile): ProfileForm {
  return {
    name: profile.name ?? '',
    handle: profile.handle ?? '',
    picture: profile.picture,
    description: profile.description ?? '',
    links: profile.links.map((link, key) => ({ key, service: link.service, name: link.name })),
  };
}

/** A service no link of the form uses yet, the first in the Contract's order; null when all are used. */
export function unusedService(form: ProfileForm): LinkService | null {
  return (
    LINK_SERVICES.find((service) => !form.links.some((link) => link.service === service)) ?? null
  );
}

/** Whether a link can be added: under the most a profile has, and a service left. */
export function canAddLink(form: ProfileForm): boolean {
  return form.links.length < PROFILE_LINKS_MAX && unusedService(form) !== null;
}

/**
 * What a description cannot hold, as the Contract's own rules for one say (its text.ts,
 * readsAsOutside): a markdown image or link, a link's definition, a tag, an address with a scheme
 * or `www.`, or a name under a top-level domain. The App checks only these, so as to say it under
 * the field; the service applies the whole rule, and its automatic check of text, when it is saved.
 */
const OUTSIDE = [
  /!\[/,
  /\]\(|\]\[/,
  /\[[^\]]*\]\s*:/,
  /<\s*[a-z!?/]/,
  /[a-z][a-z0-9+.-]*:\/\//,
  /(?:^|[^a-z0-9])www\./,
  /(?:^|[^\p{L}\p{N}-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:[a-z]{2,63}|xn--[a-z0-9-]+)(?![\p{L}\p{N}-])/u,
] as const;

export function holdsOutside(description: string): boolean {
  const plain = description.normalize('NFKC').toLowerCase();
  return OUTSIDE.some((pattern) => pattern.test(plain));
}

/** Why a field cannot be saved as it is: the App's own checks, then the service's answers. */
export type ProfileProblem =
  | { readonly field: 'name'; readonly kind: 'too-long' | 'refused' }
  | {
      readonly field: 'handle';
      readonly kind: 'rules' | 'taken' | 'reserved';
    }
  | { readonly field: 'handle'; readonly kind: 'changed-recently'; readonly changeAfter: Date }
  | { readonly field: 'description'; readonly kind: 'too-long' | 'outside' | 'refused' }
  | { readonly field: 'link'; readonly index: number; readonly kind: 'empty' | 'shape' }
  | { readonly field: 'save'; readonly kind: 'check-unavailable' };

/** What the App can tell before sending, field by field, in the order of the page. */
export function formProblems(form: ProfileForm): ProfileProblem[] {
  const problems: ProfileProblem[] = [];
  if (form.name.trim().length > PROFILE_NAME_MAX)
    problems.push({ field: 'name', kind: 'too-long' });
  const handle = handleOf(form.handle);
  if (handle !== '' && !HANDLE_PATTERN.test(handle))
    problems.push({ field: 'handle', kind: 'rules' });
  const description = descriptionOf(form.description);
  if (description.length > PROFILE_DESCRIPTION_MAX)
    problems.push({ field: 'description', kind: 'too-long' });
  else if (holdsOutside(description)) problems.push({ field: 'description', kind: 'outside' });
  for (const [index, link] of form.links.entries()) {
    const name = linkNameOf(link.name);
    if (name === '') problems.push({ field: 'link', index, kind: 'empty' });
    else if (!isLinkName(link.service, name))
      problems.push({ field: 'link', index, kind: 'shape' });
  }
  return problems;
}

/**
 * The change that saves `form` over `saved`, the profile the form started from: only what differs, a name or a description emptied
 * cleared (a name cleared follows the Account's again), a handle left empty not sent (the service
 * makes one), and the links whole when any differs. An empty change is still a change: it makes the
 * profile public.
 */
export function changeOf(saved: OwnProfile, form: ProfileForm): ProfileChange {
  const name = form.name.trim() === '' ? null : form.name.trim();
  const handle = handleOf(form.handle);
  const typedDescription = descriptionOf(form.description);
  const description = typedDescription === '' ? null : typedDescription;
  const links = form.links.map((link) => ({ service: link.service, name: linkNameOf(link.name) }));
  const sameLinks =
    links.length === saved.links.length &&
    links.every(
      (link, index) =>
        link.service === saved.links[index]?.service && link.name === saved.links[index]?.name
    );
  return {
    ...(name !== saved.name && { name }),
    ...(handle !== '' && handle !== saved.handle && { handle }),
    ...(form.picture !== saved.picture && { picture: form.picture }),
    ...(description !== saved.description && { description }),
    ...(!sameLinks && { links }),
  };
}

/** Whether the form differs from the profile it started from. */
export function changed(saved: OwnProfile, form: ProfileForm): boolean {
  return Object.keys(changeOf(saved, form)).length > 0;
}

/**
 * The fields a refusal of the service is about, or null for one that is not about a field and is
 * said as any other answer is (a limit, no answer, a sign-in that ended).
 */
export function refusalProblems(error: MusicError): ProfileProblem[] | null {
  switch (error.code) {
    case 'TEXT_REFUSED':
      return error.fields.flatMap((field): ProfileProblem[] =>
        field === 'name' || field === 'description' ? [{ field, kind: 'refused' }] : []
      );
    case 'TEXT_CHECK_UNAVAILABLE':
      return [{ field: 'save', kind: 'check-unavailable' }];
    case 'HANDLE_TAKEN':
      return [{ field: 'handle', kind: 'taken' }];
    case 'HANDLE_RESERVED':
      return [{ field: 'handle', kind: 'reserved' }];
    case 'HANDLE_CHANGED_RECENTLY':
      return [{ field: 'handle', kind: 'changed-recently', changeAfter: error.changeAfter }];
    default:
      return null;
  }
}

/** What a problem says, under its field, in the App's language. */
export function problemText(problem: ProfileProblem, locale?: string): string {
  switch (problem.field) {
    case 'name':
      return problem.kind === 'too-long'
        ? t('profile:name_too_long', { max: PROFILE_NAME_MAX })
        : musicText({ key: 'profile_text_refused' });
    case 'handle':
      if (problem.kind === 'changed-recently')
        return musicText(
          messageOf(
            { code: 'HANDLE_CHANGED_RECENTLY', changeAfter: problem.changeAfter },
            { locale }
          ) ?? { key: 'no_answer' }
        );
      if (problem.kind === 'rules') return musicText(HANDLE_RULES_MESSAGE);
      return musicText({ key: problem.kind === 'taken' ? 'handle_taken' : 'handle_reserved' });
    case 'description':
      if (problem.kind === 'too-long')
        return t('profile:description_too_long', { max: PROFILE_DESCRIPTION_MAX });
      if (problem.kind === 'outside') return t('profile:description_outside');
      return musicText({ key: 'profile_text_refused' });
    case 'link':
      return problem.kind === 'empty' ? t('profile:link_empty') : t('profile:link_shape');
    case 'save':
      return musicText({ key: 'profile_check_unavailable' });
  }
}

/** A mark the description's buttons insert. */
export type DescriptionMark = 'bold' | 'italic' | 'heading' | 'list' | 'quote';

const LINE_MARKS = { heading: '## ', list: '- ', quote: '> ' } as const;
const WRAP_MARKS = { bold: '**', italic: '*' } as const;

/**
 * Puts `mark` in `text` at the selection from `start` to `end`: around it for emphasis, with the
 * caret between the two marks when nothing is selected; at the start of each line it touches for a
 * heading, a list or a quote. Answers the text and the selection to restore.
 */
export function withMark(
  text: string,
  start: number,
  end: number,
  mark: DescriptionMark
): { readonly text: string; readonly start: number; readonly end: number } {
  if (mark === 'bold' || mark === 'italic') {
    const wrap = WRAP_MARKS[mark];
    return {
      text: text.slice(0, start) + wrap + text.slice(start, end) + wrap + text.slice(end),
      start: start + wrap.length,
      end: end + wrap.length,
    };
  }
  const prefix = LINE_MARKS[mark];
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lines = text.slice(lineStart, end).split('\n');
  const marked = lines.map((line) => prefix + line).join('\n');
  return {
    text: text.slice(0, lineStart) + marked + text.slice(end),
    start: start + prefix.length,
    end: end + prefix.length * lines.length,
  };
}
