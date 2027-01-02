import { isolateBidi } from '@mercaria/shared-types';

/**
 * Where a `/search` page is, in the words the shopper reads in its heading.
 *
 * The page used to say "Searching for “iphone”" from the SERVER's paraphrase
 * line, in English, for as long as the page was open — including after it was
 * showing its one result — because that line is composed when the interpretation
 * lands and nothing ever revises it. The heading is the page's own statement of
 * progress, derived from the request that is actually in flight.
 */
export type SearchPhase =
  /** Nothing has been asked for: no query in the URL. */
  | 'idle'
  /** The search has been asked for and has not answered. */
  | 'searching'
  /** It answered with at least one result. */
  | 'results'
  /** It answered, and nothing matched. */
  | 'empty'
  /** It failed (the canonical surface is not rolled out, or the request broke). */
  | 'failed';

/** The slice of the results query the phase is read from. */
export interface SearchPhaseInput {
  readonly term: string;
  readonly isError: boolean;
  /** `undefined` until the search has answered for THIS term and filters. */
  readonly resultCount: number | undefined;
}

/**
 * The phase of the results request for the term being searched.
 *
 * An answer wins over everything else: a search that has results is finished,
 * whatever the interpretation beside it is still doing, and a failure is final
 * for that request (it is not retried, so it cannot be "still searching").
 */
export function searchPhase(input: SearchPhaseInput): SearchPhase {
  if (input.term.trim().length === 0) return 'idle';
  if (input.resultCount !== undefined) return input.resultCount > 0 ? 'results' : 'empty';
  return input.isError ? 'failed' : 'searching';
}

/** The locale key of a phase's heading (`idle` has none: the page says "Search"). */
export const SEARCH_HEADING_KEYS = {
  searching: 'search.heading.searching',
  results: 'search.heading.results',
  empty: 'search.heading.empty',
  failed: 'search.heading.failed',
} as const satisfies Record<Exclude<SearchPhase, 'idle'>, string>;

/**
 * The query as it goes into a sentence: isolated, so a query in another script
 * (Arabic inside an English sentence, Latin inside an Arabic one) cannot pull the
 * quotation marks and the rest of the sentence out of order.
 */
export function headingQuery(term: string): string {
  return isolateBidi(term.trim());
}

/**
 * The server's own "you searched for …" line. The page's heading now says it, in
 * the shopper's language and with the request's real state, so the card does not
 * say it a second time (as a progressive sentence that never stops being true).
 *
 * This is the `subjectId` `composeParaphrase` gives that line
 * (`backend/src/services/search-intent/paraphrase.ts`); a test holds the two
 * together.
 */
export const SEARCH_TEXT_SUBJECT_ID = 'search-text';
