import { useState } from 'react';
import { View, Pressable } from 'react-native';
import { Link, useRouter } from 'expo-router';
import Head from 'expo-router/head';
import { ChevronLeft, ChevronRight, Plus, Trash2, MapPin } from 'lucide-react-native';
import type { Location, LocationType } from '@mercaria/shared-types';
import { Text, useColorScheme, toBloomIcon } from '@mercaria/ui';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Button } from '@oxy.so/bloom/button';
import { Dialog, useDialogControl, type DialogControlProps } from '@oxy.so/bloom/dialog';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';
import { toast } from '@oxy.so/bloom/toast';
import { Screen, ScreenLoading, ScreenMessage } from '@/components/shell/Screen';
import { RequireStore } from '@/components/shell/RequireStore';
import { useTranslation } from '@/lib/i18n';
import {
  useLocations,
  useCreateLocation,
  useDeleteLocation,
} from '@/lib/hooks/use-tax-and-locations';

const TYPES: LocationType[] = ['warehouse', 'retail', 'pop_up', 'virtual'];

/**
 * Display label per location type (#398).
 *
 * A KEY per type rather than the word itself: this map is evaluated at import,
 * before the locale store has rehydrated, and `LocationType` is a wire
 * identifier that must keep reaching the API verbatim. It also replaces the old
 * `type.replace("_", " ")` prettifier, which was English word-splitting applied
 * to an enum.
 */
const LOCATION_TYPE_LABEL_KEYS: Record<LocationType, string> = {
  warehouse: 'settings.locations.types.warehouse',
  retail: 'settings.locations.types.retail',
  pop_up: 'settings.locations.types.popUp',
  virtual: 'settings.locations.types.virtual',
};

export default function LocationsScreen() {
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{t('settings.locations.documentTitle')}</title>
      </Head>
      <RequireStore permission="locations:write">
        {(storeId) => <LocationsBody storeId={storeId} />}
      </RequireStore>
    </>
  );
}

function LocationsBody({ storeId }: { storeId: string }) {
  const router = useRouter();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { data, isPending, isError } = useLocations(storeId);
  const deleteLocation = useDeleteLocation(storeId);
  const createControl = useDialogControl();

  const back = (
    <View className="flex-row items-center gap-2">
      <Pressable
        onPress={() => router.back()}
        className="h-9 flex-row items-center gap-1 rounded-lg border border-border px-3 active:opacity-70"
      >
        <ChevronLeft size={16} color={colors.foreground} />
        <Text className="text-sm font-medium text-foreground">{t('common.back')}</Text>
      </Pressable>
      <Button tone="accent" leadingIcon={toBloomIcon(Plus)} onPress={() => createControl.open()}>
        {t('common.new')}
      </Button>
    </View>
  );

  return (
    <Screen
      title={t('settings.locations.title')}
      subtitle={t('settings.locations.subtitle')}
      action={back}
    >
      {isPending ? (
        <ScreenLoading />
      ) : isError ? (
        <ScreenMessage
          title={t('settings.locations.loadFailed')}
          body={t('common.pleaseTryAgain')}
        />
      ) : (
        <View className="gap-2">
          {data?.map((location) => (
            <LocationRow
              key={location.id}
              location={location}
              onDelete={() =>
                deleteLocation.mutate(location.id, {
                  onSuccess: () => toast.success(t('settings.locations.deleted')),
                  onError: () => toast.error(t('settings.locations.deleteFailed')),
                })
              }
            />
          ))}
        </View>
      )}

      <CreateLocationDialog storeId={storeId} control={createControl} />
    </Screen>
  );
}

/**
 * One location, opening its editor (ADR 0013): the GoWay place it trades from,
 * its claim, its hours and its commerce terms. The flag says whether it has a
 * place yet — a location with none can never be found by a shopper.
 */
function LocationRow({ location, onDelete }: { location: Location; onDelete: () => void }) {
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-3 rounded-2xl border border-border bg-surface p-3">
      <Link href={{ pathname: '/settings/locations/[id]', params: { id: location.id } }} asChild>
        <Pressable
          accessibilityLabel={location.name}
          className="min-w-0 flex-1 flex-row items-center gap-3 rounded-lg active:opacity-70"
        >
          <View className="h-10 w-10 items-center justify-center rounded-xl bg-muted">
            <MapPin size={18} color={colors.mutedForeground} />
          </View>
          <View className="flex-1">
            <Text className="text-sm font-semibold text-foreground">{location.name}</Text>
            {/*
              Each flag key carries its own " · " separator, so a translator sees the
              whole visible fragment rather than a word torn off a punctuation mark.
            */}
            <Text className="text-xs capitalize text-muted-foreground">
              {t(LOCATION_TYPE_LABEL_KEYS[location.type])}
              {location.isDefault ? t('settings.locations.defaultFlag') : ''}
              {location.isActive ? '' : t('settings.locations.inactiveFlag')}
              {location.goWayPlaceId
                ? t('settings.locations.placeFlag')
                : t('settings.locations.noPlaceFlag')}
            </Text>
          </View>
          <ChevronRight size={16} color={colors.mutedForeground} />
        </Pressable>
      </Link>
      {!location.isDefault ? (
        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityLabel={t('settings.locations.deleteAction', { name: location.name })}
          className="p-2 active:opacity-70"
        >
          <Trash2 size={16} color={colors.mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  );
}

function CreateLocationDialog({
  storeId,
  control,
}: {
  storeId: string;
  control: DialogControlProps;
}) {
  const createLocation = useCreateLocation(storeId);
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [type, setType] = useState<LocationType>('warehouse');

  const submit = () => {
    if (!name.trim()) {
      toast.error(t('settings.locations.nameRequired'));
      return;
    }
    createLocation.mutate(
      { name: name.trim(), type },
      {
        onSuccess: () => {
          toast.success(t('settings.locations.created'));
          setName('');
          setType('warehouse');
          control.close();
        },
        onError: () => toast.error(t('settings.locations.createFailed')),
      },
    );
  };

  return (
    <Dialog control={control} title={t('settings.locations.newTitle')}>
      <View className="gap-4">
        <Field label={t('common.name')}>
          <TextFieldInput
            label={t('common.name')}
            value={name}
            onValueChange={setName}
            placeholder={t('settings.locations.namePlaceholder')}
          />
        </Field>
        <Field label={t('common.type')}>
          <SegmentedControl type="radio" value={type} onValueChange={setType}>
            {TYPES.map((locationType) => (
              <SegmentedControlItem key={locationType} value={locationType}>
                <SegmentedControlItemText>
                  {t(LOCATION_TYPE_LABEL_KEYS[locationType])}
                </SegmentedControlItemText>
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </Field>
        <Button
          tone="accent"
          onPress={submit}
          loading={createLocation.isPending}
          style={{ marginTop: 4 }}
        >
          {t('common.create')}
        </Button>
      </View>
    </Dialog>
  );
}
