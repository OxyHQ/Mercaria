import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';

/**
 * "Sold out", beside a price that is still shown.
 *
 * One component for every card that prints a `ProductSummary`: the grid card
 * and the home hero's floating cards both render the same DTO, and a card that
 * shows a price for something the product page calls sold out says two
 * different things. `soldOut` is set by the server's single stock rule
 * (`summarizeProduct`), so rendering it is all a surface has to do — and doing
 * it through this component is what keeps two surfaces from wording it twice.
 */
export function SoldOutLabel({ soldOut }: { soldOut: boolean | undefined }) {
  const t = useSharedUiTranslation();
  if (soldOut !== true) return null;
  return (
    <Text className="text-xs font-semibold text-muted-foreground">{t('ui.purchase.soldOut')}</Text>
  );
}
