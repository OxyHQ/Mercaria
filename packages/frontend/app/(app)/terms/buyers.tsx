import { LegalDocumentPage } from '@/components/legal/LegalDocumentPage';

/** `/terms/buyers` — the Mercaria Buyer Terms, public and unauthenticated. */
export default function BuyerTermsScreen() {
  return <LegalDocumentPage id="buyer-terms" path="/terms/buyers" />;
}
