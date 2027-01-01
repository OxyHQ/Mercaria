/**
 * Copy keys for the trader / private-seller disclosure (DSA Art. 30-31; Omnibus
 * Directive). KEYS, never sentences: a module-scope `const` is evaluated before the
 * locale store rehydrates, and the guard reads every leaf as a literal.
 *
 * The private-seller notice is a legal statement about the buyer's rights, so it is
 * one key with one wording everywhere it appears (listing page, checkout) rather
 * than a sentence each screen composes.
 */
import type { SellerLegalType } from '@mercaria/shared-types';

/** The badge text for each declared type. A `Record`, so a new type fails `tsc` here. */
export const SELLER_TYPE_LABEL_KEYS: Readonly<Record<SellerLegalType, string>> = {
  trader: 'ui.sellerType.trader',
  private: 'ui.sellerType.private',
};

/** The screen-reader sentence: the type, named, so it does not rely on the badge alone. */
export const SELLER_TYPE_A11Y_KEY = 'ui.sellerType.a11y';

/** The notice shown beside the buy button of a private seller's offer. */
export const PRIVATE_SELLER_NOTICE_KEY = 'ui.sellerType.privateNotice';
export const PRIVATE_SELLER_NOTICE_LINK_KEY = 'ui.sellerType.privateNoticeLink';

export const TRADER_IDENTITY_KEYS = {
  heading: 'ui.traderIdentity.heading',
  legalName: 'ui.traderIdentity.legalName',
  tradeName: 'ui.traderIdentity.tradeName',
  address: 'ui.traderIdentity.address',
  phone: 'ui.traderIdentity.phone',
  email: 'ui.traderIdentity.email',
  register: 'ui.traderIdentity.register',
  registerEntry: 'ui.traderIdentity.registerEntry',
  noRegister: 'ui.traderIdentity.noRegister',
  safetyHeading: 'ui.traderIdentity.safetyHeading',
  manufacturer: 'ui.traderIdentity.manufacturer',
  manufacturerContact: 'ui.traderIdentity.manufacturerContact',
  euResponsiblePerson: 'ui.traderIdentity.euResponsiblePerson',
  warnings: 'ui.traderIdentity.warnings',
  safetyInformation: 'ui.traderIdentity.safetyInformation',
  identifiers: 'ui.traderIdentity.identifiers',
} as const;
