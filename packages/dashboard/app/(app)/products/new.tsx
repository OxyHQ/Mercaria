import type { ListingMedia } from '@mercaria/shared-types';
import { useState } from 'react';
import { View, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Head from 'expo-router/head';
import { Trash2, Plus } from 'lucide-react-native';
import type {
  CreateStoreProductInput,
  CreateStoreProductVariantInput,
  ListingOption,
} from '@mercaria/shared-types';
import { Text, toBloomIcon, useColorScheme } from '@mercaria/ui';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Textarea } from '@oxy.so/bloom/textarea';
import { Button } from '@oxy.so/bloom/button';
import { toast } from '@oxy.so/bloom/toast';
import { Screen } from '@/components/shell/Screen';
import { RequireStore } from '@/components/shell/RequireStore';
import { useTranslation } from '@/lib/i18n';
import { useCreateProduct } from '@/lib/hooks/use-products';
import { useActiveStoreContext } from '@/lib/hooks/use-stores';
import { ProductPhotoEditor } from '@/components/products/ProductPhotoEditor';
import { toMinorUnits } from '@/lib/money';

/** A single editable variant row in the builder. */
interface VariantDraft {
  key: string;
  title: string;
  priceMajor: string;
  sku: string;
  available: string;
}

let draftCounter = 0;
function newVariantDraft(): VariantDraft {
  draftCounter += 1;
  return { key: `v${draftCounter}`, title: '', priceMajor: '', sku: '', available: '0' };
}

export default function NewProductScreen() {
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{t('products.new.documentTitle')}</title>
      </Head>
      <RequireStore permission="products:write">
        {(storeId) => <NewProductBody key={storeId} storeId={storeId} />}
      </RequireStore>
    </>
  );
}

function NewProductBody({ storeId }: { storeId: string }) {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors } = useColorScheme();
  const createProduct = useCreateProduct(storeId);
  /**
   * The currency a catalog price is written in is the STORE's (#927).
   *
   * Not FAIR. The catalog stores NATIVE currency, and FAIR is a preferred
   * PRESENTMENT default — a different role. Writing FAIR here priced a EUR
   * store's catalogue in FairCoin at eight decimals instead of two, and it
   * was invisible on this screen because the read used FAIR too.
   */
  const { store } = useActiveStoreContext();

  const [media, setMedia] = useState<ListingMedia[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [vendor, setVendor] = useState('');
  const [optionName, setOptionName] = useState('');
  const [variants, setVariants] = useState<VariantDraft[]>([newVariantDraft()]);

  const updateVariant = (key: string, patch: Partial<VariantDraft>) => {
    setVariants((prev) => prev.map((v) => (v.key === key ? { ...v, ...patch } : v)));
  };

  /**
   * `RequireStore` redirects when no active store resolves, so by the time
   * this body renders the store is present. Reading it through the optional
   * chain keeps that a narrowing rather than a `!` assertion, and the form —
   * and therefore the submit button — does not exist without it.
   */
  const currency = store?.defaultCurrency;

  const submit = () => {
    if (uploadingPhoto || createProduct.isPending) return;
    if (!title.trim()) {
      toast.error(t('products.new.titleRequired'));
      return;
    }
    if (!category.trim()) {
      toast.error(t('products.new.categoryRequired'));
      return;
    }

    // Unreachable while the guard above holds; it is here so the currency
    // can never be `undefined` at a write, rather than quietly becoming FAIR.
    if (!currency) return;

    const builtVariants: CreateStoreProductVariantInput[] = [];
    for (const v of variants) {
      const priceMinor = toMinorUnits(v.priceMajor, currency);
      if (priceMinor === null) {
        toast.error(t('products.new.variantPriceInvalid'));
        return;
      }
      const available = Number.parseInt(v.available || '0', 10);
      builtVariants.push({
        optionValues:
          optionName.trim() && v.title.trim()
            ? [{ name: optionName.trim(), value: v.title.trim() }]
            : [],
        price: { amount: priceMinor, currency },
        ...(v.sku.trim() ? { sku: v.sku.trim() } : {}),
        inventory: { available: Number.isFinite(available) ? Math.max(0, available) : 0 },
      });
    }

    const options: ListingOption[] =
      optionName.trim() && variants.some((v) => v.title.trim())
        ? [
            {
              name: optionName.trim(),
              values: variants.map((v) => v.title.trim()).filter(Boolean),
            },
          ]
        : [];

    const input: CreateStoreProductInput = {
      title: title.trim(),
      description: description.trim(),
      category: category.trim(),
      mediaFileIds: media.map((item) => item.fileId),
      options,
      variants: builtVariants,
      ...(vendor.trim() ? { vendor: vendor.trim() } : {}),
    };

    createProduct.mutate(input, {
      onSuccess: (listing) => {
        toast.success(t('products.new.created'));
        router.replace(`/products/${listing.id}`);
      },
      onError: () => toast.error(t('products.new.createFailed')),
    });
  };

  return (
    <Screen title={t('products.new.title')} subtitle={t('products.new.subtitle')}>
      <View className="gap-5">
        <Field label={t('common.title')}>
          <TextFieldInput
            label={t('common.title')}
            value={title}
            onValueChange={setTitle}
            placeholder={t('products.new.titlePlaceholder')}
          />
        </Field>
        <Textarea
          label={t('common.description')}
          value={description}
          onValueChange={setDescription}
          placeholder={t('products.new.descriptionPlaceholder')}
        />
        <View className="flex-row gap-3">
          <View className="flex-1">
            <Field label={t('products.new.categoryLabel')}>
              <TextFieldInput
                label={t('products.new.categoryLabel')}
                value={category}
                onValueChange={setCategory}
                placeholder={t('products.new.categoryPlaceholder')}
                autoCapitalize="none"
              />
            </Field>
          </View>
          <View className="flex-1">
            <Field label={t('products.new.vendorLabel')}>
              <TextFieldInput
                label={t('products.new.vendorLabel')}
                value={vendor}
                onValueChange={setVendor}
                placeholder={t('products.new.vendorPlaceholder')}
              />
            </Field>
          </View>
        </View>

        <ProductPhotoEditor
          storeId={storeId}
          images={media.filter((item) => item.kind === 'image')}
          media={media}
          onMediaChange={setMedia}
          title={title}
          disabled={createProduct.isPending}
          onBusyChange={setUploadingPhoto}
        />
        <View className="rounded-2xl border border-border bg-surface p-4">
          <Text className="mb-3 text-sm font-semibold text-foreground">
            {t('products.new.optionsHeading')}
          </Text>
          <Field label={t('products.new.optionNameLabel')}>
            <TextFieldInput
              label={t('products.new.optionNameLabel')}
              value={optionName}
              onValueChange={setOptionName}
              placeholder={t('products.new.optionNamePlaceholder')}
            />
          </Field>

          <View className="mt-4 gap-3">
            {variants.map((v, idx) => (
              <View key={v.key} className="rounded-xl border border-border p-3">
                <View className="mb-2 flex-row items-center justify-between">
                  <Text className="text-xs font-semibold text-muted-foreground">
                    {t('products.new.variantIndex', { index: idx + 1 })}
                  </Text>
                  {variants.length > 1 ? (
                    <Pressable
                      onPress={() => setVariants((prev) => prev.filter((x) => x.key !== v.key))}
                      className="active:opacity-70"
                    >
                      <Trash2 size={16} color={colors.mutedForeground} />
                    </Pressable>
                  ) : null}
                </View>
                {optionName.trim() ? (
                  <View className="mb-2">
                    <Field
                      label={t('products.new.optionValueLabel', { option: optionName.trim() })}
                    >
                      <TextFieldInput
                        label={t('products.new.optionValueLabel', { option: optionName.trim() })}
                        value={v.title}
                        onValueChange={(value) => updateVariant(v.key, { title: value })}
                        placeholder={t('products.new.optionValuePlaceholder')}
                      />
                    </Field>
                  </View>
                ) : null}
                <View className="flex-row gap-2">
                  <View className="flex-1">
                    <Field label={t('products.priceLabel')}>
                      <TextFieldInput
                        label={t('products.priceLabel')}
                        value={v.priceMajor}
                        onValueChange={(value) => updateVariant(v.key, { priceMajor: value })}
                        placeholder="0.00"
                        keyboardType="decimal-pad"
                      />
                    </Field>
                  </View>
                  <View className="flex-1">
                    <Field label={t('products.stockLabel')}>
                      <TextFieldInput
                        label={t('products.stockLabel')}
                        value={v.available}
                        onValueChange={(value) => updateVariant(v.key, { available: value })}
                        placeholder="0"
                        keyboardType="number-pad"
                      />
                    </Field>
                  </View>
                </View>
                <View className="mt-2">
                  <Field label={t('products.new.skuLabel')}>
                    <TextFieldInput
                      label={t('products.new.skuLabel')}
                      value={v.sku}
                      onValueChange={(value) => updateVariant(v.key, { sku: value })}
                      placeholder={t('products.new.skuPlaceholder')}
                    />
                  </Field>
                </View>
              </View>
            ))}
          </View>

          <Button
            appearance="outline"
            tone="neutral"
            size="sm"
            style={{ marginTop: 12, alignSelf: 'flex-start' }}
            leadingIcon={toBloomIcon(Plus)}
            onPress={() => setVariants((prev) => [...prev, newVariantDraft()])}
          >
            {t('products.new.addVariant')}
          </Button>
        </View>

        <View className="flex-row gap-3">
          <Button
            appearance="outline"
            tone="neutral"
            style={{ flex: 1 }}
            onPress={() => router.back()}
          >
            {t('common.cancel')}
          </Button>
          <Button
            tone="accent"
            style={{ flex: 1 }}
            onPress={submit}
            disabled={uploadingPhoto || createProduct.isPending}
            loading={createProduct.isPending}
          >
            {t('products.new.submit')}
          </Button>
        </View>
      </View>
    </Screen>
  );
}
